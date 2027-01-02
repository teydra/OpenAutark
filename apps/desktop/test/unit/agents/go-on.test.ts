// The end of a turn in Full Autark (agents/go-on.ts, through turn-finish.ts): open work that nothing will wake the manager for
// is one 'review' wake that says so. None while something is set that wakes it, after <idle/> about the same work, the person's
// Stop (it rests until they write or let its manager go on), a limit or an error, in a split part, for an executing agent, or
// with the mode off. Turns without any effect in a row bring it later each time.
// Owns: these assertions only. Never: real engines, accounts, timers or sleeps. What becomes of an alarm: waits/wake-rests.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goOn, LINE_REST_MAX, restAfter, type EndedTurn } from '../../../src/runtime/agents/go-on.ts';
import { finishTurn } from '../../../src/runtime/agents/turn-finish.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { endFullAutark, signFullAutark } from '../../../src/runtime/security/full-autark.ts';
import type { AttemptResult, StopKind, TurnRequest } from '../../../src/runtime/agents/turn-types.ts';
import type { EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import { dropWait, keepWait, waitsOf, type Wait } from '../../../src/runtime/waits/record.ts';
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
    agentId: h.tom.id, conversationId: h.chat.id, stop: 'done', stopped: false, idle: false, aside: false, effect: true, asked: false, ...patch,
  });
  const wait = (patch: Partial<Wait> = {}): Wait => {
    const set: Wait = { id: 'wait_1', agentId: h.tom.id, mode: 'general', note: 'look again', made: h.clock.now(), ...patch };
    keepWait(h.db, set, h.clock.now());
    return set;
  };
  return { ...h, task, todo, read, own, ran, ended, wait };
}

test('open work and nothing set: one line with the facts, in the same chat, once however many turns end', () => {
  const h = rig();
  assert.equal(h.ended(), true);
  assert.equal(h.own().length, 1);
  assert.equal(h.own()[0].note, `Full Autark: my last turn ended with open work that nothing will wake me for: ${h.task!.id} "Write the notes".`);
  assert.equal(h.own()[0].conversationId, h.chat.id);
  assert.ok(h.own()[0].dueAt <= h.clock.now(), 'at once after a turn that did something');
  h.ended();
  assert.equal(h.own().length, 1);
});

test('no open work: the turn ends and nothing follows', () => {
  const h = rig(true, false);
  assert.equal(h.ended(), false);
  assert.equal(h.ended({ effect: false }), false);
  assert.equal(h.own().length, 0);
});

test('it put itself to sleep: no line, whatever it waits for; the line comes once the wait is gone', () => {
  const h = rig();
  for (const patch of [{ at: h.clock.now() + 60 * MINUTE }, { source: { tool: 'probe.read' } }, { at: h.clock.now() + MINUTE, every: '30m' }] as Partial<Wait>[]) {
    const set = h.wait(patch);
    assert.equal(h.ended(), false, JSON.stringify(patch));
    dropWait(h.db, set.id);
  }
  assert.equal(h.ended(), true);
});

test('an alarm of every day is a habit, no sleep – unless it is set for that task', () => {
  const h = rig();
  h.wait({ at: h.clock.now() + 600 * MINUTE, every: 'daily' });
  assert.equal(h.ended(), true);
  h.wait({ at: h.clock.now() + 600 * MINUTE, every: 'daily', taskId: h.task!.id });
  assert.equal(h.ended(), false);
  assert.equal(h.own().length, 0, 'and the line from before is gone');
});

test('work that waits for another to-do, a time or a person has its waker: no line', () => {
  const h = rig(true, false);
  const first = h.org.add({ ...agent('ag_mia', 'Mia'), managerId: h.tom.id });
  const theirs = h.tasks.create({ title: 'Draw it', assigneeKind: 'agent', assigneeId: first.id, createdBy: h.tom.id });
  h.todo('Print it', { status: 'waiting', waitingOn: { on: 'task', taskId: theirs.id, why: 'the drawing' } });
  h.todo('Send it', { at: h.clock.now() + 600 * MINUTE });
  h.todo('Name it', { status: 'waiting', waitingOn: { on: 'who', who: 'human', why: 'which name' } });
  assert.equal(h.ended(), false);
  assert.equal(h.own().length, 0);
});

test('work that waits for something outside which nobody watches is named with what it waits for; watched, it is not', () => {
  const h = rig(true, false);
  const task = h.todo('Publish it', { status: 'waiting', waitingOn: { on: 'outside', why: 'the review of the store' } });
  assert.equal(h.ended(), true);
  assert.match(h.own()[0].note!, /"Publish it" \(waiting: the review of the store\)\.$/);
  h.wait({ source: { tool: 'probe.read', args: {} }, taskId: task.id });
  assert.equal(h.ended(), false);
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
  const doer = h.org.add({ ...agent('ag_doer', 'Doer'), managerId: h.tom.id });
  assert.equal(h.ended({ agentId: doer.id }), false);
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

test('<idle/> after the line is its decision about that work; new open work is told', () => {
  const h = rig();
  assert.equal(h.ended({ idle: true }), true, 'it may not know yet what is open');
  h.ran();
  assert.equal(h.ended({ idle: true }), false);
  assert.equal(h.ended({ idle: true, asked: true }), false, 'a line of the person about something else changes nothing there');
  h.todo('Draw the cover');
  assert.equal(h.ended({ idle: true }), true);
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
  assert.equal(h.ended({ asked: true }), true);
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
  assert.equal(far({ effect: false, asked: true }), 0);
  assert.equal(far({ effect: false }) / MINUTE, 1, 'counted from the start');
  assert.equal(far({ effect: true }), 0);
  assert.equal(restAfter(200, LINE_REST_MAX), LINE_REST_MAX, 'it never goes silent for good');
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
  assert.equal(h.own().length, 0);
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
  assert.equal(later(), false);
});
