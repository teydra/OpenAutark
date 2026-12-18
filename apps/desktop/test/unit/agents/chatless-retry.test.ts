// One way back (Einfach-Runde 2 point 3, agents/turn-wakes.ts againAt): a turn whose failure heals itself
// (TurnOutcome.wait) puts its wakes back – a chat's, a task's and a chat-free run's alike – due after
// againIn(attempts, PACE.work), with its restart line; a failed or crashed run with neither chat nor task (a mail, a
// connector event) has nowhere else to keep its note, so its wakes go back after any failure (B-054). A failure the person
// must see (no wait) in a chat or task, a done run and a stopped run settle as before.
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RunningTurns } from '../../../src/runtime/agents/dispatch-runs.ts';
import { againAt } from '../../../src/runtime/agents/turn-wakes.ts';
import { groupWakes } from '../../../src/runtime/agents/dispatch-groups.ts';
import type { LiveStatus } from '../../../src/runtime/agents/dispatch-live.ts';
import type { TurnOutcome, TurnRequest } from '../../../src/runtime/agents/turn-types.ts';
import type { RuntimeServices, Wake } from '../../../src/runtime/contracts.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { ManualClock } from '../fakes.ts';
import { WakeQueueImpl } from '../../../src/runtime/wakes/queue.ts';

const MIN = 60_000;
const NOW = 1_000_000;
const MAIL = { source: 'app:box', label: 'New mail in me@example.test' };
// Read back from the queue, a mail wake without runtime-authored identity carries the legacy one (no exact messages).
const LEGACY_MAIL = { ...MAIL, mailProvenance: { appId: 'box', messageIds: [] as string[] } };
const RESTART = 'My last turn stopped: no model or account was reachable at 09:00. I run again with the same context.';

function wake(id: string, patch: Partial<Wake> = {}): Wake {
  return { id, agentId: 'ag_tom', reason: 'event', dueAt: 10, createdAt: 10, attempts: 1, origin: MAIL, note: 'New mail', ...patch };
}

function rig(execute: (request: TurnRequest) => Promise<TurnOutcome>) {
  const settled: string[] = [];
  const services = {
    clock: { now: () => NOW },
    tasks: { get: () => undefined },
    log: { info() {}, warn() {}, error() {}, debug() {} },
    wakes: {
      done: (ids: string[]) => settled.push(`done:${ids.join(',')}`),
      release: (ids: string[], dueAt?: number, _notRun?: boolean, restart?: string) => settled.push(`release:${ids.join(',')}${dueAt === undefined ? '' : `@${dueAt}`}${restart ? ' +restart' : ''}`),
      list: () => [],
    },
    runs: { get: () => ({ status: 'running' }), finish() {}, items: () => [] },
  } as unknown as RuntimeServices;
  const live = { awake() {}, emit() {} } as unknown as LiveStatus;
  const turns = new RunningTurns({ services: () => services, executor: { execute } }, live, () => {});
  const run = async (wakes: Wake[]) => {
    const [group] = groupWakes(wakes);
    turns.start(services, { id: 'ag_tom' } as Agent, group!);
    await turns.get('ag_tom')!.finished;
  };
  return { settled, turns, run };
}

test('againAt: the one waiting rule – 1 minute doubling to 30, even after many failures', () => {
  assert.equal(againAt(1, NOW), NOW + 1 * MIN);
  assert.equal(againAt(2, NOW), NOW + 2 * MIN);
  assert.equal(againAt(3, NOW), NOW + 4 * MIN);
  assert.equal(againAt(5, NOW), NOW + 16 * MIN);
  assert.equal(againAt(6, NOW), NOW + 30 * MIN);
  assert.equal(againAt(10_000, NOW), NOW + 30 * MIN);
  assert.equal(againAt(Number.MAX_SAFE_INTEGER, NOW), NOW + 30 * MIN);
});

test('a failed chat-free run releases its wakes with backoff; a crash too; done ends them', async () => {
  const failed = rig(async (request) => ({ runId: request.runId, status: 'failed', error: 'engine down' }));
  await failed.run([wake('wk_1', { attempts: 2 })]);
  assert.deepEqual(failed.settled, [`release:wk_1@${NOW + 2 * MIN}`]);

  const crashed = rig(async () => { throw new Error('boom'); });
  await crashed.run([wake('wk_1')]);
  assert.deepEqual(crashed.settled, [`release:wk_1@${NOW + MIN}`]);

  const done = rig(async (request) => ({ runId: request.runId, status: 'done' }));
  await done.run([wake('wk_1')]);
  assert.deepEqual(done.settled, ['done:wk_1']);
});

test('a failure that heals itself puts a chat\'s and a task\'s wake back with its restart line; one the person must see ends them', async () => {
  const healing = async (request: TurnRequest): Promise<TurnOutcome> => ({ runId: request.runId, status: 'failed', wait: { note: RESTART } });
  const task = rig(healing);
  await task.run([wake('wk_1', { taskId: 'tk_1', reason: 'task', origin: undefined, attempts: 3 })]);
  assert.deepEqual(task.settled, [`release:wk_1@${NOW + 4 * MIN} +restart`]);
  const chat = rig(healing);
  await chat.run([wake('wk_1', { conversationId: 'cv_1', reason: 'message', origin: undefined })]);
  assert.deepEqual(chat.settled, [`release:wk_1@${NOW + MIN} +restart`]);

  const fail = async (request: TurnRequest): Promise<TurnOutcome> => ({ runId: request.runId, status: 'failed' });
  const shown = rig(fail);
  await shown.run([wake('wk_1', { conversationId: 'cv_1', reason: 'message', origin: undefined })]);
  assert.deepEqual(shown.settled, ['done:wk_1'], 'a setup error or unknown tool effects: the bubble and its Retry are the person\'s');

  let stopped!: ReturnType<typeof rig>;
  stopped = rig(async (request) => {
    stopped.turns.get('ag_tom')!.control.stopKind = 'human';
    return { runId: request.runId, status: 'failed', wait: { note: RESTART } };
  });
  await stopped.run([wake('wk_1')]);
  assert.deepEqual(stopped.settled, ['done:wk_1'], 'the person stopped it: no retry');
});

test('with the real queue the note survives more than three failures, the restart line is replaced, backoff caps, success removes the wake', async () => {
  const db = new Db(':memory:');
  migrate(db);
  const clock = new ManualClock(NOW);
  const queue = new WakeQueueImpl({ db, clock });
  const live = { awake() {}, emit() {} } as unknown as LiveStatus;
  const services = {
    clock, wakes: queue, tasks: { get: () => undefined }, runs: { get: () => ({ status: 'running' }), finish() {}, items: () => [] },
    log: { info() {}, warn() {}, error() {}, debug() {} },
  } as unknown as RuntimeServices;
  let succeeded = false;
  let round = 0;
  const turns = new RunningTurns({
    services: () => services,
    executor: { execute: async (request) => (succeeded ? { runId: request.runId, status: 'done' } : { runId: request.runId, status: 'failed', wait: { note: RESTART.replace('09:00', `09:0${round}`) } }) },
  }, live, () => {});
  const run = async (claimed: Wake[]) => {
    turns.start(services, { id: 'ag_tom' } as Agent, groupWakes(claimed)[0]!);
    await turns.get('ag_tom')!.finished;
  };
  queue.wake({ agentId: 'ag_tom', reason: 'event', note: 'New mail in me@example.test: 1 new message.', origin: MAIL });
  for (round = 1; round <= 8; round++) {
    const claimed = queue.claim('ag_tom', clock.now());
    assert.equal(claimed.length, 1, `round ${round}`);
    const [only] = claimed;
    assert.equal(only!.attempts, round);
    const paragraphs = only!.note!.split('\n\n');
    assert.equal(paragraphs[0], 'New mail in me@example.test: 1 new message.', 'the event stays');
    assert.ok(paragraphs.length <= 2, 'one restart line at most – the last one');
    if (round > 1) assert.equal(paragraphs[1], RESTART.replace('09:00', `09:0${round - 1}`));
    assert.deepEqual(only!.origin, LEGACY_MAIL);
    const at = againAt(only!.attempts, clock.now());
    await run(claimed);
    assert.equal(queue.pending('ag_tom'), 1, `failure ${round} keeps the durable wake`);
    assert.equal(queue.claim('ag_tom', clock.now()).length, 0, 'not before the backoff');
    clock.set(at);
  }
  succeeded = true;
  await run(queue.claim('ag_tom', clock.now()));
  assert.equal(queue.pending('ag_tom'), 0);
  assert.equal(queue.list('ag_tom').length, 0, 'success removes the claimed wake too');
  db.close();
});

test('B-054 fix: a claim the dispatcher hands back unrun (another group ran) spends no attempt', () => {
  const db = new Db(':memory:');
  migrate(db);
  const clock = new ManualClock(NOW);
  const queue = new WakeQueueImpl({ db, clock });
  queue.wake({ agentId: 'ag_tom', reason: 'event', note: 'New mail', origin: MAIL });
  for (let round = 0; round < 5; round++) {
    const [only] = queue.claim('ag_tom', clock.now());
    queue.release([only!.id], undefined, true); // deferred behind chat groups
  }
  const [first] = queue.claim('ag_tom', clock.now());
  assert.equal(first!.attempts, 1, 'its first real run is attempt 1');
  db.close();
});
