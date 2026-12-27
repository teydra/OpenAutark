// 2.1.107, 6.1.18: the calls that a cloud job's way is made of (cloud/jobs.ts, cloud/hand-over.ts): a message goes out, a look says
// what came of it. A send that seemed to fail may have arrived all the same – the call to it can break off after the machine took it.
// So no message is repeated blindly: a look comes first, and only one that got through and found nothing lets it go again. That needs
// no look only while every call so far provably left nothing out (CloudError.unsent). While the machine starts, or its plan is signed out or used up, nothing is called.
// Owns: one call at a time to a machine, when it is repeated and when that ends, the pauses in between, the last look at each machine.
// Never: what a message says or an answer means, or a job's row.

import { againIn, PACE } from '../../shared/flow/again.ts';
import { limitUntil, type CloudMachine } from '../../shared/model/cloud-machine.ts';
import { CloudError, type MachineChannel } from './channel.ts';
import type { Transcript } from './claude/transcript.ts';
import { NEVER } from './held.ts';
import { Closed, Silent, Unkept } from './job-faults.ts';
import type { CloudClock, CloudMachines } from './machines.ts';
import { Naps } from './naps.ts';

export interface CallsDeps {
  channel: Pick<MachineChannel, 'send' | 'look'>;
  machines: Pick<CloudMachines, 'get' | 'seen' | 'fault'>;
  clock: CloudClock;
  /** How long to wait for a machine that only somebody else brings back (cloud/held.ts). */
  standstill(machine: CloudMachine): number;
  /** Till when no failed call ends what is under way with a machine: a job there goes on without this PC's internet. */
  patience(machine: string): number;
}

export interface Sending {
  /** Throws when this may not go on. Asked right before every call and right after a failed one, so that no pause delays it. */
  guard?: () => void;
  /** Till when failed sends end nothing; default the machine's patience. */
  till?: number;
  /** Runs every single send, for what has to be written down with it. */
  around?: (send: () => Promise<void>) => Promise<void>;
}

/** Between looks for the answer to a message (at a machine at work: line.ts lookIn); how long an answer may take. */
export const ANSWER_PACE = { first: 3_000, max: 20_000 };
export const ANSWER_MS = 150_000;
/** How often a call that fails is made at least before it is given up, and how often a message that arrives without an answer goes out. */
const TRIES = 6;
const SENDS = 2;

/** A call failed, and the next one may get through. */
export const noWay = (error: unknown): error is CloudError => error instanceof CloudError && error.fault !== 'gone';

export class Calls {
  readonly naps: Naps;
  private readonly deps: CallsDeps;
  private readonly seen = new Map<string, Transcript>();
  private closed = false;
  constructor(deps: CallsDeps) { this.deps = deps; this.naps = new Naps(deps.clock); }

  /** The last look at a machine, till it is forgotten. */
  last(machine: string): Transcript | undefined { return this.seen.get(machine); }
  forget(machine: string): void { this.seen.delete(machine); }
  close(): void { this.closed = true; this.naps.end(); }

  /** Sends and looks until `answer` finds something (null counts as found). Silent when no answer came to two messages that arrived, or
   *  when it could not be sent while looks got through: then with the reason. Looks that never get through end it with their own fault. */
  async ask<T>(machine: CloudMachine, texts: () => string[], answer: (transcript: Transcript) => T | undefined, more: Sending = {}): Promise<T> {
    const { guard } = more; const till = more.till ?? this.deps.patience(machine.id);
    for (let arrived = 0, failed = 0, maybe = false; ;) { // maybe: one of them may have arrived, whatever the later ones say
      let fault: CloudError | undefined;
      try { for (const text of texts()) { await this.send(machine, text, more); maybe = true; } arrived += 1; } catch (error) { if (!noWay(error)) throw error; fault = error; failed += 1; maybe ||= !error.unsent; }
      const last = fault ? failed >= TRIES && this.deps.clock.now() > till : arrived >= SENDS;
      const sent = this.deps.clock.now();
      for (let look = 1; maybe; look += 1) {
        guard?.();
        await this.nap(machine.id, fault && look === 1 ? againIn(failed, PACE.send) : againIn(look, ANSWER_PACE));
        const found = answer(await this.look(machine, guard));
        if (found !== undefined) return found;
        if ((fault && !last) || this.deps.clock.now() - sent > ANSWER_MS) break; // judged after a look: a PC that slept meanwhile has just looked
      }
      if (last) { guard?.(); if (fault) this.fault(machine, fault); throw fault && !maybe ? fault : new Silent(fault?.message); }
      if (!maybe) { guard?.(); await this.nap(machine.id, againIn(failed, PACE.send)); }
    }
  }

  /** One message, once. */
  send(machine: CloudMachine, text: string, { guard, around = (send) => send() }: Sending = {}): Promise<void> {
    return this.call(machine, (now) => around(() => this.deps.channel.send(now, text)), guard);
  }

  /** What the machine has proved so far; again while there is no way through. */
  async look(machine: CloudMachine, guard?: () => void): Promise<Transcript> {
    for (let tries = 1; ; tries += 1) {
      try {
        const transcript = await this.call(machine, (now) => this.deps.channel.look(now), guard);
        this.deps.machines.seen(machine, transcript);
        this.seen.set(machine.id, transcript);
        return transcript;
      } catch (error) {
        if (!noWay(error)) throw error;
        guard?.(); // also before it is given up: a stop or a switched-off plan during the last try is no failure
        if (tries >= TRIES && this.deps.clock.now() > this.deps.patience(machine.id)) { this.fault(machine, error); throw error; }
        await this.nap(machine.id, againIn(tries, PACE.send));
      }
    }
  }

  /** How long nothing can be asked of a machine, or handed over to it (`work`); undefined when it can be called now. */
  waits(machine: CloudMachine, work = false): number | undefined {
    if (machine.state === 'signed_out' || machine.state === 'starting' || (work && machine.off !== undefined)) return this.deps.standstill(machine);
    const left = limitUntil(machine) - this.deps.clock.now();
    return machine.state === 'limit' && left > 0 ? Math.min(left, NEVER) : undefined;
  }

  async nap(machine: string, ms: number | (() => number)): Promise<void> {
    if (this.closed) throw new Closed();
    await this.naps.nap(machine, ms);
    if (this.closed) throw new Closed();
  }

  /** One call, as soon as the machine takes one. A plan that is signed out or used up is no failed call: it is waited for. */
  private async call<T>(machine: CloudMachine, run: (machine: CloudMachine) => Promise<T>, guard?: () => void): Promise<T> {
    for (;;) {
      if (this.closed) throw new Closed();
      guard?.();
      const now = this.deps.machines.get(machine.id);
      if (!now || now.key !== machine.key) throw new CloudError('gone', '');
      const wait = this.waits(now);
      if (wait !== undefined) { await this.nap(machine.id, wait); continue; }
      try { return await run(now); } catch (error) {
        if (this.closed) throw new Closed();
        if (error instanceof Unkept) throw error; // what has to be written with a send could not be: no fault of the machine
        const known = error instanceof CloudError ? error : new CloudError('other', error instanceof Error ? error.message : String(error));
        if (known.fault === 'signed_out' || known.fault === 'limit') { this.deps.machines.fault(now, known); continue; }
        if (known.fault === 'gone') this.deps.machines.fault(now, known);
        throw known;
      }
    }
  }

  private fault(machine: CloudMachine, error: CloudError): void { this.deps.machines.fault(this.deps.machines.get(machine.id) ?? machine, error); }
}
