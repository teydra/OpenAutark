// The app as a part and its cloud jobs see it: the real cloud tools, jobs and split service (splits/fixture.ts) over fake.ts.
// Owns: this world and what the tests over it read. Never: a check of its own.

import assert from 'node:assert/strict';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { cloudTools } from '../../../src/runtime/cloud/tools.ts';
import { createCloud, stopCloud } from '../../../src/runtime/compose/cloud.ts';
import { COMMAND_WAIT } from '../../../src/runtime/splits/commands.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { CloudJob } from '../../../src/shared/model/cloud-machine.ts';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import { CHAT, world, type World } from '../splits/fixture.ts';
import { FakeClock, FakeMachine, machineRow } from './fake.ts';

/** Time that stands still while a job runs, until the test lets it go on or somebody pokes the loop. */
export class HeldClock extends FakeClock {
  held: () => boolean = () => false;
  private readonly waits = new Set<() => void>();
  override async sleep(ms: number, signal?: AbortSignal): Promise<void> {
    if (this.held()) {
      await new Promise<void>((resolve, reject) => {
        const poked = () => reject(new Error('aborted'));
        if (signal?.aborted) poked(); else signal?.addEventListener('abort', poked);
        this.waits.add(resolve);
      });
    }
    return super.sleep(ms, signal);
  }
  go(): void { this.held = () => false; for (const wait of this.waits) wait(); this.waits.clear(); }
}

export type Order = 'parts first' | 'jobs first';
export const textOf = (out: { content: unknown[] }) => (out.content[0] as { text: string }).text;
export const tick = () => new Promise<void>((resolve) => { setImmediate(resolve); });

/** The app with a cloud machine whose jobs run until end(); its files lie below `data`. `w` is the world as it is now, after a restart the new one. */
export function app(t: TestContext, data = path.join(process.cwd(), 'no-such-folder')) {
  let w: World = world();
  Object.assign(w.services, { paths: { data, workspace: data, temp: data, accounts: data, resources: data }, accounts: { get: () => undefined, list: () => [] } });
  const kv = new KvRepo(w.db);
  kv.set('cloud.machines', 'cm_one', machineRow(), 0);
  const clock = new HeldClock();
  const machine = new FakeMachine(clock);
  machine.plan = () => ({ ms: 5 * 60_000, exit: 3, output: 'two tests failed\n' });
  const hold = () => { clock.held = () => kv.list<CloudJob>('cloud.jobs').some(({ value }) => value.state === 'running' && !value.stopping); };
  const cloud = () => { hold(); createCloud(w.services, { supervisor: {} as never, finder: { find: async () => null }, channel: machine, clock }); };
  const jobs = () => w.services.cloud!.jobs;
  /** The context of a part's call, or of the main turn's; `taskId`: the task that turn works on. */
  const ctx = (splitId?: string, taskId?: string, signal = new AbortController().signal) => ({
    agent: { id: 'ag_ava' }, conversationId: CHAT, signal, services: w.services,
    ...(splitId ? { split: { splitId, ...(taskId ? { parentTaskId: taskId } : {}) } } : taskId ? { taskId } : {}),
  }) as unknown as ToolContext;
  const until = async (state: CloudJob['state'], id: string) => { for (let i = 0; i < 2_000 && jobs().get(id)?.state !== state; i++) await tick(); assert.equal(jobs().get(id)?.state, state); };
  cloud();
  t.after(() => { stopCloud(w.services); clock.go(); });
  return {
    get w() { return w; },
    kv, machine, clock, jobs, until, ctx,
    /** cloud.run of a part, or of the main turn without one; back once the job runs there, or stands behind another (`behind`). */
    start: async (splitId?: string, args: { name?: string; taskId?: string; behind?: boolean } = {}) => {
      const text = textOf(await cloudTools[0].run({ script: 'npm test', name: args.name ?? 'Tests' }, ctx(splitId, args.taskId)) as never);
      const id = /^Job (cj_\w+)/.exec(text)![1];
      await until(args.behind ? 'queued' : 'running', id);
      return { id, text };
    },
    stop: async (id: string, splitId?: string) => textOf(await cloudTools[1].run({ id, stop: true }, ctx(splitId)) as never),
    /** The machine's time goes on until no job is open. */
    end: async () => { clock.go(); await jobs().idle(); hold(); },
    /** Autark ends and starts again, `meanwhile` it is off. */
    restart: (order: Order, meanwhile: () => void = () => {}) => {
      stopCloud(w.services);
      w.services.cloud = undefined;
      meanwhile();
      const again = w.restart();
      w = { ...w, ...again };
      Object.assign(w.services, { splits: again.splits, dispatcher: again.lanes });
      if (order === 'jobs first') cloud();
      again.splits.reconcile();
      if (order === 'parts first') cloud();
      again.splits.pump();
    },
  };
}
export type App = ReturnType<typeof app>;

export const wakes = (a: App) => a.w.wakes.list('ag_ava').map((wake) => wake.note ?? '');
/** Those for a job; a part that ended or was stopped wakes its origin as ever. */
export const jobWakes = (a: App) => wakes(a).filter((note) => note.includes('cloud job'));
export const statusOf = (a: App, id: string) => a.w.splits.get(id)!.split.status;
export const inputOf = (a: App) => a.w.lanes.turns.at(-1)!.notes.map((note) => note.text).join('\n');
export const waitsOf = (a: App, id: string) => a.w.splits.list({}).flatMap((group) => group.splits).find((split) => split.id === id)?.waits?.line;
export const rowsOf = (a: App) => a.kv.list<{ note?: string }>('split.command').map((row) => row.value);
/** The part ends its turn with plain words while its job runs. */
export const waits = (a: App, id: string) => {
  a.w.lanes.end(id, 'done', { answer: 'The job runs; I read it when it ends.' });
  assert.deepEqual([statusOf(a, id), a.w.splits.get(id)!.split.error], ['queued', COMMAND_WAIT]);
};
export const ENDED = /My cloud job "Tests" \(cj_\w+\) failed: ended with exit code 3/;
export const times = (text: string) => text.split(ENDED).length - 1;

/** What a running lane, or the main turn `main`, is told. */
export function hears(a: App, main?: string) {
  const offered: Array<{ runId: string; read: () => string; take: () => void }> = [];
  Object.assign(a.w.lanes, {
    activity: (): AgentActivity[] => (main ? [{ agentId: 'ag_ava', runId: main, conversationId: CHAT, note: '', startedAt: 0 }] : []),
    tell: async (_agentId: string, runId: string, text: string | (() => string), _onLost?: () => void, onTold?: () => void) => {
      offered.push({ runId, read: () => (typeof text === 'string' ? text : text()), take: () => onTold?.() });
      return 'all';
    },
  });
  return offered;
}
