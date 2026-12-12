// The end of a turn for the check-in (src/runtime/idle/turn-end.ts, round 04.12.2026 DESIGN-2 §3) through the real
// dispatcher, wake queue and scheduler on fake timers – each row of the table: a turn without <idle/> arms one check-in on
// its chat (or task), due 30 minutes, 1 h, 2 h on while check-ins move nothing; a worked one starts the count over; <idle/>
// with nothing open ends it, <idle/> over open work names that work; a person's unanswered line is asked about after a
// minute, once; a failed turn with nothing to restart it gets one with its error, one whose wake went back none; the third
// fruitless check-in (or the twelfth with no other wake) ends them and tells nobody; the next wake from anyone clears that;
// the person's Stop ends it; a call turn decides nothing; parts at work and a pause end it; the row outlasts a restart and
// its note reads "my check-in".
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { flush, setup } from '../dispatcher/fakes.ts';
import { WakeQueueImpl } from '../../../src/runtime/wakes/queue.ts';
import { MAX_CHAIN, PERSON_WAIT_MS, checkInOf, isCheckInWake, readState } from '../../../src/runtime/idle/check-in.ts';
import { noteLines } from '../../../src/runtime/agents/turn-prepare.ts';
import { ORIGINS } from '../../../src/shared/model/origin.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { TurnOutcome } from '../../../src/runtime/agents/turn-types.ts';
import type { SplitService } from '../../../src/runtime/contracts.ts';

const MIN = 60_000;
const NO_MARK = 'My last turn ended without <idle/> and nothing has brought me back since. I go on where I stopped; what waits on someone or something I park (tasks.update waiting/until, tasks.remind at); if nothing is left I answer only <idle/>.';

function world(options: { lead?: boolean } = {}) {
  const h = setup(); // clock: Sat 17 Oct 2026 09:00 UTC, profile zone UTC
  if (options.lead) h.org.add(agent('ag_ida', 'Ida'));
  h.org.add(agent('ag_tom', 'Tom', options.lead ? { managerId: 'ag_ida' } : {}));
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: HUMAN_ID });
  h.dispatcher.start();
  const checkIn = () => checkInOf(h.services.wakes, 'ag_tom');
  const row = () => h.services.wakes.list('ag_tom').find(isCheckInWake);
  /** The person writes to Tom; his turn starts. */
  const line = async (body = 'How far are you?') => {
    h.clock.advance(1_000);
    h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body });
    await flush();
    return h.executor.last();
  };
  /** Tom's running turn ends with `outcome` (status 'done' and no mark unless given). */
  const end = async (outcome: Partial<TurnOutcome> = {}) => {
    h.clock.advance(1_000);
    h.executor.last().finish({ idle: false, ...outcome });
    await flush();
  };
  /** The clock reaches the check-in; its turn starts. */
  const due = async () => {
    const at = checkIn()!.at;
    h.clock.advance(at - h.clock.now());
    h.timers.fire();
    await flush();
    return h.executor.last();
  };
  /** Nobody heard of Tom: no turn of his lead, no notification. */
  const toldNobody = () => {
    assert.equal(h.executor.calls.filter((call) => call.request.agentId === 'ag_ida').length, 0, 'no wake for the lead');
    assert.equal(h.services.wakes.list('ag_ida').length, 0);
    assert.equal(h.notified.length, 0, 'no notification');
  };
  return { ...h, chat, checkIn, row, line, end, due, toldNobody };
}

test('a turn without <idle/> arms one check-in on its chat, due in 30 minutes; <idle/> with nothing open ends it', async () => {
  const h = world();
  await h.line();
  await h.end();
  assert.equal(h.checkIn()?.at, h.clock.now() + 30 * MIN);
  assert.equal(h.checkIn()?.note, NO_MARK);
  assert.equal(h.row()?.origin?.source, ORIGINS.checkIn.source);
  assert.equal(h.row()?.conversationId, h.chat.id, 'it wakes me where the turn ran');
  assert.equal(h.row()?.reason, 'schedule');
  assert.deepEqual(readState(h.services, 'ag_tom'), { asks: 0, chain: 0 });

  const turn = await h.due();
  assert.equal(turn.request.origin?.source, ORIGINS.checkIn.source);
  assert.equal(turn.request.conversationId, h.chat.id);
  assert.deepEqual(turn.request.notes.map((note) => note.text), [NO_MARK]);
  await h.end({ idle: true });
  assert.equal(h.checkIn(), undefined, 'idle: no check-in');
  assert.equal(readState(h.services, 'ag_tom'), undefined, 'and the count is gone');
  assert.equal(h.services.wakes.pending('ag_tom'), 0);
});

test('<idle/> over open work does not end it: the check-in names the task – and the unanswered line first', async () => {
  const h = world();
  const task = h.tasks.create({ title: 'Send the invoices', assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: HUMAN_ID });
  await flush();
  assert.equal(h.executor.last().request.taskId, task.id, 'giving it woke me on it');
  await h.end({ idle: true });
  assert.equal(h.checkIn()?.at, h.clock.now() + 30 * MIN);
  assert.equal(h.checkIn()?.note, `I wrote <idle/>, but still open with nothing set to bring me back: [[tasks 3 ${task.id}:open]]. Each one I do now, give (tasks.update for), park (waiting/until) or drop with the reason – then <idle/>.`);
  assert.equal(h.row()?.taskId, task.id, 'on the task of the turn');

  await h.line('Are they out?');
  await h.end({ idle: true, unanswered: h.chat.id });
  assert.equal(h.checkIn()?.note, `I wrote <idle/>, but Lena wrote to me in ${h.chat.id} and my last turn sent no answer: I answer now with a <chat to="${h.chat.id}"> block.\n\nStill open with nothing set to bring me back: [[tasks 3 ${task.id}:open]]. Each one I do now, give (tasks.update for), park (waiting/until) or drop with the reason – then <idle/>.`);

  h.tasks.update(task.id, { status: 'waiting', waitingOn: { on: 'who', who: HUMAN_ID, why: 'the bank details' } }, 'ag_tom');
  await h.line('Thanks.');
  await h.end({ idle: true });
  assert.equal(h.checkIn(), undefined, 'parked and answered: idle');
});

test('a person\'s line left without any answer is asked about after a minute, once – then the calm pace', async () => {
  const h = world();
  await h.line('Can you send me the file?');
  await h.end({ unanswered: h.chat.id });
  assert.equal(PERSON_WAIT_MS, MIN);
  assert.equal(h.checkIn()?.at, h.clock.now() + MIN, 'the one early look');
  const turn = await h.due();
  assert.equal(turn.request.origin?.source, ORIGINS.checkIn.source);
  await h.end({ worked: true, unanswered: h.chat.id }); // the check-in's own turn still sent nothing
  assert.equal(h.checkIn()?.at, h.clock.now() + 30 * MIN, 'once: the next comes after half an hour');
  assert.deepEqual(readState(h.services, 'ag_tom'), { asks: 0, chain: 1 });
});

test('check-ins come 30 minutes, 1 h, 2 h apart while they move nothing; the third fruitless one ends them and tells nobody', async () => {
  const h = world({ lead: true });
  await h.line();
  await h.end();
  assert.equal(h.checkIn()?.at, h.clock.now() + 30 * MIN);
  for (const [n, wait] of [[2, 60], [3, 120]] as const) {
    const turn = await h.due();
    assert.equal(turn.request.agentId, 'ag_tom');
    await h.end();
    assert.equal(h.checkIn()?.at, h.clock.now() + wait * MIN, `check-in ${n} comes ${wait} minutes on`);
    assert.ok(h.checkIn()!.note.endsWith(`\n\n(check-in ${n} of 3)`), h.checkIn()!.note);
    assert.deepEqual(readState(h.services, 'ag_tom'), { asks: n - 1, chain: n - 1 });
  }
  await h.due();
  await h.end();
  assert.equal(h.checkIn(), undefined, 'three fruitless check-ins: they end');
  assert.deepEqual(readState(h.services, 'ag_tom'), { asks: 3, chain: 3, stuckAt: h.clock.now() });
  h.toldNobody();

  await h.line('Tom, what is missing?'); // the next wake from anyone
  await h.end();
  assert.equal(readState(h.services, 'ag_tom')?.stuckAt, undefined, 'the turn another wake started cleared stuck');
  assert.equal(h.checkIn()?.at, h.clock.now() + 30 * MIN, 'and the count starts over');
  assert.equal(h.checkIn()?.note, NO_MARK);
});

test('a check-in that worked starts the count over: the next comes in 30 minutes, without "check-in n of 3"', async () => {
  const h = world();
  await h.line();
  await h.end();
  await h.due();
  await h.end();
  assert.ok(h.checkIn()!.note.endsWith('\n\n(check-in 2 of 3)'));
  await h.due();
  await h.end({ worked: true });
  assert.equal(h.checkIn()?.at, h.clock.now() + 30 * MIN);
  assert.equal(h.checkIn()?.note, NO_MARK);
  assert.deepEqual(readState(h.services, 'ag_tom'), { asks: 0, chain: 2 });
});

test('twelve check-ins with no other wake, working ones too, end them; nobody is told', async () => {
  const h = world({ lead: true });
  await h.line();
  await h.end();
  for (let n = 1; n < MAX_CHAIN; n++) {
    await h.due();
    await h.end({ worked: true });
    assert.equal(h.checkIn()?.at, h.clock.now() + 30 * MIN, `check-in ${n}`);
  }
  await h.due();
  await h.end({ worked: true });
  assert.equal(MAX_CHAIN, 12);
  assert.equal(h.checkIn(), undefined);
  assert.equal(readState(h.services, 'ag_tom')?.stuckAt, h.clock.now());
  h.toldNobody();
});

test('a failed turn with nothing to restart it gets a check-in in 30 minutes with its error; one whose wake went back none', async () => {
  const h = world();
  await h.line();
  await h.end({ status: 'failed', error: 'The model refused the request.\nrequest id 42' });
  assert.equal(h.checkIn()?.at, h.clock.now() + 30 * MIN);
  assert.equal(h.checkIn()?.note, 'My last turn failed (The model refused the request.) and nothing restarted it. I look at what it left and go on; when the same thing fails again I say what blocks me on the task (tasks.update waiting) instead of trying once more.');
  const turn = await h.due();
  await h.end({ status: 'failed', error: 'The model refused the request.' });
  assert.ok(h.checkIn()!.note.endsWith('\n\n(check-in 2 of 3)'), 'a failed check-in adds one');
  assert.equal(h.checkIn()?.at, h.clock.now() + 60 * MIN);
  assert.equal(turn.request.origin?.source, ORIGINS.checkIn.source);

  const waiting = h.checkIn()!;
  await h.line('Still there?');
  await h.end({ status: 'failed', error: 'The usage limit was reached.', wait: { note: 'My last turn stopped at the usage limit; I go on now.' } });
  assert.deepEqual(h.checkIn(), waiting, 'its wake went back with a restart line: that brings me back, the check-in stays as it was');
  assert.equal(h.services.wakes.list('ag_tom').filter((wake) => !isCheckInWake(wake)).length, 1, 'the wake that went back');
});

test('the person\'s Stop ends the check-in and the count; a call turn decides nothing', async () => {
  const h = world();
  await h.line();
  await h.end();
  const waiting = h.checkIn()!;
  await h.line('Call me.');
  await h.end({ call: true });
  assert.deepEqual(h.checkIn(), waiting, 'a call turn: as it was');
  await h.line('Start the import');
  await h.dispatcher.interrupt('ag_tom', h.chat.id);
  await flush();
  assert.equal(h.checkIn(), undefined);
  assert.equal(readState(h.services, 'ag_tom'), undefined);
});

test('parts of mine still at work end the check-in (their end wakes me); so does a pause', async () => {
  const h = world();
  await h.line();
  await h.end();
  await h.line('Split it up.');
  h.services.splits = { activeOn: () => [{ id: 'sg_1' }], afterParentTurn() {}, endWait() {} } as unknown as SplitService;
  await h.end();
  assert.equal(h.checkIn(), undefined, 'parts at work');
  h.services.splits = undefined;

  await h.line();
  await h.end();
  assert.ok(h.checkIn());
  await h.line('One more thing.');
  h.org.setPaused('ag_tom', true);
  await h.end();
  assert.equal(h.checkIn(), undefined, 'paused: no check-in');
});

test('the check-in lives in the wakes table – a restart finds it – and its note is labelled as mine', async () => {
  const h = world();
  await h.line();
  await h.end();
  const reopened = new WakeQueueImpl({ db: h.db, clock: h.clock });
  assert.deepEqual(checkInOf(reopened, 'ag_tom'), h.checkIn(), 'the row is on disk');
  const at = Date.UTC(2026, 10, 29, 14, 30);
  const [line] = noteLines({ reason: 'schedule', notes: [{ text: h.checkIn()!.note, at, reason: 'schedule' }], origin: ORIGINS.checkIn }, 'UTC');
  assert.equal(line, `[note · Sun 29 Nov 14:30 · my check-in] ${NO_MARK}`);
});
