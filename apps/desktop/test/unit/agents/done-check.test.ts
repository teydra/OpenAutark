// 16.12.2026 (CEO: "Alles muss fertiggestellt werden", as simple as possible): the done check at turn end and the one
// brake per task (tasks/ownership.ts brakeOrNudge), each through the real TurnExecutor, ownership and wake queue.
// Owns: these assertions only. Never: real engines, accounts, timers or sleeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { isPaused } from '../../../src/shared/model/tasks.ts';
import type { WakeReason } from '../../../src/shared/model/runs.ts';
import { BRAKE_SAME, BRAKE_TURNS, NUDGES, QUIET_MS } from '../../../src/runtime/tasks/ownership.ts';
import { beginStay, dropStay, stayIn } from '../../../src/runtime/splits/stays.ts';
import { dropWait, keepWait } from '../../../src/runtime/waits/record.ts';
import { fallAsleep } from '../../../src/runtime/waits/sleep.ts';
import { setup } from './fixture.ts';

function world() {
  const h = setup();
  Object.assign(h.services, {
    runs: new Journal({ db: h.db, bus: h.bus, clock: h.clock }),
    router: { route: async () => h.route },
    tools: { ...h.services.tools, get: (name: string) => ({ name, category: 'write_local' }) },
  });
  const task = h.tasks.create({ title: 'Write the notes', assigneeKind: 'agent', assigneeId: h.tom.id, createdBy: 'human' });
  let n = 0;
  /** One turn on the task as the dispatcher runs it: its due wakes claimed, then the turn; `step`: one real tool call. */
  const turn = async (reason: WakeReason, text: string, step = false, sleep = false) => {
    h.wakes.claim(h.tom.id);
    h.state.script = async (input) => { if (step) await input.callTool('files.write', {}, `call_${n}`); if (sleep) fallAsleep(h.services, h.tom.id, `run_${n}`); return { text, stop: 'done' }; };
    await new TurnExecutor(() => h.services).execute(h.request({ runId: `run_${++n}`, taskId: task.id, reason }));
  };
  const nudges = () => h.wakes.list(h.tom.id).filter((w) => w.taskId === task.id && w.claimedAt === undefined && w.reason === 'retry');
  return { ...h, task, turn, nudges };
}

test('a turn that ends on an open task nothing will wake gets one more wake – at most NUDGES in a row without a real step, then it waits on the person', async () => {
  const h = world();
  await h.turn('task', 'I will look at it later.');
  assert.equal(h.nudges().length, 1);
  assert.equal(h.nudges()[0].note, '"Write the notes" is still open and nothing will wake me for it: I finish it, set a wait or a time on it, or close it.');
  for (let i = 1; i < NUDGES; i++) await h.turn('retry', `Still thinking ${i}.`);
  assert.equal(h.nudges().length, 1, `nudge ${NUDGES} is queued`);
  await h.turn('retry', 'Nothing to add.');
  assert.equal(h.nudges().length, 0, 'the cap: no further wake');
  const stuck = h.tasks.get(h.task.id)!;
  assert.equal(stuck.status, 'waiting', 'no silent dead end: it waits on the person');
  assert.deepEqual([stuck.waitingOn?.on, stuck.waitingOn?.who], ['who', 'human']);
  assert.equal(h.chats.messages(h.task.id).filter((message) => /waiting on you: it stayed open after/.test(message.body ?? '')).length, 1, 'one line why');

  h.tasks.update(h.task.id, { status: 'open' } as never, 'human');
  await h.turn('retry', 'Wrote a file.', true);
  assert.equal(h.nudges().length, 1, 'a real tool call starts the count again');
});

test('no nudge when something will wake the task: a time, a wait, a queued wake – or the task is done', async () => {
  const h = world();
  h.tasks.update(h.task.id, { at: h.clock.now() + 3_600_000 }, 'human');
  await h.turn('task', 'Later.');
  assert.equal(h.nudges().length, 0, 'its time wakes it');

  h.tasks.update(h.task.id, { at: null, status: 'waiting', waitingOn: { on: 'who', who: 'human', why: 'which folder' } } as never, 'human');
  await h.turn('task', 'Asked.');
  assert.equal(h.nudges().length, 0, 'a wait');

  h.tasks.update(h.task.id, { status: 'open' } as never, 'human');
  h.wakes.claim(h.tom.id);
  h.state.script = async () => {
    h.wakes.wake({ agentId: h.tom.id, reason: 'message', taskId: h.task.id, conversationId: h.chat.id }); // a line arrived meanwhile
    return { text: 'Ok.', stop: 'done' };
  };
  await new TurnExecutor(() => h.services).execute(h.request({ runId: 'run_line', taskId: h.task.id, reason: 'task' }));
  assert.equal(h.nudges().length, 0, 'a queued wake');
  h.wakes.claim(h.tom.id);

  h.state.script = async () => { h.tasks.finish(h.task.id, { summary: 'Notes written.' } as never, h.tom.id); return { text: 'Done.', stop: 'done' }; };
  await new TurnExecutor(() => h.services).execute(h.request({ runId: 'run_done', taskId: h.task.id, reason: 'retry' }));
  assert.equal(h.nudges().length, 0, 'done');
});

test('no nudge while the agent waits for something for this task (wake.me); one for another task changes nothing', async () => {
  const h = world();
  const set = (taskId: string) => keepWait(h.db, { id: 'wait_1', agentId: h.tom.id, taskId, mode: 'general', note: 'look again', at: h.clock.now() + 3_600_000, made: h.clock.now() }, h.clock.now());
  set(h.task.id);
  await h.turn('task', 'I sleep until then.');
  assert.equal(h.nudges().length, 0);
  dropWait(h.db, 'wait_1');
  set('task_other');
  await h.turn('task', 'Later.');
  assert.equal(h.nudges().length, 1);
});

test('an agent that chose to sleep is not woken for an open task, neither at the end of its turn nor by the quiet pass; just having ended is no choice', async () => {
  const h = world();
  await h.turn('task', 'Good night.', false, true);
  h.clock.advance(QUIET_MS);
  assert.equal(h.nudges().length + h.ownership.quietPass(), 0);
  fallAsleep(h.services, h.tom.id);
  assert.equal(h.ownership.quietPass(), 1);
});

test('the brake: the same turn without progress BRAKE_SAME times in a row pauses the task with one line; the person resumes it', async () => {
  const h = world();
  for (let i = 1; i < BRAKE_SAME; i++) await h.turn('retry', 'Checking the folder again.');
  assert.ok(!isPaused(h.tasks.get(h.task.id)!));
  await h.turn('retry', 'Checking the folder again.');
  assert.ok(isPaused(h.tasks.get(h.task.id)!), 'paused');
  assert.equal(h.nudges().length, 0, 'a paused task is not woken');
  const line = h.chats.messages(h.task.id).find((message) => /Autark paused this task/.test(message.body ?? ''));
  assert.match(line?.body ?? '', new RegExp(`${BRAKE_SAME} turns in a row ended the same way without progress \\(Checking the folder again\\.\\)\\. A line here or Resume in its menu goes on\\.`));
  h.tasks.resume(h.task.id, 'human');
  await h.turn('task', 'Checking the folder again.');
  await h.turn('retry', 'Checking the folder again.');
  assert.ok(!isPaused(h.tasks.get(h.task.id)!), 'a fresh count after the resume');
});

test('4F3 the brake: turns that fail before any work (the engine or router gave no answer) are not "the same way" – they never pause the task by themselves', async () => {
  const h = world();
  const fail = async () => {
    h.wakes.claim(h.tom.id);
    h.state.script = async () => { throw new Error('structured runner: no answer (model-a)'); };
    await new TurnExecutor(() => h.services).execute(h.request({ runId: `run_fail_${Math.random()}`, taskId: h.task.id, reason: 'retry' }));
  };
  for (let i = 0; i < BRAKE_SAME + 1; i++) await fail();
  assert.ok(!isPaused(h.tasks.get(h.task.id)!), 'router/engine failures in a row do not pause');
  assert.ok(!h.chats.messages(h.task.id).some((message) => /Autark paused this task/.test(message.body ?? '')));
  for (let i = 0; i < BRAKE_SAME; i++) await h.turn('retry', 'Checking the folder again.');
  assert.ok(isPaused(h.tasks.get(h.task.id)!), 'the same real turn BRAKE_SAME times still pauses');
});

test('the brake: BRAKE_TURNS automatic turns in a row pause even honest work; a non-automatic turn starts the count again', async () => {
  const h = world();
  for (let i = 1; i < BRAKE_TURNS; i++) await h.turn('retry', `Step ${i} written.`, true);
  await h.turn('message', 'The person wrote; on it.', true);
  for (let i = 1; i < BRAKE_TURNS; i++) await h.turn('retry', `More ${i}.`, true);
  assert.ok(!isPaused(h.tasks.get(h.task.id)!), 'the line in between reset the count');
  await h.turn('retry', 'One more.', true);
  assert.ok(isPaused(h.tasks.get(h.task.id)!));
  assert.ok(h.chats.messages(h.task.id).some((message) => (message.body ?? '').includes(`${BRAKE_TURNS} automatic turns in a row`)));
});

test('2#91 + 2#13 the quiet pass: an open task quiet for QUIET_MS with nothing to wake it nudges its owner once per quiet stretch; a time, a wake or a fresh sign keeps it quiet', async () => {
  const h = world();
  const quiet = () => h.wakes.list(h.tom.id).filter((w) => w.taskId === h.task.id && w.claimedAt === undefined && /quiet for/.test(w.note ?? ''));
  h.wakes.claim(h.tom.id);
  assert.equal(h.ownership.quietPass(), 0, 'just made: not quiet yet');
  h.clock.advance(QUIET_MS - 60_000);
  assert.equal(h.ownership.quietPass(), 0, 'not long enough');

  h.clock.advance(2 * 60_000);
  assert.equal(h.ownership.quietPass(), 1);
  assert.equal(quiet().length, 1);
  assert.equal(quiet()[0].reason, 'retry', 'an automatic turn: the brake counts it');
  assert.match(quiet()[0].note ?? '', /^"Write the notes" has been open and quiet for 31 min and nothing will wake me for it/);
  h.wakes.claim(h.tom.id);
  h.clock.advance(QUIET_MS);
  assert.equal(h.ownership.quietPass(), 0, 'once per quiet stretch, not every pass');

  h.tasks.update(h.task.id, { at: h.clock.now() + 3_600_000 }, 'human'); // a new sign and a time ahead
  h.clock.advance(QUIET_MS + 60_000);
  assert.equal(h.ownership.quietPass(), 0, 'its time wakes it');
  h.tasks.update(h.task.id, { at: null } as never, 'human');
  h.wakes.wake({ agentId: h.tom.id, reason: 'message', taskId: h.task.id, conversationId: h.chat.id });
  h.clock.advance(QUIET_MS + 60_000);
  assert.equal(h.ownership.quietPass(), 0, 'a queued wake');
  h.wakes.claim(h.tom.id);
  assert.equal(h.ownership.quietPass(), 0, 'a wake just claimed: its turn may still run');
  h.clock.advance(QUIET_MS);
  assert.equal(h.ownership.quietPass(), 1, 'a claim long ago is a lost turn: the next quiet stretch nudges again');
});

test('a part of the owner stays with the task: neither check wakes the main turn there; once the stay is over both do again', async () => {
  const h = world();
  const stay = () => beginStay(h.services, { splitId: 'sp_1', agentId: h.tom.id, conversationId: h.task.id, taskId: h.task.id, read: 0 });
  h.wakes.claim(h.tom.id);
  h.state.script = async () => { stay(); return { text: 'A part of me looks after it.', stop: 'done' }; };
  await new TurnExecutor(() => h.services).execute(h.request({ runId: 'run_hand_over', taskId: h.task.id, reason: 'task' }));
  assert.equal(h.nudges().length, 0, 'the turn that gave the task to the part');
  h.clock.advance(QUIET_MS + 1);
  assert.equal(h.ownership.quietPass(), 0, 'nor is a quiet day in it a reason');
  assert.equal(h.ownership.quietAhead(() => true), false, 'nothing here keeps the company running');
  assert.equal(h.tasks.get(h.task.id)!.status, 'open', 'and it does not wait on the person as stuck');

  dropStay(h.db, stayIn(h.db, h.tom.id, h.task.id)!);
  assert.equal(h.ownership.quietPass(), 1, 'the quiet pass reminds the owner again');
  await h.turn('task', 'I will look at it later.');
  assert.equal(h.nudges().length, 1, 'and so does the done check');

  const other = h.tasks.create({ title: 'Another one', assigneeKind: 'agent', assigneeId: h.tom.id, createdBy: 'human' });
  h.wakes.claim(h.tom.id);
  stay();
  h.clock.advance(QUIET_MS + 1);
  h.ownership.quietPass();
  assert.ok(h.wakes.list(h.tom.id).some((wake) => wake.taskId === other.id && wake.reason === 'retry'), 'a task without a part is reminded of as ever');
});
