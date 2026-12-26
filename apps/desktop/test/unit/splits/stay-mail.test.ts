// Piece B. A part of an agent stays with a chat: a line there reaches that part and no turn of the main part, so the person
// gets one answer. Each test counts the turns that got the line, over every way it can take (stay-mail-rig.ts got()).
// Owns: these assertions only. Never: how long a part lives (stay-life*.test.ts), the open lines (stay-open-lines*.test.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { chatWakeKey } from '../../../src/runtime/chat/delivery-route.ts';
import { nudgeKey, nudgeNote } from '../../../src/runtime/chat/group-wake.ts';
import { quietAt, stayOf } from '../../../src/runtime/splits/stays.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import { agent } from '../chat/harness.ts';
import type { Brain, World } from '../integration/world.ts';
import { atRest, beats, held, mail, PART, TOM, type MailWorld } from './stay-mail-rig.ts';

const done: Brain = async () => ({ text: 'Done.' });
const MARA = 'ag_mara';

/** A runtime that dies with its test. */
function world(t: TestContext, options: Parameters<typeof mail>[1] = {}, brain: Brain = done): MailWorld {
  const w = mail(brain, options);
  t.after(() => { w.crash(); if (!options.last) w.db.close(); });
  return w;
}
/** With a title of its own: a chat without one is called after its first line, and every later line is shown with that name. */
const chatOf = (w: World, agentIds = [TOM]) => w.chats.create({ agentIds, createdBy: 'human', title: 'Daily' }).id;
const lanes = (w: MailWorld, words: string) => w.got(words).map(({ lane, how }) => `${lane} ${how}`);
const readMark = (w: World, chat: string) => w.chats.members(chat).find((one) => one.memberId === TOM)!.readSeq;
const CALL = { id: 'call_1', participant: 'device:pc', name: 'laptop' };
/** What the person says in a call of this chat, as its transcript keeps it. */
const spoken = (w: MailWorld, chat: string, body: string) => w.says(chat, body, { silent: true, meta: { call: CALL } });
/** The call's voice hands work to the agent (calls/live/bridge.ts; the verdict at its end comes under the same key). */
const handedOver = (w: World, conversationId: string, words: string) =>
  w.wakes.wake({ agentId: TOM, reason: 'message', conversationId, coalesceKey: `call:${CALL.id}`, note: `[Live call in "Daily": my voice hands this to me]\nThe person: "${words}"` });
/** Work of the main part in this chat that is no line: a part of it came back. */
const comesBack = (w: World, conversationId: string, note = 'My parts came back.') => w.wakes.wake({ agentId: TOM, reason: 'child', conversationId, note });

test('a line while the part rests starts that part, and no turn of the main part', async (t) => {
  const w = world(t);
  const chat = chatOf(w);
  await atRest(w, chat);
  const line = w.says(chat, 'How is the report?');
  await w.settle();
  assert.deepEqual(lanes(w, 'How is the report?'), ['part input']);
  assert.equal(w.answers('main'), 0);
  assert.equal(w.answers('part'), 1, 'and once');
  assert.deepEqual(w.ends.map(({ status, read }) => ({ status, read })), [{ status: 'done', read: line.seq }]);
  assert.equal(stayOf(w.db, PART)?.seen, line.seq);
  assert.equal(readMark(w, chat), line.seq, 'for the agent the line is read');
  assert.equal(w.wakes.list(TOM).length, 0);
});

test('a line while the part works goes into its running turn and is read with it', async (t) => {
  const w = world(t);
  const chat = chatOf(w);
  await atRest(w, chat);
  const work = held();
  w.state.brain = work.brain;
  w.says(chat, 'Start with the numbers.');
  await work.on('part');
  const second = w.says(chat, 'And add last week.');
  await beats();
  assert.deepEqual(lanes(w, 'add last week'), ['part steer']);
  await work.letGo('part');
  await w.settle();
  assert.equal(w.answers('part'), 1, 'no second turn for it');
  assert.equal(w.answers('main'), 0);
  assert.equal(w.ends[0]?.read, second.seq);
  assert.equal(stayOf(w.db, PART)?.seen, second.seq);
});

test('a line in the last moment of its turn starts the next one', async (t) => {
  const w = world(t);
  const chat = chatOf(w);
  await atRest(w, chat);
  const work = held();
  w.state.brain = work.brain;
  const first = w.says(chat, 'Start with the numbers.');
  await work.on('part');
  w.steers.takes = false;
  w.says(chat, 'And add last week.');
  await beats();
  await work.letGo('part');
  await beats();
  assert.equal(w.ends[0]?.read, first.seq, 'what the engine did not take is not read');
  await work.letGo('part');
  await w.settle();
  assert.deepEqual(lanes(w, 'add last week'), ['part input']);
  assert.equal(w.answers('part'), 2);
  assert.equal(w.answers('main'), 0);
});

test('a line while the main part works elsewhere is answered at once, beside it', async (t) => {
  const w = world(t);
  const [chat, other] = [chatOf(w), chatOf(w)];
  await atRest(w, chat);
  const work = held();
  w.state.brain = work.brain;
  w.says(other, 'Something long, please.');
  await work.on('main');
  w.says(chat, 'How is the report?');
  await work.letGo('part');
  await beats();
  assert.deepEqual(lanes(w, 'How is the report?'), ['part input']);
  await work.letGo('main');
  await w.settle();
  assert.deepEqual(lanes(w, 'How is the report?'), ['part input']);
  assert.equal(w.answers('main'), 1);
});

test('an important line cuts neither the main part nor the part', async (t) => {
  const w = world(t);
  const [chat, other] = [chatOf(w), chatOf(w)];
  await atRest(w, chat);
  const work = held();
  w.state.brain = work.brain;
  w.says(other, 'Something long, please.');
  await work.on('main');
  w.says(chat, 'Stop the presses!', { priority: 'important' });
  await work.on('part');
  w.says(chat, 'And call me.', { priority: 'important' });
  await beats();
  assert.deepEqual(lanes(w, 'And call me.'), ['part steer']);
  await work.letGo('main');
  await work.letGo('part');
  await w.settle();
  assert.deepEqual(lanes(w, 'Stop the presses!'), ['part input']);
  assert.equal(w.answers('main'), 1, 'its turn elsewhere was not cut and not run again');
  assert.equal(w.answers('part'), 1);
});

test('the main part works in this chat for something else: the line goes to the part, not into that turn', async (t) => {
  const w = world(t);
  const chat = chatOf(w);
  await atRest(w, chat);
  const work = held();
  w.state.brain = work.brain;
  comesBack(w, chat);
  await work.on('main');
  w.says(chat, 'How is the report?');
  await beats();
  assert.deepEqual(lanes(w, 'How is the report?'), ['part input']);
  await work.letGo('main');
  await work.letGo('part');
  await w.settle();
  assert.deepEqual(lanes(w, 'How is the report?'), ['part input']);
  assert.equal(w.answers('main'), 1);
});

test('the turn that begins the stay gets no line after it, also not with a fold tried again', async (t) => {
  const w = world(t);
  const chat = chatOf(w);
  const work = held();
  w.state.brain = work.brain;
  const first = w.says(chat, 'Ten days of reports, please.');
  await work.on('main');
  w.stays(chat, { read: first.seq });
  w.says(chat, 'The first one today.');
  await work.on('part');
  await beats();
  assert.deepEqual(lanes(w, 'The first one today.'), ['part input']);
  await work.letGo('part');
  await work.letGo('main');
  await w.settle();
  assert.deepEqual(lanes(w, 'The first one today.'), ['part input']);
  assert.equal(w.answers('main'), 1);
  assert.equal(readMark(w, chat), stayOf(w.db, PART)?.seen);
});

test('after the part let go of its place the main part answers, as before', async (t) => {
  const w = world(t);
  const chat = chatOf(w);
  await atRest(w, chat);
  w.ends_();
  w.says(chat, 'Who is there?');
  await w.settle();
  assert.deepEqual(lanes(w, 'Who is there?'), ['main input']);
  assert.equal(w.turns.length, 1);
});

test('the part lets go while a line is unread: the main part answers it, once', async (t) => {
  const w = world(t);
  const chat = chatOf(w);
  await atRest(w, chat);
  const work = held();
  w.state.brain = work.brain;
  w.says(chat, 'Start with the numbers.');
  await work.on('part');
  w.steers.takes = false;
  w.says(chat, 'And add last week.');
  await beats();
  w.ends_();
  await beats();
  await work.letGo('part');
  await work.letGo('main');
  await w.settle();
  assert.deepEqual(lanes(w, 'And add last week.'), ['main input']);
});

test('a part of the main part comes back in this chat while a line is unread: its turn does not show the line', async (t) => {
  const w = world(t);
  const chat = chatOf(w);
  await atRest(w, chat);
  const work = held();
  w.state.brain = work.brain;
  comesBack(w, chat, 'The search came back: three hits.');
  w.says(chat, 'How is the report?');
  await work.on('main');
  await work.on('part');
  assert.deepEqual(lanes(w, 'three hits'), ['main input']);
  await work.letGo('main');
  await work.letGo('part');
  await w.settle();
  assert.deepEqual(lanes(w, 'How is the report?'), ['part input']);
  assert.equal(w.turns.length, 2);
  assert.equal(w.wakes.list(TOM).length, 0);
});

test('news of a small app there runs the main part; news of a call, in one wake with the line, goes to the part', async (t) => {
  const w = world(t);
  const [chat, other] = [chatOf(w), chatOf(w)];
  await atRest(w, chat);
  const work = held();
  w.state.brain = work.brain;
  w.says(other, 'Something long, please.');
  await work.on('main'); // so both wait
  w.wakes.wake({ agentId: TOM, reason: 'message', conversationId: chat, coalesceKey: 'ui-event:b1', note: 'A small app sent me its result.' });
  w.wakes.wake({ agentId: TOM, reason: 'message', conversationId: chat, coalesceKey: chatWakeKey(chat), note: 'My queued call did not ring.' });
  w.says(chat, 'How is the report?');
  await work.letGo('part');
  await work.letGo('main');
  await work.letGo('main');
  await w.settle();
  assert.deepEqual(lanes(w, 'How is the report?'), ['part input']);
  assert.deepEqual(lanes(w, 'My queued call'), ['part input']);
  assert.deepEqual(lanes(w, 'A small app sent me'), ['main input']);
});

test('words said in a call in a held chat start the part, and no turn of the main part', async (t) => {
  const w = world(t);
  const chat = chatOf(w);
  await atRest(w, chat);
  spoken(w, chat, 'What does the report say?');
  handedOver(w, chat, 'What does the report say?');
  await w.settle();
  assert.deepEqual(lanes(w, 'What does the report say?'), ['part input']);
  assert.match(w.turns[0]!.input, /my voice hands this to me/);
  assert.equal(w.answers('main'), 0);
  assert.equal(w.wakes.list(TOM).length, 0);
  assert.ok(quietAt(w.db, stayOf(w.db, PART)!), 'and with that it is over');
});

test('words said in a call go into the turn of the part, never into the one the main part has elsewhere', async (t) => {
  const w = world(t);
  const [chat, other] = [chatOf(w), chatOf(w)];
  await atRest(w, chat);
  const work = held();
  w.state.brain = work.brain;
  w.says(other, 'Something long, please.');
  await work.on('main');
  spoken(w, chat, 'What does the report say?');
  assert.equal(await w.dispatcher.relay(TOM, chat, 'What does the report say?', 'now'), false, 'the part rests: the call wakes the agent instead');
  handedOver(w, chat, 'What does the report say?');
  await w.dispatcher.urgent(TOM, chat); // as the call does beside a running turn
  await work.on('part');
  spoken(w, chat, 'And how long is it?');
  assert.equal(await w.dispatcher.relay(TOM, chat, 'And how long is it?', 'now'), true);
  await work.letGo('part');
  await work.letGo('main');
  await w.settle();
  assert.deepEqual(lanes(w, 'What does the report say?'), ['part input']);
  assert.deepEqual(lanes(w, 'And how long is it?'), ['part steer']);
  assert.equal(w.answers('main'), 1, 'only the one elsewhere');
});

test('words said in a call while the turn that began the stay still works are the part\'s', async (t) => {
  const w = world(t);
  const chat = chatOf(w);
  const work = held();
  w.state.brain = work.brain;
  const first = w.says(chat, 'Let a part of you stay here.');
  await work.on('main');
  w.stays(chat, { read: first.seq });
  w.look();
  await work.letGo('part'); // its first turn, on its brief
  await beats();
  spoken(w, chat, 'What does the report say?');
  handedOver(w, chat, 'What does the report say?');
  await work.letGo('part');
  await work.letGo('main');
  await w.settle();
  assert.deepEqual(lanes(w, 'What does the report say?'), ['part input']);
  assert.equal(w.answers('main'), 1, 'the turn that began the stay stays its only one');
});

test('what a call handed over and a turn of the main part had already begun with stays its own', async (t) => {
  const w = world(t);
  const chat = chatOf(w);
  w.stays(chat);
  w.look();
  await w.settle();
  handedOver(w, chat, 'What does the report say?');
  const [claimed] = w.wakes.claim(TOM); // before any look at it, as a turn does that was cut later
  w.turns.length = 0;
  w.wakes.release([claimed!.id]);
  await w.settle();
  assert.deepEqual(lanes(w, 'What does the report say?'), ['main input']);
  assert.equal(w.answers('part'), 0);
});

test('a line between the read mark of the agent and the end of the chat, as the stay begins, is the part\'s', async (t) => {
  const w = world(t, { live: false });
  const chat = chatOf(w);
  const first = w.says(chat, 'Ten days of reports, please.');
  w.chats.markRead(chat, TOM, first.seq);
  w.says(chat, 'The first one today.');
  w.stays(chat, { read: first.seq });
  w.start();
  w.look();
  await w.settle();
  assert.deepEqual(lanes(w, 'The first one today.'), ['part input']);
  assert.equal(w.answers('main'), 0);
  assert.equal(readMark(w, chat), stayOf(w.db, PART)?.seen);
});

test('lines the main part still owes as the stay begins stay its own, and only those', async (t) => {
  const w = world(t, { live: false });
  const chat = chatOf(w);
  const first = w.says(chat, 'Ten days of reports, please.'); // the turn that split the part was cut: not read yet
  w.stays(chat, { read: first.seq });
  w.says(chat, 'The first one today.');
  w.start();
  w.look();
  await w.settle();
  assert.deepEqual(lanes(w, 'Ten days of reports'), ['main input']);
  assert.deepEqual(lanes(w, 'The first one today.'), ['part input']);
  assert.equal(w.turns.length, 2);
  assert.equal(readMark(w, chat), stayOf(w.db, PART)?.seen);
});

test('the app dies between the line and the start of the part: it is answered once after the start', async (t) => {
  const first = world(t);
  const chat = chatOf(first);
  await atRest(first, chat);
  first.crash();
  first.dispatcher.stop?.();
  first.says(chat, 'How is the report?'); // stored with its doorbell, and the process is gone
  const w = mail(done, { last: first });
  t.after(() => w.crash());
  await w.settle();
  assert.deepEqual(lanes(w, 'How is the report?'), ['part input']);
  assert.equal(w.turns.length, 1);
  assert.equal(w.wakes.list(TOM).length, 0);
});

test('the app dies while the part works on the line: it gets the line again, and nobody else does', async (t) => {
  const first = world(t);
  const chat = chatOf(first);
  await atRest(first, chat);
  first.state.brain = async () => ({ hang: true });
  const line = first.says(chat, 'How is the report?');
  await beats();
  assert.deepEqual(lanes(first, 'How is the report?'), ['part input']);
  first.crash();
  const w = mail(done, { last: first });
  t.after(() => w.crash());
  await w.settle();
  assert.deepEqual(lanes(w, 'How is the report?'), ['part input']);
  assert.equal(w.answers('main'), 0);
  assert.equal(stayOf(w.db, PART)?.seen, line.seq);
});

test('a turn of the part that failed gets the same lines again', async (t) => {
  const w = world(t);
  const chat = chatOf(w);
  await atRest(w, chat);
  let failed = 0;
  w.state.brain = async () => { if (failed++) return { text: 'Done.' }; throw new Error('the network is gone'); };
  const line = w.says(chat, 'How is the report?');
  await w.settle();
  assert.ok(failed >= 2, `it ran ${failed} times`);
  assert.ok(w.got('How is the report?').length >= 2);
  assert.ok(w.got('How is the report?').every(({ lane }) => lane === 'part'));
  assert.equal(w.answers('main'), 0);
  assert.equal(stayOf(w.db, PART)?.seen, line.seq);
});

test('the person stops its turn: what it was given is read, and nothing starts again', async (t) => {
  const w = world(t);
  const chat = chatOf(w);
  await atRest(w, chat);
  w.state.brain = async () => ({ hang: true });
  const line = w.says(chat, 'How is the report?');
  await beats();
  assert.equal(w.answers('part'), 1);
  w.dispatcher.stopSplit(PART, 'human');
  await w.settle();
  assert.deepEqual(w.ends.map(({ status, read }) => ({ status, read })), [{ status: 'stopped', read: line.seq }]);
  assert.equal(w.turns.length, 1);
  assert.equal(stayOf(w.db, PART)?.seen, line.seq);
});

test('while the agent is paused its part does not start; afterwards it answers once', async (t) => {
  const w = world(t);
  const chat = chatOf(w);
  await atRest(w, chat);
  w.org.get(TOM)!.status = 'paused';
  w.says(chat, 'How is the report?');
  await w.settle(40);
  w.look();
  await beats();
  assert.equal(w.turns.length, 0);
  w.org.get(TOM)!.status = 'idle';
  w.bus.emit('agent.upserted', w.org.get(TOM)!);
  await w.settle();
  assert.deepEqual(lanes(w, 'How is the report?'), ['part input']);
  assert.equal(w.turns.length, 1);
});

test('the part of an archived agent does not start', async (t) => {
  const w = world(t);
  const chat = chatOf(w);
  await atRest(w, chat);
  w.org.get(TOM)!.archivedAt = w.clock.now();
  w.says(chat, 'How is the report?');
  await w.settle(40);
  w.look();
  await beats();
  assert.equal(w.turns.length, 0);
});

test('the part of an agent that lives on another PC does not start here, and its line stays for that PC', async (t) => {
  const w = world(t);
  const chat = chatOf(w);
  await atRest(w, chat);
  w.db.run(`INSERT INTO devices (id, name, kind, role, fingerprint, allow) VALUES ('dev_other', 'Other PC', 'pc', 'peer', 'fp', '{"joinedAs":"ceo"}')`);
  (w.services as unknown as { devices: unknown }).devices = { online: () => true };
  w.org.get(TOM)!.deviceId = 'dev_other';
  w.says(chat, 'How is the report?');
  await beats();
  w.look();
  await beats();
  assert.equal(w.turns.length, 0);
  assert.equal(w.wakes.list(TOM).length, 1, 'the wake goes there whole');
});

test('in a held task that is paused the part keeps silent; with the work it answers', async (t) => {
  const w = world(t);
  const task = w.tasks.create({ title: 'Ten days of reports', assigneeKind: 'agent', assigneeId: TOM, createdBy: 'human' });
  await w.settle();
  const chat = threadOf(w.services, task.id, TOM).id;
  await atRest(w, chat, { taskId: task.id });
  w.tasks.pause(task.id, 'human');
  await beats();
  w.look();
  await w.settle(40);
  assert.equal(w.turns.length, 0, 'the pause itself starts nothing');
  w.tasks.resume(task.id, 'human');
  w.says(chat, 'How is the report?');
  await w.settle();
  assert.deepEqual(lanes(w, 'How is the report?'), ['part input']);
});

test('a line in a group that names nobody and that nobody answered: the reminder goes to the part', async (t) => {
  const w = world(t, { agents: [agent(TOM, 'Tom'), agent(MARA, 'Mara')] });
  const chat = chatOf(w, [TOM, MARA]);
  await atRest(w, chat);
  const line = w.says(chat, 'Does anybody have the numbers?', { silent: true });
  await w.settle();
  w.turns.length = 0;
  w.wakes.wake({ agentId: TOM, reason: 'review', conversationId: chat, coalesceKey: nudgeKey(chat), note: nudgeNote(line.seq) });
  await w.settle();
  const tom = w.turns.filter((turn) => turn.agentId === TOM);
  assert.deepEqual(tom.map(({ reason }) => reason), ['split']);
  assert.match(tom[0]!.input, /Does anybody have the numbers\?/);
});

test('a quiet line in a held chat, picked up when nothing else is to do, reaches the part', async (t) => {
  const w = world(t);
  const [chat, other] = [chatOf(w), chatOf(w)];
  await atRest(w, chat);
  w.says(chat, 'For your notes: the budget moved.', { silent: true });
  await w.settle();
  w.says(other, 'Hello.');
  await w.settle();
  assert.deepEqual(lanes(w, 'the budget moved'), ['part input']);
});

test('without a part that stays every line is the main part\'s, as before', async (t) => {
  const w = world(t);
  const chat = chatOf(w);
  const work = held();
  w.state.brain = work.brain;
  w.says(chat, 'Start with the numbers.');
  await work.on('main');
  w.says(chat, 'And add last week.');
  await beats();
  await work.letGo('main');
  await w.settle();
  assert.deepEqual(lanes(w, 'Start with the numbers.'), ['main input']);
  assert.deepEqual(lanes(w, 'And add last week.'), ['main steer']);
  assert.equal(w.turns.length, 1);
});
