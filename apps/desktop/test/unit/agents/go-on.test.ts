// The normal end of a turn (agents/go-on.ts, through turn-finish.ts). In Full Autark an agent that leads and did not put itself to
// sleep is asked what it can do next: one 'review' wake with the facts, whether work is open or not. None once it chose sleep,
// while its own work still runs, after the person's Stop (it rests until they write or let its manager go on), a limit or an
// error, in a split part, for an executing agent, or with the mode off. Turns in a row that changed nothing bring it later each time.
// Owns: these assertions only. Never: real engines, accounts, timers or sleeps. What becomes of an alarm: waits/wake-rests.test.ts;
// the same turn in every mode: three-modes.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goOn, LINE_PAUSE_MAX, type EndedTurn } from '../../../src/runtime/agents/go-on.ts';
import { changedSomething, pauseAfter } from '../../../src/runtime/agents/rhythm.ts';
import { finishTurn } from '../../../src/runtime/agents/turn-finish.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { endFullAutark, signFullAutark } from '../../../src/runtime/security/full-autark.ts';
import type { AttemptResult, StopKind, TurnRequest } from '../../../src/runtime/agents/turn-types.ts';
import type { EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import { keepWait, waitsOf, type Wait } from '../../../src/runtime/waits/record.ts';
import { fallAsleep, sleepOf, wakeUp } from '../../../src/runtime/waits/sleep.ts';
import { beginStay } from '../../../src/runtime/splits/stays.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { agent } from '../chat/harness.ts';
import { setup } from './fixture.ts';

const DRAWN = [[0.1, 0.5, 0.2, 0.4, 0.3, 0.6, 0.4, 0.4], [0.5, 0.5, 0.6, 0.4, 0.7, 0.6, 0.8, 0.4]];
const MINUTE = 60_000;

/** `work`: it has one open to-do that nothing brings it back to. */
function rig(on = true, work = true) {
  const h = setup();
  if (on) signFullAutark(h.services, DRAWN, 1000);
  h.services.waits = { list: (agentId: string) => waitsOf(h.db, agentId), notBefore: () => {} } as never;
  /** The wakes that came with a task run now. */
  const read = () => h.wakes.done(h.wakes.claim(h.tom.id).map((wake) => wake.id));
  const todo = (title: string, patch: Record<string, unknown> = {}) => {
    const task = h.tasks.create({ title, assigneeKind: 'agent', assigneeId: h.tom.id, createdBy: 'human' });
    if (Object.keys(patch).length) h.tasks.update(task.id, patch as never, 'human');
    read();
    return task;
  };
  const task = work ? todo('Write the notes') : undefined;
  const own = (agentId = h.tom.id) => h.wakes.list(agentId).filter((wake) => wake.reason === 'review');
  /** Takes the sent wake away, as its turn would. */
  const ran = () => h.wakes.cancelKey!(h.tom.id, 'full-autark');
  const ended = (patch: Partial<EndedTurn> = {}): boolean => goOn(h.services, {
    agentId: h.tom.id, conversationId: h.chat.id, stop: 'done', runId: 'run_1', stopped: false, aside: false, effect: true, ...patch,
  });
  const wait = (patch: Partial<Wait> = {}): Wait => {
    const set: Wait = { id: 'wait_1', agentId: h.tom.id, mode: 'general', note: 'look again', made: h.clock.now(), ...patch };
    keepWait(h.db, set, h.clock.now());
    return set;
  };
  return { ...h, task, todo, read, own, ran, ended, wait };
}

test('it just stopped: one line, a question and the facts, in the same chat, once however many turns end', () => {
  const h = rig();
  assert.equal(h.ended(), true);
  assert.equal(h.own().length, 1);
  assert.equal(h.own()[0].note, `What can I do next? Open: ${h.task!.id} "Write the notes".`);
  assert.equal(h.own()[0].conversationId, h.chat.id);
  assert.ok(h.own()[0].dueAt <= h.clock.now(), 'at once after a turn that did something');
  h.ended();
  assert.equal(h.own().length, 1);
});

test('nothing open, or only what something else brings on: the line comes all the same and says so', () => {
  const h = rig(true, false);
  assert.equal(h.ended(), true);
  assert.equal(h.own()[0].note, 'What can I do next? Nothing of mine is open.');
  h.todo('Send it', { at: h.clock.now() + 600 * MINUTE });
  assert.equal(h.ended(), true);
  assert.equal(h.own()[0].note, 'What can I do next? What I have open waits for something that wakes me.');
});

test('it put itself to sleep in this turn: no line; an alarm it set, or a sleep from before, is none', () => {
  const h = rig();
  fallAsleep(h.services, h.tom.id, 'run_1');
  assert.equal(h.ended(), false);
  assert.equal(h.own().length, 0);
  assert.equal(h.ended({ runId: 'run_2' }), true);
  fallAsleep(h.services, h.tom.id, 'run_2');
  h.wait({ at: h.clock.now() + 60 * MINUTE });
  assert.equal(h.ended({ runId: 'run_3' }), true, 'the alarm may ring beside other work');
});

test('a turn of its own that is due comes first; one that is due later is no reason to stand still', () => {
  const h = rig();
  h.wakes.wake({ agentId: h.tom.id, reason: 'message', note: 'news' });
  assert.equal(h.ended(), false);
  h.read();
  h.wakes.wake({ agentId: h.tom.id, reason: 'schedule', note: 'tomorrow', dueAt: h.clock.now() + 600 * MINUTE });
  assert.equal(h.ended(), true);
});

test('work that waits for another to-do, a time or a person has its waker: it is not named', () => {
  const h = rig();
  const first = h.org.add({ ...agent('ag_mia', 'Mia'), managerId: h.tom.id });
  const theirs = h.tasks.create({ title: 'Draw it', assigneeKind: 'agent', assigneeId: first.id, createdBy: h.tom.id });
  h.todo('Print it', { status: 'waiting', waitingOn: { on: 'task', taskId: theirs.id, why: 'the drawing' } });
  h.todo('Send it', { at: h.clock.now() + 600 * MINUTE });
  h.todo('Name it', { status: 'waiting', waitingOn: { on: 'who', who: 'human', why: 'which name' } });
  assert.equal(h.ended(), true);
  assert.equal(h.own()[0].note, `What can I do next? Open: ${h.task!.id} "Write the notes".`);
});

test('work that waits for something outside which nobody watches is named with what it waits for; watched, it is not', () => {
  const h = rig(true, false);
  const task = h.todo('Publish it', { status: 'waiting', waitingOn: { on: 'outside', why: 'the review of the store' } });
  assert.equal(h.ended(), true);
  assert.match(h.own()[0].note!, /"Publish it" \(waiting: the review of the store\)\.$/);
  h.wait({ source: { tool: 'probe.read', args: {} }, taskId: task.id });
  h.ended();
  assert.doesNotMatch(h.own()[0].note!, /Publish it/);
});

test('three are named, the rest is counted', () => {
  const h = rig(true, false);
  for (let i = 1; i <= 5; i++) h.todo(`Piece ${i}`);
  h.ended();
  assert.equal(h.own()[0].note!.match(/"Piece \d"/g)?.length, 3);
  assert.match(h.own()[0].note!, /; and 2 more\.$/);
});

test('parts at work wake it when they end; one that stays with a task and rests does not', () => {
  const h = rig();
  const splits = [{ id: 'sp_1', status: 'queued' }];
  h.services.splits = { list: () => [{ id: 'sg_1', splits }] } as never;
  assert.equal(h.ended(), false);
  beginStay(h.services, { splitId: 'sp_1', agentId: h.tom.id, conversationId: 'task_other' });
  h.db.run("UPDATE kv SET value = json_set(value, '$.rests', json('true')) WHERE value LIKE '%sp_1%'");
  assert.equal(h.ended(), true);
});

test('off, switched off again, a split part or a call, an executing agent: no line', () => {
  assert.equal(rig(false).ended(), false);
  const h = rig();
  assert.equal(h.ended({ aside: true }), false);
  assert.equal(sleepOf(h.services as never, h.tom.id), undefined, 'a part says nothing about the agent itself');
  const doer = h.org.add({ ...agent('ag_doer', 'Doer'), managerId: h.tom.id });
  assert.equal(h.ended({ agentId: doer.id }), false);
  assert.ok(sleepOf(h.services as never, doer.id), 'its end is sleep');
  endFullAutark(h.services, 2000);
  assert.equal(h.ended(), false);
  assert.equal(h.own().length, 0);
});

test('switching off withdraws the line that already waits', () => {
  const h = rig();
  assert.equal(h.ended(), true);
  assert.equal(h.own().length, 1);
  endFullAutark(h.services, 2000);
  assert.equal(h.own().length, 0);
});

test('talk, a note, a task touched and a look through a shell change nothing: such rounds rest longer each time', () => {
  const use = (name: string, category: string, native = false) => [{ name, category, native, ok: true }] as NonNullable<AttemptResult['tools']>;
  for (const reason of ['review', 'schedule']) {
    for (const tools of [[], use('chat.send', 'think'), use('tasks.save', 'think'), use('memory.write', 'think'), use('files.read', 'read'), use('shell.exec', 'write_system')])
      assert.equal(changedSomething(tools, reason), false, `${reason} ${tools[0]?.name}`);
    assert.equal(changedSomething(use('files.write', 'write_files'), reason), true);
  }
  assert.equal(changedSomething(use('shell.exec', 'write_system'), 'message'), true);
});

test('a limit and an error send nothing; the turn after them does', () => {
  const h = rig();
  assert.equal(h.ended({ stop: 'limit' }), false);
  assert.equal(h.ended({ stop: 'error' }), false);
  assert.equal(h.ended({ stop: 'interrupted' }), false);
  assert.equal(h.ended(), true);
});

test('the person\'s Stop: a waiting line goes, and it rests until the person asks for something', () => {
  const h = rig();
  h.ended();
  assert.equal(h.ended({ stop: 'interrupted', stopped: true }), false);
  assert.equal(h.own().length, 0, 'the waiting one is gone');
  assert.equal(h.ended(), false, 'a turn something else woke does not end the rest');
  assert.equal(h.ended({ asked: h.clock.now() }), true);
  h.ran();
  assert.equal(h.ended(), true, 'and it goes on from there');
});

test('a Stop also ends when the person lets its manager go on, which lets its whole team', () => {
  const h = rig();
  h.ended({ stop: 'interrupted', stopped: true });
  h.clock.advance(MINUTE);
  Object.assign(h.org.get(h.tom.id)!, { goesOnAt: h.clock.now() });
  assert.equal(h.ended(), true);
});

test('five rounds without any effect: each line comes later than the one before; an effect or the person\'s line makes it short again', () => {
  const h = rig();
  const far = (patch: Partial<EndedTurn>) => { h.ended(patch); const due = h.own()[0].dueAt - h.clock.now(); h.ran(); h.clock.advance(MINUTE); return Math.max(0, due); };
  assert.deepEqual([1, 2, 3, 4, 5].map(() => far({ effect: false }) / MINUTE), [1, 2, 4, 8, 16]);
  assert.equal(far({ effect: false, asked: h.clock.now() }), 0);
  assert.equal(far({ effect: false }) / MINUTE, 1, 'counted from the start');
  assert.equal(far({ effect: true }), 0);
  assert.equal(pauseAfter(200, LINE_PAUSE_MAX), LINE_PAUSE_MAX, 'it never goes silent for good');
});

test('through finishTurn: a done turn with open work gets its line, a Stop rests and the person\'s line wakes it up again; an alarm\'s look through a shell is no effect', async () => {
  const h = rig();
  let lastSeq = 0;
  const finish = async (result: EngineTurnResult, stopKind?: StopKind, patch: Partial<TurnRequest> = {}, tools: AttemptResult['tools'] = []) => {
    const request = h.request({ control: { lastSeq: 0, steeredSeq: 0, ...(stopKind ? { stopKind } : {}) }, ...patch });
    const plan = (await planTurn(h.services, request))!;
    finishTurn(h.services, plan, { ...h.routed(), lastSeq }, request, h.attempt(result, { tools }));
  };
  const writes = (body: string) => {
    lastSeq = h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body }).seq;
    h.read(); // the line's wake is the turn that runs now
  };
  writes('Build it');
  await finish({ text: 'Half of it stands.', stop: 'done' });
  assert.equal(h.own().length, 1);
  h.ran();
  await finish({ text: 'That one can rest.\n<idle/>', stop: 'done' });
  assert.equal(h.own().length, 1, 'the mark is an ordinary end here');
  h.ran();
  fallAsleep(h.services, h.tom.id, 'run_1');
  await finish({ text: 'Good night.', stop: 'done' });
  assert.equal(h.own().length, 0, 'it chose to sleep');
  wakeUp(h.services, h.tom.id);
  await finish({ text: 'Was on it', stop: 'interrupted' }, 'human');
  await finish({ text: 'Something else woke me.', stop: 'done' });
  assert.equal(h.own().length, 0, 'it rests');
  writes('Go on');
  await finish({ text: 'On it.', stop: 'done' });
  assert.equal(h.own().length, 1);

  const later = () => h.own()[0].dueAt > h.clock.now();
  const command = [{ name: 'shell.exec', category: 'write_system' as const, native: false, ok: true }];
  await finish({ text: 'Still red.', stop: 'done' }, undefined, { reason: 'schedule' }, command);
  assert.equal(later(), true);
  await finish({ text: 'Built.', stop: 'done' }, undefined, { reason: 'review' }, command);
  assert.equal(later(), true);
  await finish({ text: 'Built.', stop: 'done' }, undefined, { reason: 'event' }, command);
  assert.equal(later(), false, 'news began it: the command is work');
});
