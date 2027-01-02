// Tests for the durable wake queue (src/runtime/wakes/queue.ts): coalescing, the
// claim/done/release cycle, crash reconciliation, the scheduler's due queries and change
// notifications. Owns: these assertions only. Never: real timers or sleeps (ManualClock).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { ManualClock } from '../fakes.ts';
import { WakeQueueImpl } from '../../../src/runtime/wakes/queue.ts';

const T0 = Date.UTC(2026, 9, 17, 9, 0, 0);

function setup() {
  const db = new Db(':memory:');
  migrate(db);
  const clock = new ManualClock(T0);
  const wakes = new WakeQueueImpl({ db, clock });
  const changes: Array<{ agentId: string; dueAt?: number }> = [];
  wakes.onChange(change => changes.push(change));
  return { db, clock, wakes, changes };
}

test('identical wakes merge into one row; different chats or tasks stay apart', () => {
  const { wakes } = setup();
  wakes.wake({ agentId: 'ag_a', reason: 'message', conversationId: 'conv_1' });
  wakes.wake({ agentId: 'ag_a', reason: 'message', conversationId: 'conv_1' });
  assert.equal(wakes.pending('ag_a'), 1);
  wakes.wake({ agentId: 'ag_a', reason: 'message', conversationId: 'conv_2' });
  wakes.wake({ agentId: 'ag_a', reason: 'task', conversationId: 'conv_1', taskId: 'task_1' });
  wakes.wake({ agentId: 'ag_b', reason: 'message', conversationId: 'conv_1' });
  assert.equal(wakes.pending('ag_a'), 3);
  assert.equal(wakes.pending('ag_b'), 1);
  assert.equal(wakes.pending(), 4);
});

test('coalesce key: earliest due time wins, stronger reason is kept, notes join once', () => {
  const { wakes, clock } = setup();
  wakes.wake({ agentId: 'ag_a', reason: 'retry', taskId: 'task_1', coalesceKey: 'own:task_1', dueAt: T0 + 60_000, note: 'Try another way.' });
  wakes.wake({ agentId: 'ag_a', reason: 'message', taskId: 'task_1', coalesceKey: 'own:task_1', dueAt: T0 + 5_000, note: 'New message.' });
  wakes.wake({ agentId: 'ag_a', reason: 'schedule', coalesceKey: 'own:task_1', dueAt: T0 + 120_000, note: 'Try another way.' });
  const [row] = wakes.list('ag_a');
  assert.equal(wakes.pending('ag_a'), 1);
  assert.equal(row.dueAt, T0 + 5_000);
  assert.equal(row.reason, 'message', 'message (8) beats retry (1) and schedule (3)');
  assert.equal(row.note, 'Try another way.\n\nNew message.', 'a repeated note is not appended twice');
  assert.equal(row.taskId, 'task_1');
  assert.equal(row.createdAt, clock.now());
  assert.equal(row.attempts, 0);
});

test('a claimed wake frees its key: a new wake with the same key is a fresh row while it runs', () => {
  const { wakes } = setup();
  wakes.wake({ agentId: 'ag_a', reason: 'message', conversationId: 'conv_1', coalesceKey: 'chat:conv_1' });
  const [running] = wakes.claim('ag_a');
  wakes.wake({ agentId: 'ag_a', reason: 'message', conversationId: 'conv_1', coalesceKey: 'chat:conv_1', note: 'newer' });
  assert.equal(wakes.pending('ag_a'), 1);
  assert.equal(wakes.list('ag_a').length, 2);
  wakes.done([running.id]);
  const [left] = wakes.list('ag_a');
  assert.equal(left.note, 'newer');
  assert.equal(left.claimedAt, undefined);
});

test('release puts a wake back under its own coalesce key (regression: key was lost)', () => {
  const { wakes } = setup();
  wakes.wake({ agentId: 'ag_a', reason: 'retry', taskId: 'task_1', coalesceKey: 'own:task_1', note: 'Continue.' });
  const claimed = wakes.claim('ag_a');
  wakes.release(claimed.map(w => w.id));
  wakes.wake({ agentId: 'ag_a', reason: 'retry', taskId: 'task_1', coalesceKey: 'own:task_1', note: 'Continue.' });
  assert.equal(wakes.pending('ag_a'), 1, 'the released wake and the new one share the key and merge');
  const [row] = wakes.list('ag_a');
  assert.equal(row.attempts, 1, 'release keeps the attempt count of the claim');
  assert.equal(row.claimedAt, undefined);
  assert.equal(row.reason, 'retry');
});

test('release merges with a wake that arrived meanwhile and can postpone', () => {
  const { wakes } = setup();
  wakes.wake({ agentId: 'ag_a', reason: 'message', conversationId: 'conv_1', coalesceKey: 'chat:conv_1', note: 'first' });
  const [first] = wakes.claim('ag_a');
  wakes.wake({ agentId: 'ag_a', reason: 'message', conversationId: 'conv_1', coalesceKey: 'chat:conv_1', note: 'second' });
  wakes.release([first.id], T0 + 3_600_000);
  const rows = wakes.list('ag_a');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].dueAt, T0, 'the newer wake is due now, so the merged row stays due now');
  assert.equal(rows[0].note, 'first\n\nsecond', 'notes stay in the order they were written');

  // Alone, a released wake takes the postponed due time.
  const [again] = wakes.claim('ag_a');
  wakes.release([again.id], T0 + 3_600_000);
  assert.equal(wakes.list('ag_a')[0].dueAt, T0 + 3_600_000);
  assert.deepEqual(wakes.claim('ag_a'), []);
  assert.equal(wakes.list('ag_a')[0].attempts, 2);
});

test('reconcile after a crash: claimed wakes become due again under their key, unclaimed stay', () => {
  const { db, clock, wakes } = setup();
  wakes.wake({ agentId: 'ag_a', reason: 'retry', taskId: 'task_1', coalesceKey: 'own:task_1', dueAt: T0 - 1000, note: 'Continue.' });
  wakes.wake({ agentId: 'ag_a', reason: 'retry', taskId: 'task_2', coalesceKey: 'own:task_2', dueAt: T0 + 60_000 });
  wakes.claim('ag_a');
  // The process dies here. A new process opens the same database.
  clock.advance(10 * 60_000);
  const restarted = new WakeQueueImpl({ db, clock });
  assert.equal(restarted.reconcile(), 1);
  assert.equal(restarted.pending('ag_a'), 2);
  assert.deepEqual(restarted.dueAgents(), ['ag_a']);
  // Ownership.recover() wakes the same task again: it merges instead of doubling the turn.
  restarted.wake({ agentId: 'ag_a', reason: 'retry', taskId: 'task_1', coalesceKey: 'own:task_1', note: 'You were interrupted.' });
  assert.equal(restarted.pending('ag_a'), 2);
  const row = restarted.list('ag_a').find(w => w.taskId === 'task_1')!;
  assert.equal(row.dueAt, T0 - 1000, 'a wake that was already due keeps its due time');
  assert.equal(row.note, 'Continue.\n\nYou were interrupted.');
  assert.equal(restarted.reconcile(), 0, 'nothing claimed is left');
});

test('outdateKey: a wake no turn took goes; the one a turn took, or had when it was cut, stays and says what holds now', () => {
  const { wakes } = setup();
  const cut = 'My last turn stopped: Autark restarted. I continue with the same context.';
  const says = (note: string) => wakes.wake({ agentId: 'ag_a', reason: 'schedule', coalesceKey: 'command:1', note });
  const notes = () => wakes.list('ag_a').map((wake) => wake.note);
  const take = () => wakes.claim('ag_a').map((wake) => wake.id);

  says('It still runs.');
  wakes.wake({ agentId: 'ag_a', reason: 'schedule', coalesceKey: 'command:2', note: 'Another one.' });
  wakes.outdateKey('ag_a', 'command:1', 'It ended.');
  assert.deepEqual(notes(), ['Another one.'], 'not read by anyone: its writer tells what holds now by itself');
  wakes.done(take());

  says('It still runs.');
  const taken = take();
  wakes.outdateKey('ag_a', 'command:1', 'It ended.');
  says('It ended.');
  wakes.release(taken, undefined, false, cut);
  assert.deepEqual(notes(), [`It ended.\n\n${cut}`], 'once, with the line of the cut turn');
  assert.equal(wakes.list('ag_a')[0].attempts, 1);

  wakes.outdateKey('ag_a', 'command:1');
  assert.deepEqual(notes(), [cut], 'back from a cut turn: its next try stays');
  const again = take();
  wakes.outdateKey('ag_a', 'command:1');
  wakes.release(again);
  assert.deepEqual(notes(), [cut]);
  wakes.done(take());

  says('It still runs.');
  const plain = take();
  wakes.outdateKey('ag_a', 'command:1');
  wakes.release(plain);
  assert.deepEqual(notes(), [undefined], 'nothing holds any more, but the turn has its next try');
});

test('noteKey and readKey (6.1.39): what a wake has to say is seen without taking it; it goes once that very word was read, a newer one stays', () => {
  const { wakes } = setup();
  const cut = 'My last turn stopped: Autark restarted. I continue with the same context.';
  const end = 'It ended.\n\n\n\nIts last line.'; // an output may have several empty lines
  const said = 'It ended.\n\nIts last line.';
  const says = (note = end) => wakes.wake({ agentId: 'ag_a', reason: 'schedule', coalesceKey: 'command:1', note });
  const notes = () => wakes.list('ag_a').map((wake) => wake.note);

  says();
  assert.equal(wakes.noteKey('ag_b', 'command:1'), undefined);
  assert.equal(wakes.noteKey('ag_a', 'command:2'), undefined);
  assert.equal(wakes.noteKey('ag_a', 'command:1'), said);
  wakes.readKey('ag_b', 'command:1', said);
  wakes.readKey('ag_a', 'command:2', said);
  wakes.readKey('ag_a', 'command:1', 'Something else.');
  wakes.readKey('ag_a', 'command:1', '');
  assert.deepEqual(notes(), [end], 'nobody read it yet');
  wakes.readKey('ag_a', 'command:1', said);
  assert.deepEqual([notes(), wakes.noteKey('ag_a', 'command:1')], [[], undefined]);
  says();
  wakes.readKey('ag_a', 'command:1', end);
  assert.deepEqual(notes(), [], 'told as it was written, with its empty lines');

  says();
  const taken = wakes.claim('ag_a').map((wake) => wake.id);
  assert.equal(wakes.noteKey('ag_a', 'command:1'), undefined, 'a turn has it already');
  wakes.release(taken, undefined, false, cut);
  assert.equal(wakes.noteKey('ag_a', 'command:1'), said, 'back from the cut turn: without its line');
  wakes.readKey('ag_a', 'command:1', said);
  assert.deepEqual(notes(), [cut], 'which still starts the next try');
  assert.equal(wakes.noteKey('ag_a', 'command:1'), undefined);

  says('It is silent.');
  says();
  wakes.readKey('ag_a', 'command:1', 'It is silent.');
  assert.match(wakes.noteKey('ag_a', 'command:1')!, /Its last line\.$/, 'the end came after the word that was read');
  wakes.readKey('ag_a', 'command:1', said);
  assert.equal(wakes.noteKey('ag_a', 'command:1'), undefined, 'the newest word was read, so nothing older is news');
});

test('cancelTask removes unclaimed wakes of every agent for the task, optionally by reason', () => {
  const { wakes, changes } = setup();
  wakes.wake({ agentId: 'ag_a', reason: 'retry', taskId: 'task_1', coalesceKey: 'own:task_1' });
  wakes.wake({ agentId: 'ag_m', reason: 'review', taskId: 'task_1', coalesceKey: 'review:task_1' });
  wakes.wake({ agentId: 'ag_b', reason: 'retry', taskId: 'task_1', dueAt: T0 - 1 });
  wakes.wake({ agentId: 'ag_a', reason: 'retry', taskId: 'task_2' });
  const [running] = wakes.claim('ag_b');
  changes.length = 0;
  wakes.cancelTask('task_1', ['retry']);
  assert.deepEqual(wakes.list('ag_a').map(w => w.taskId), ['task_2']);
  assert.equal(wakes.pending('ag_m'), 1, 'the manager review survives a retry-only cancel');
  assert.equal(wakes.list('ag_b')[0].id, running.id, 'a running (claimed) wake is never cancelled');
  assert.deepEqual(changes.map(c => c.agentId), ['ag_a']);
  wakes.cancelTask('task_1');
  assert.equal(wakes.pending('ag_m'), 0);
});
