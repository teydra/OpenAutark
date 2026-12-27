// Several cloud machines beside each other for tests, put together as compose/cloud.ts does: each machine a fake one (fake.ts)
// of its own, all on one clock, and every start waits until the test lets it go on, as a window with a question does.
// Owns: nothing in production. Never: a real start.

import type { MachineChannel } from '../../../src/runtime/cloud/channel.ts';
import { FurtherMachines } from '../../../src/runtime/cloud/further.ts';
import { CloudJobs } from '../../../src/runtime/cloud/jobs.ts';
import { LookAgain } from '../../../src/runtime/cloud/look-again.ts';
import { CloudMachines } from '../../../src/runtime/cloud/machines.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { CloudMachine } from '../../../src/shared/model/cloud-machine.ts';
import { switchedOff, type Account } from '../../../src/shared/model/providers.ts';
import { memoryDb } from '../store/helpers.ts';
import { FakeClock, FakeFiles, FakeMachine, jobRow, machineRow, planRow, quiet, T0, type Plan } from './fake.ts';

export const MIN = 60_000;
export const HOUR = 60 * MIN;

/** Naps of several machines side by side: the time moves on to the next one that ends, and only when asked to. */
class SideBySide extends FakeClock {
  private readonly waiting = new Set<{ till: number; wake: () => void }>();
  override sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) { reject(new Error('aborted')); return; }
      const nap = { till: this.at + ms, wake: () => { this.waiting.delete(nap); resolve(); } };
      this.waiting.add(nap);
      signal?.addEventListener('abort', () => { this.waiting.delete(nap); reject(new Error('aborted')); }, { once: true });
    });
  }
  async run(ms: number): Promise<void> {
    const end = this.at + ms;
    for (;;) {
      for (let i = 0; i < 40; i += 1) await new Promise((resolve) => { setImmediate(resolve); });
      const next = [...this.waiting].sort((a, b) => a.till - b.till)[0];
      if (!next || next.till > end) break;
      this.at = Math.max(this.at, next.till);
      next.wake();
    }
    this.at = end;
  }
}

interface Start { id: string; quiet: boolean; account: string; ready: () => void; fail: (error: Error) => void }

/** This PC with `rows` as its machines. */
export function world(rows: CloudMachine[] = [machineRow({ startedAt: T0 - 1 })], more: { plan?: (job: string) => Plan } = {}) {
  const db = memoryDb(); const kv = new KvRepo(db); const clock = new SideBySide();
  const there = new Map<string, FakeMachine>(); const every: Array<[string, FakeMachine]> = [];
  const starts: Start[] = []; const wakes: string[] = []; const held: string[] = []; const freed: string[] = []; const letGo: unknown[] = []; const told: string[] = [];
  const files = new FakeFiles();
  let windows = 0; let most = 0;
  let stopper = new AbortController(); // a new one after the Resume, as agents/work-stop.ts does
  /** `stopped`: "Stop all" is on. `dies`: Autark ends before it can tell of a stop. `plan`: the plan's row now. */
  const on: { stopped: boolean; dies: boolean; plan: Account | undefined } = {
    get stopped() { return stopper.signal.aborted; }, set stopped(now) { if (now) stopper.abort(); else stopper = new AbortController(); }, dies: false, plan: planRow(),
  };
  /** Plans other than on.plan that are switched off in Settings. */
  const off = new Set<string>();
  /** What happens while a machine's folder is packed. */
  const packing: { then?: () => void } = {};
  const put = (id: string): FakeMachine => {
    const made = new FakeMachine(clock); made.plan = more.plan ?? (() => ({ ms: 25 * MIN }));
    there.set(id, made); every.push([id, made]); return made;
  };
  const at = (id: string): FakeMachine => there.get(id) ?? put(id);
  const channel: MachineChannel = {
    start: (machine, _folder, _first, small = false, still) => {
      if (still?.() === false) return Promise.resolve(undefined);
      windows += 1; const session = `session_${machine.id}_${starts.length + 1}`; // each start makes a new one
      most = Math.max(most, windows);
      return new Promise<string>((resolve, reject) => {
        starts.push({
          id: machine.id, quiet: small, account: machine.account,
          ready: () => { windows -= 1; put(machine.id); resolve(session); },
          fail: (error) => { windows -= 1; reject(error); },
        });
      });
    },
    send: (machine, text) => at(machine.id).send(machine, text),
    look: (machine) => at(machine.id).look(),
  };
  for (const one of rows) { kv.set('cloud.machines', one.id, one, T0); at(one.id); }
  const app = () => {
    const parts: { jobs?: CloudJobs; further?: FurtherMachines; again?: LookAgain } = {};
    const changed = () => { parts.further?.look(); parts.again?.plan(); };
    const machines = new CloudMachines({
      kv, channel, clock, log: quiet, bundle: async () => { packing.then?.(); return '/bundle'; }, account: () => 'acc_other',
      off: (id) => off.has(id) || (on.plan?.id === id && switchedOff(on.plan)),
      changed: (id) => { changed(); if (!machines.get(id)) parts.jobs?.drop(id); parts.jobs?.poke(id); parts.jobs?.spread(); },
    });
    const jobs = new CloudJobs({
      kv, channel, machines, files, clean: (text) => text, whole: (act) => { db.tx(act); }, clock, log: quiet,
      wake: (job) => { wakes.push(job.id); }, held: (job) => { held.push(job.id); }, unheld: (job) => { freed.push(job.id); }, stopped: (job, why) => { if (on.dies) throw new Error('ended'); told.push(`${job.id} ${why}`); }, changed,
    });
    const further = new FurtherMachines({ kv, machines, jobs, clock, time: String, account: () => on.plan, stopSignal: () => stopper.signal, log: { info: (_message, fields) => { letGo.push(fields); } } });
    const again = new LookAgain({ machines, jobs, clock });
    Object.assign(parts, { jobs, further, again });
    return { machines, jobs, further, again };
  };
  const w = {
    kv, clock, starts, wakes, held, freed, told, letGo, on, packing, at, ...app(), most: () => most,
    add: (...ids: string[]) => { for (const id of ids) w.jobs.add(jobRow(id, { at: clock.at })); },
    /** An agent's cloud.run with machine: "new": the name of the machine it gets, or why it gets none. */
    ask: (id: string): string => {
      const start = w.further.start(1, String);
      if ('none' in start) { w.add(id); return start.none; }
      const { id: machine, name, startedAt } = start.machine;
      w.jobs.add(jobRow(id, { at: clock.at, further: { id: machine, name, at: startedAt } }));
      return name;
    },
    remove: (id: string) => { w.machines.remove(id); },
    /** The person switches a plan on or off in Settings. */
    turn: (id: string, to: 'on' | 'off') => {
      if (id === on.plan?.id) on.plan = planRow({ enabled: to === 'on' }); else if (to === 'off') off.add(id); else off.delete(id);
      w.machines.accountChanged({ id, state: 'ok' });
    },
    /** From here on every read of a job's file waits for the test, one entry each. */
    reads: () => {
      const all: Array<{ done: (bytes?: Buffer) => void; fail: (error: Error) => void }> = [];
      files.kept = () => new Promise((resolve, reject) => { all.push({ done: (bytes = Buffer.from('x')) => resolve(bytes), fail: reject }); });
      return all;
    },
    restart: () => { w.again.close(); w.further.close(); w.jobs.close(); w.machines.close(); Object.assign(w, app()); w.machines.recover(); w.jobs.recover(); w.further.look(); w.again.plan(); },
    counts: () => w.jobs.line.counts(w.jobs.open()),
    ids: () => w.machines.list().map((machine) => machine.id),
    /** Which machines really ran a job; never more than one, and once. */
    ran: (job: string) => every.flatMap(([id, one]) => Array.from({ length: one.ran.get(job) ?? 0 }, () => id)),
    states: (): Record<string, string> => Object.fromEntries(w.jobs.list().map((job) => [job.id, job.state])),
  };
  w.further.look(); w.again.plan();
  return w;
}
export const row = (id: string, more: Partial<CloudMachine> = {}) => machineRow({ id, name: id, addedAt: T0 + ['cm_one', 'cm_two', 'cm_three'].indexOf(id), ...more });
export const TWO = () => [row('cm_one'), row('cm_two')];
export const THREE = () => [...TWO(), row('cm_three')];
