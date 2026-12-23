// A turn that takes the app down with it (22.12.2026, to-do 3.1.37): a person's message whose turn every start cut off was taken
// up again at every start without end (61 of 61). After three crashes in the same place it waits for a person: one line in the
// chat, one tap or a new message goes on, nothing is lost, and an ordinary restart counts nothing.
// Owns: these assertions only, on one database started several times (world.ts). Never: real engines, timers or a network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TurnDeps } from '../../../src/runtime/agents/dispatch-runs.ts';
import { heldText, takeUpHeld } from '../../../src/runtime/agents/held-turns.ts';
import { CRASH_CUTS, CUTS_AT_MOST } from '../../../src/runtime/agents/turn-cuts.ts';
import { recordShutdownRuns } from '../../../src/runtime/runs/journal.ts';
import type { Db } from '../../../src/runtime/db/database.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { heldOf } from '../../../src/shared/model/held-turn.ts';
import type { ManualClock } from '../fakes.ts';
import { agent } from '../chat/harness.ts';
import { record } from '../devices/sync-net.ts';
import { boot, type Brain, type World } from './world.ts';

const TOM = 'ag_tom';
const EVA = 'ag_eva';
const hang: Brain = async () => ({ hang: true });
const answer: Brain = async () => ({ text: 'Done.' });

/** A phone whose places for programs are all taken: a turn on a CLI waits, for ever or (`free`) for a moment. */
interface Places { free: boolean }
const gateOf = (places: Places): TurnDeps['memoryGate'] => ({
  acquire: async () => () => {}, engineStarts: () => {},
  program: (_runId, report) => {
    report({ freeMiB: 4096, reservedMiB: 0, targetMiB: 0, short: 'programs' });
    return places.free ? Promise.resolve() : new Promise(() => {});
  },
});

/** One start of the runtime on `last`'s database and clock (or on a new one). */
function start(brain: Brain, last?: { db: Db; clock: ManualClock }, places?: Places) {
  const w = boot({ agents: [agent(TOM, 'Tom'), agent(EVA, 'Eva')], brain, ...(last ? { db: last.db, clock: last.clock } : {}), ...(places ? { memoryGate: gateOf(places) } : {}) });
  const { route } = w.services.router;
  if (places) w.services.router.route = async (request) => ({ ...await route(request), engine: 'claude' }); // only a CLI needs a place
  const settings = w.services.settings.get();
  w.services.settings.get = () => ({ ...settings, routing: { ...settings.routing, allowPaidFallback: true } });
  w.start();
  return w;
}

/** The world across its starts, closed with the test. */
function world(t: { after(fn: () => void): void }, brain: Brain, places?: Places) {
  let w = start(brain, undefined, places);
  t.after(() => { w.crash(); w.db.close(); });
  const next = async (then: Brain, end: (w: World) => Promise<void> = async (last) => { last.crash(); }) => {
    await end(w);
    w = start(then, w, places);
    await w.settle(12);
    return w.turns.length;
  };
  return {
    get w() { return w; },
    next,
    /** Turns that `count` starts began, each after a crash. */
    crashes: async (count: number, then: Brain = hang) => { let turns = 0; for (let i = 0; i < count; i++) turns += await next(then); return turns; },
    async asks(body = 'Finish the report.') {
      const chat = w.chats.create({ agentIds: [TOM], createdBy: 'human' });
      w.chats.send({ conversationId: chat.id, authorId: 'human', body });
      await w.settle(12);
      return chat.id;
    },
    lines: (chatId: string) => w.chats.messages(chatId).filter((message) => heldOf(message)),
  };
}

test('a message whose turn every start cuts off stops after three crashes, and its chat says so in one line', async (t) => {
  const at = world(t, hang);
  const chat = await at.asks();
  assert.equal(at.w.turns.length, 1, 'it starts');
  assert.equal(await at.crashes(CRASH_CUTS - 1), CRASH_CUTS - 1, 'a turn that was cut off is taken up again');
  assert.equal(at.lines(chat).length, 0, 'nothing to say yet');
  assert.equal(await at.crashes(58), 0, 'after the third crash it does not begin again, however often the app starts');
  assert.deepEqual(at.lines(chat).map((line) => line.meta.status?.text), [heldText('Tom')], 'one line, not one per start');
  assert.equal(at.w.wakes.held!().length, 1, 'the work is still there');
  assert.equal(at.w.wakes.dueAgents().length, 0, 'and no clock counts it');
});

test('one tap takes it up again: the message gets its answer and the line goes', async (t) => {
  const at = world(t, hang);
  const chat = await at.asks('Finish the report.');
  await at.crashes(CRASH_CUTS);
  const [line] = at.lines(chat);
  assert.equal(await at.next(answer), 0, 'a start alone does not begin it');
  assert.equal(takeUpHeld(at.w.services, line!, 'Lena'), true);
  assert.equal(at.lines(chat).length, 0, 'the line goes with the tap');
  await at.w.settle();
  assert.equal(at.w.turns.length, 1);
  assert.match(at.w.turns[0]!.input, /Finish the report\./, 'the turn reads the message itself');
  assert.equal(at.w.runs.get(at.w.turns[0]!.runId)?.status, 'done', 'and gets to its end');
  assert.equal(await at.crashes(3, answer), 0, 'and it is over');
  assert.equal(takeUpHeld(at.w.services, line!, 'Lena'), true, 'a second tap from a device that still shows the line does no harm');
  await at.w.settle(12);
  assert.equal(at.w.turns.length, 0);
});

test('taken up again, it has its three tries again', async (t) => {
  const at = world(t, hang);
  const chat = await at.asks();
  await at.crashes(CRASH_CUTS);
  takeUpHeld(at.w.services, at.lines(chat)[0]!, 'Lena');
  await at.w.settle(12);
  assert.equal(at.w.turns.length, 1);
  assert.equal(await at.crashes(20), CRASH_CUTS - 1);
  assert.equal(at.lines(chat).length, 1);
});

test('a new message in the chat takes it up as well: one turn reads both, the line goes', async (t) => {
  const at = world(t, hang);
  const chat = await at.asks('Finish the report.');
  await at.crashes(CRASH_CUTS);
  await at.next(answer);
  at.w.chats.send({ conversationId: chat, authorId: 'human', body: 'Are you there?' });
  await at.w.settle(12);
  assert.equal(at.w.turns.length, 1, 'one turn for both');
  assert.match(at.w.turns[0]!.input, /Finish the report\.[\s\S]*Are you there\?/);
  assert.equal(at.lines(chat).length, 0);
  assert.equal(at.w.wakes.held!().length, 0);
});

test('an ordinary restart uses up no try, with the turn closed or still open', async (t) => {
  const at = world(t, hang);
  const chat = await at.asks();
  const quit = async (w: World) => { await w.dispatcher.stop(); w.crash(); };
  const cutShort = async (w: World) => { recordShutdownRuns(w.services, w.dispatcher.activity().map((run) => run.runId)); w.crash(); }; // the PC was off before the turn had closed
  await at.crashes(CRASH_CUTS - 1); // one more crash would be the third
  for (let i = 0; i < 20; i++) assert.equal(await at.next(hang, i % 2 ? quit : cutShort), 1, `restart ${i + 1} goes on`);
  assert.equal(at.lines(chat).length, 0);
  assert.equal(await at.next(hang), 0, 'the third crash');
});

test('a turn that ended in between sets the count back', async (t) => {
  const at = world(t, hang);
  const chat = await at.asks();
  for (let i = 0; i < 4; i++) {
    if (i) { at.w.chats.send({ conversationId: chat, authorId: 'human', body: `And part ${i + 1}.` }); await at.w.settle(12); }
    assert.equal(await at.crashes(CRASH_CUTS - 1), CRASH_CUTS - 1, `round ${i + 1}: it is taken up again`);
    at.w.state.brain = answer;
    assert.equal(await at.next(answer, async (w) => { await w.dispatcher.stop(); w.crash(); }), 1, 'and ends');
    await at.next(hang);
  }
  assert.equal(at.lines(chat).length, 0);
});

test('a turn that got further each time goes on longer, but not for ever; the same step again is the same place', async (t) => {
  let step = 0;
  /** Each try does one step before the app dies; the journal holds it as tools/registry.ts writes it. */
  const steps = (name: () => string): Brain => async ({ runId, services }) => {
    services.runs.item(runId, { kind: 'tool_call', name: 'files.read', data: { args: JSON.stringify({ path: name() }) } });
    return { hang: true };
  };
  const further = steps(() => `step ${++step}`);
  const at = world(t, further);
  const chat = await at.asks();
  assert.equal(await at.crashes(30, further), CUTS_AT_MOST - 1, `${CUTS_AT_MOST} tries in all`);
  assert.equal(at.lines(chat).length, 1);
  const same = world(t, steps(() => 'the same'));
  await same.asks();
  assert.equal(await same.crashes(30, steps(() => 'the same')), CRASH_CUTS - 1);
});

// 23.12.2026: on a phone a turn has its run before it has a place for its program, so its journal alone looks like a turn that died at its first step.
test('a turn that only waited for a place for its program is a bystander: other work took the app down', async (t) => {
  const places = { free: false };
  const at = world(t, answer, places);
  const chat = await at.asks();
  assert.equal(at.w.dispatcher.activity()[0]?.queued, 'programs', 'it waits');
  assert.equal(await at.crashes(CRASH_CUTS, answer), 0, 'its engine never ran');
  assert.deepEqual([at.lines(chat).length, at.w.wakes.held!().length], [0, 0], 'it is not held');
  places.free = true;
  assert.equal(await at.next(answer), 1, 'with a place it runs');
  assert.equal(at.w.runs.get(at.w.turns[0]!.runId)?.status, 'done');
});

test('once it has its place it counts like any other turn', async (t) => {
  const at = world(t, hang, { free: true });
  const chat = await at.asks();
  assert.equal(at.w.turns.length, 1);
  assert.equal(await at.crashes(10), CRASH_CUTS - 1);
  assert.equal(at.lines(chat).length, 1);
});

test('a line from an agent is held in the same way, and the person reads it in their own chat with that agent', async (t) => {
  const at = world(t, hang);
  const room = at.w.chats.create({ agentIds: [TOM, EVA], createdBy: TOM, title: 'Numbers for the report', humans: false });
  const ofEva = () => at.w.turns.filter((turn) => turn.agentId === EVA).length;
  at.w.chats.send({ conversationId: room.id, authorId: TOM, body: 'Eva, please check the numbers.', mentions: [EVA] });
  await at.w.settle(12);
  assert.equal(ofEva(), 1);
  await at.crashes(CRASH_CUTS);
  assert.equal(await at.crashes(10), 0);
  assert.deepEqual(at.w.wakes.held!().map((wake) => wake.agentId), [EVA]);
  assert.equal(at.lines(room.id).length, 0, 'in a room no person reads it would go unseen');
  const own = at.w.chats.list().filter((chat) => at.lines(chat.id).length > 0);
  assert.equal(own.length, 1, 'one line in all');
  assert.match(at.lines(own[0]!.id)[0]!.meta.status!.text, /while Eva was working on “Numbers for the report”/);
  await at.next(answer);
  at.w.chats.send({ conversationId: room.id, authorId: TOM, body: 'Eva, any news?', mentions: [EVA] });
  await at.w.settle(12);
  assert.equal(ofEva(), 1, 'a new line of the colleague takes it up too, in one turn');
  assert.equal(at.w.wakes.held!().length, 0);
  assert.equal(at.lines(own[0]!.id).length, 0);
});

test('the agent lives on another PC, which holds the message: the tap here sends the work there, and what arrives there takes it up', async (t) => {
  const there = world(t, hang);
  const chat = await there.asks();
  await there.crashes(CRASH_CUTS);
  const [line] = there.lines(chat);
  const here = world(t, answer).w; // this PC has the line by the sync, not the wake
  new DevicesRepo(here.db).upsert(record('dev_there', { joinedAs: 'ceo' }));
  here.org.get(TOM)!.deviceId = 'dev_there';
  assert.equal(takeUpHeld(here.services, line!, 'Lena'), true);
  await here.settle(12);
  assert.equal(here.turns.length, 0, 'his turns run there alone');
  const sent = here.wakes.claim(TOM); // what the hand-over sends (devices/sync/wakes.ts)
  assert.deepEqual(sent.map((wake) => [wake.reason, wake.conversationId]), [['manual', chat]]);
  assert.equal(await there.next(answer), 0);
  there.w.wakes.wake({ agentId: TOM, reason: sent[0]!.reason, conversationId: chat, note: sent[0]!.note, coalesceKey: `linked:manual:${chat}:` });
  await there.w.settle(12);
  assert.equal(there.w.turns.length, 1);
  assert.match(there.w.turns[0]!.input, /Finish the report\./, 'the turn there reads the message itself');
  assert.deepEqual([there.lines(chat).length, there.w.wakes.held!().length], [0, 0], 'and the line goes, on every PC');
});

test('every other chat of the same agent goes on while one is held', async (t) => {
  const at = world(t, hang);
  const first = await at.asks('This one kills the app.');
  await at.crashes(CRASH_CUTS);
  await at.next(answer);
  const second = await at.asks('And this one is fine.');
  assert.equal(at.w.turns.length, 1);
  assert.match(at.w.turns[0]!.input, /this one is fine/);
  assert.equal(at.lines(first).length, 1, 'the held one still waits');
  assert.equal(at.lines(second).length, 0);
});
