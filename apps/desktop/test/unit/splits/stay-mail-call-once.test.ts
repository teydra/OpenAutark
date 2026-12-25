// Piece B. A call in a held chat: no line twice, none lost. The part that stays can get what is said there in two ways, into its
// running turn (calls/live/bridge.ts) and as lines of the chat in the input of its next one; the marks of its turn
// (agents/held-chat.ts) say which it has had, and after the end of its stay the main part goes on from there.
// Owns: these assertions. Who gets the words at all is stay-mail-call.test.ts; the call's world is calls/live-fixture.ts.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { takeRepairNotes } from '../../../src/runtime/agents/turn-finish.ts';
import { hadTo } from '../../../src/runtime/agents/turn-types.ts';
import { UTTERANCE_QUIET_MS } from '../../../src/runtime/calls/live/bridge.ts';
import { AttachmentTexts } from '../../../src/runtime/context/attachments.ts';
import { buildDelta } from '../../../src/runtime/context/delta.ts';
import { endStay } from '../../../src/runtime/splits/stay-end.ts';
import { beginStay, stayOf, turnRead } from '../../../src/runtime/splits/stays.ts';
import type { CallRecord } from '../../../src/shared/model/call.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import type { Run, RunStatus } from '../../../src/shared/model/runs.ts';
import { splitThread } from '../../../src/shared/model/splits.ts';
import { VOICE, fakeSession, liveSetup } from '../calls/live-fixture.ts';
import { AVA, PART, heldCall } from './stay-mail-call-rig.ts';

type Held = Awaited<ReturnType<typeof heldCall>>;

/** The person says this in the call, and the short quiet after it passes. */
async function say(s: Held, ...sentences: string[]): Promise<void> {
  for (const words of sentences) s.voice.heard(words, 'person-mic');
  s.timers.advance(UTTERANCE_QUIET_MS);
  await s.flush();
}

/** The person types this to Ava in the chat of the call. */
async function type(s: Held, words: string): Promise<void> {
  s.chats.send({ conversationId: s.call, authorId: 'human', body: `@Ava ${words}` });
  await s.flush();
  await s.flush();
}

const told = (s: Held, runId = s.part.request.runId): string[] => s.executor.steered.filter((one) => one.runId === runId).map((one) => one.text);

const row = (s: Held, words: string): number => {
  const found = s.chats.messages(s.call, { limit: 200 }).find((message) => message.body.includes(words));
  assert.ok(found, `a line with "${words}" stands in the chat`);
  return found.seq;
};

/** How far the running turn of the part has the chat: what its end hands on as read. */
const had = (s: Held, call = s.part): number => hadTo(call.request.control, s.call, s.call);

/** The journal says how this turn of the part ended, which comes before all else (agents/turn-finish.ts). */
function over(s: Held, call = s.part, status: RunStatus = 'done'): void {
  const { runId } = call.request;
  const startedAt = s.dispatcher.activity().find((item) => item.runId === runId)!.startedAt;
  s.services.bus.emit('run.upserted', { id: runId, agentId: AVA, conversationId: s.call, splitId: PART, status, startedAt } as unknown as Run);
}

/** A turn of the part ends well, and the part rests. */
async function rest(s: Held, call = s.part): Promise<void> {
  over(s, call);
  turnRead(s.services, PART, had(s, call), 'rests');
  call.finish();
  await s.flush();
}

/** The person says this in the call, and the chat cannot take the line, as on a full disk; the call goes on. */
async function unsaved(s: Held, words: string): Promise<void> {
  const { send } = s.chats;
  s.chats.send = () => { throw new Error('disk full'); };
  try { await say(s, words); } finally { s.chats.send = send; }
  assert.ok(!s.chats.messages(s.call, { limit: 200 }).some((message) => message.body.includes(words)), 'it stands in no line of the chat');
}

/** What the end of a call left as a note for the next turn of the part. */
const noted = (s: Held): string => takeRepairNotes(s.services, AVA, splitThread(PART)).join('\n');
const cursor = (s: Held): number => s.bridge.cursor('call_1', AVA);

/** The chat's lines after `sinceSeq`, as a turn of Ava reads them. */
const reads = (s: Pick<Held, 'services' | 'org' | 'call'>, sinceSeq: number): string =>
  buildDelta(s.services, new AttachmentTexts(() => s.services), { agent: s.org.require(AVA), conversationId: s.call, sinceSeq }).text;

const readMark = (s: Held): number => s.chats.members(s.call).find((member) => member.memberId === AVA)!.readSeq;

test('a call in a held chat hides no other call of the agent from its main part', async (t) => {
  const s = await heldCall(t);
  const now = s.clock.now();
  s.log.records.set('call_2', { id: 'call_2', startedAt: now, participant: 'device:pc', name: 'Laptop', pc: 'pc', ring: { by: AVA, answeredAt: now, until: now + 45_000 } } as unknown as CallRecord);
  s.log.start(s.work, 'call_2');
  s.hub.attachVoice('call_2', fakeSession(), VOICE).heard('The build is red', 'person-mic');
  assert.deepEqual(s.hub.callsOf(AVA).map((entry) => entry.state.callId), ['call_1', 'call_2'], 'the held one comes first');
  assert.match(s.bridge.section(AVA), /The build is red/);
});

test('words of the call that went into the turn of the part are read by it, and a typed line after them comes alone', async (t) => {
  const s = await heldCall(t);
  await say(s, 'Take the numbers of November.');
  assert.match(told(s)[0]!, /numbers of November/);
  assert.equal(had(s), row(s, 'numbers of November'));
  await type(s, 'and in blue');
  assert.equal(told(s).length, 2);
  assert.match(told(s)[1]!, /and in blue/);
  assert.doesNotMatch(told(s)[1]!, /November/);
  assert.equal(had(s), row(s, 'in blue'));
});

test('a call that begins during the turn of the part: its own line in the chat and the answers of the voice stop no mark', async (t) => {
  const s = await heldCall(t, { stayFirst: true });
  s.chats.send({ conversationId: s.call, body: 'Call', kind: 'status', silent: true, authorId: 'system', authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Call' }, call: { id: 'call_1' } } } as unknown as Parameters<typeof s.chats.send>[0]);
  await say(s, 'Take the numbers of November.');
  s.voice.said('I take them.', { words: 3 });
  await say(s, 'And make it blue.');
  assert.equal(had(s), row(s, 'make it blue'));
  assert.equal(told(s).filter((text) => text.includes('November')).length, 1);
});

test('a line of the chat made of two sentences of the call is read once both went in', async (t) => {
  const s = await heldCall(t);
  await say(s, 'Take the numbers', 'of "last" November.');
  assert.equal(row(s, 'Take the numbers'), row(s, 'November'), 'one line of the chat');
  assert.equal(had(s), row(s, 'November'));
});

test('words the engine of the part did not take stay unread', async (t) => {
  const s = await heldCall(t);
  const before = had(s);
  s.executor.steers = false;
  await say(s, 'Take the numbers of November.');
  assert.equal(had(s), before);
  assert.ok(before < row(s, 'November'));
});

test('words the engine of the part has not confirmed yet stay unread until it does', async (t) => {
  const s = await heldCall(t);
  const before = had(s);
  let confirm: (() => void) | undefined;
  s.part.request.control.engine = {
    id: 'claude', steerConfirms: true,
    steer: async (_run: string, _text: string, confirmed?: () => void) => { confirm = confirmed; return true; },
  } as unknown as typeof s.part.request.control.engine;
  await say(s, 'Take the numbers of November.');
  assert.equal(had(s), before);
  assert.ok(confirm, 'it is told how to say that the model has them');
  confirm();
  assert.equal(had(s), row(s, 'November'));
});

test('a sentence cut for its length stays unread, and what follows it too', async (t) => {
  const s = await heldCall(t);
  const before = had(s);
  await say(s, `Take ${'the long numbers '.repeat(50)}of November.`, 'And make it blue.');
  assert.match(told(s)[0]!, /make it blue/);
  assert.equal(had(s), before);
});

test('when older sentences were left out for their number, none counts as read', async (t) => {
  const s = await heldCall(t);
  const before = had(s);
  await say(s, 'Yes.', ...['one', 'two', 'three', 'four', 'five', 'six'].map((word) => `${word} ${'and more of it '.repeat(35)}.`), 'Yes.');
  assert.match(told(s)[0]!, /earlier line/);
  assert.equal(had(s), before);
});

test('words of the call never carry the mark past a typed line the part has not had', async (t) => {
  const s = await heldCall(t);
  const before = had(s);
  s.executor.steers = false;
  await type(s, 'first the title');
  s.executor.steers = true;
  await say(s, 'Take the numbers of November.');
  assert.match(told(s).at(-1)!, /November/);
  assert.ok(!told(s).some((text) => text.includes('first the title')), 'the typed line is still to come');
  assert.equal(had(s), before);
});

test('a turn of the part that began during the call hears only what is said after its start', async (t) => {
  const s = await heldCall(t);
  await rest(s);
  await say(s, 'Take the numbers of November.');
  assert.equal(s.executor.calls.length, 1, 'a part at rest is not woken for each sentence');
  const from = stayOf(s.db, PART)!.seen;
  s.timers.advance(1000);
  await type(s, 'and in blue');
  const next = s.executor.last();
  assert.equal(next.request.split?.splitId, PART);
  assert.notEqual(next.request.runId, s.part.request.runId);
  assert.match(reads(s, from), /numbers of November[^]*and in blue/, 'its input has both');
  s.timers.advance(1000);
  await say(s, 'Send it to Tom.');
  assert.equal(told(s, next.request.runId).length, 1);
  assert.match(told(s, next.request.runId)[0]!, /Send it to Tom/);
  assert.doesNotMatch(told(s, next.request.runId)[0]!, /November/);
});

test('what was said before the first turn of the part stands in its input and is not told to it again', async (t) => {
  const s = await heldCall(t, { said: 'Take the numbers of November.' });
  assert.match(reads(s, stayOf(s.db, PART)!.seen), /November/);
  await say(s, 'Send it to Tom.');
  assert.match(told(s).join(), /Send it to Tom/);
  assert.doesNotMatch(told(s).join(), /November/);
});

test('a part that takes its place in the middle of a turn is told what was said before that turn: its input had none of it', async (t) => {
  const s = await heldCall(t, { said: 'Take the numbers of November.' });
  endStay(s.services, PART, 'The report', { wake: false });
  s.timers.advance(1000);
  beginStay(s.services, { splitId: PART, agentId: AVA, conversationId: s.call });
  await say(s, 'Send it to Tom.');
  assert.match(told(s).join(), /November[^]*Send it to Tom/);
  assert.equal(had(s), row(s, 'Tom'));
});

test('words the main part was told in its own turn are not told again to a part that then comes to stay', async (t) => {
  const s = await heldCall(t, { main: true, said: 'Take the numbers of November.' });
  assert.match(s.executor.steered[0]!.text, /November/, 'the main part had them');
  assert.notEqual(s.executor.steered[0]!.runId, s.part.request.runId);
  await say(s, 'Send it to Tom.');
  assert.match(told(s).join(), /Send it to Tom/);
  assert.doesNotMatch(told(s).join(), /November/);
});

test('a sentence the chat could not take is told to the turn of the part that began after it', async (t) => {
  const s = await heldCall(t);
  await rest(s);
  await unsaved(s, 'Take the numbers of November.');
  s.timers.advance(3000);
  await type(s, 'and in blue');
  const next = s.executor.last();
  assert.equal(next.request.split?.splitId, PART);
  s.timers.advance(1000);
  await say(s, 'Send it to Tom.');
  assert.match(told(s, next.request.runId).join(), /November[^]*Send it to Tom/);
});

test('words added to a line of the chat the part had already read are told to its next turn', async (t) => {
  const s = await heldCall(t);
  await say(s, 'Take the numbers');
  s.executor.steers = false;
  await say(s, 'of last November.');
  s.executor.steers = true;
  assert.equal(row(s, 'last November'), row(s, 'Take the numbers'), 'one line of the chat');
  await rest(s);
  assert.equal(stayOf(s.db, PART)!.seen, row(s, 'last November'));
  s.timers.advance(3000);
  await type(s, 'and a title');
  const next = s.executor.last();
  assert.notEqual(next.request.runId, s.part.request.runId);
  s.timers.advance(1000);
  await say(s, 'Send it to Tom.');
  assert.match(told(s, next.request.runId).join(), /last November[^]*Send it to Tom/);
  assert.doesNotMatch(told(s, next.request.runId).join(), /Take the numbers/);
});

test('when the stay ends in the middle of the call, the main part gets what the part has not had and nothing it had', async (t) => {
  const s = await heldCall(t);
  await say(s, 'Take the numbers of November.');
  await type(s, 'and in blue');
  await rest(s);
  await say(s, 'Send it to Tom.');
  endStay(s.services, PART, 'The report');
  await s.flush();
  assert.equal(readMark(s), row(s, 'in blue'));
  const chat = reads(s, readMark(s));
  assert.match(chat, /Send it to Tom/);
  assert.doesNotMatch(chat, /November|in blue/);
  const section = s.bridge.section(AVA);
  assert.match(section, /Send it to Tom/);
  assert.doesNotMatch(section, /November/);
});

test('a stay that ends after words of the call the part has had wakes nobody for them', async (t) => {
  const s = await heldCall(t);
  s.voice.delegated('Take the numbers of November.', 'now');
  await say(s, 'And make it blue.');
  await rest(s);
  const runs = s.executor.calls.length;
  assert.equal(endStay(s.services, PART, 'The report')?.left, false);
  await s.flush();
  assert.equal(s.executor.calls.length, runs);
});

test('what the part read in its input while the call went on is not shown to the main part after the stay', async (t) => {
  const s = await heldCall(t);
  await rest(s);
  await say(s, 'Take the numbers of November.');
  s.timers.advance(1000);
  await type(s, 'and in blue');
  await rest(s, s.executor.last());
  endStay(s.services, PART, 'The report');
  await s.flush();
  assert.doesNotMatch(s.bridge.section(AVA), /November/);
});

test('a sentence the chat could not take is shown to the main part after the stay, and what was said after it too', async (t) => {
  const s = await heldCall(t);
  await rest(s);
  await say(s, 'Take the numbers.');
  await unsaved(s, 'All of November.');
  s.timers.advance(3000);
  await say(s, 'Send it to Tom.');
  s.timers.advance(1000);
  await type(s, 'and in blue');
  await rest(s, s.executor.last());
  endStay(s.services, PART, 'The report');
  await s.flush();
  const section = s.bridge.section(AVA);
  assert.match(section, /All of November[^]*Send it to Tom/);
  assert.doesNotMatch(section, /Take the numbers/);
});

test('what a colleague only spoke aloud in the call counts as read once the part was told it, not before', async (t) => {
  const s = await heldCall(t);
  await rest(s);
  s.hub.addLine(s.hub.entry('call_1')!, { at: s.clock.now(), who: 'agent', name: 'Ben', agentId: 'ag_ben', text: 'The build is red' });
  s.timers.advance(1000);
  await type(s, 'and in blue');
  const next = s.executor.last();
  s.timers.advance(1000);
  await say(s, 'Send it to Tom.');
  assert.match(told(s, next.request.runId).join(), /The build is red/);
  await rest(s, next);
  endStay(s.services, PART, 'The report');
  await s.flush();
  assert.doesNotMatch(s.bridge.section(AVA), /The build is red/);
});

for (const status of ['failed', 'interrupted'] as const) {
  test(`a turn of the part that ends ${status} moves nothing: what was said before it is still to come`, async (t) => {
    const s = await heldCall(t);
    await rest(s);
    await say(s, 'Take the numbers of November.');
    s.timers.advance(1000);
    await type(s, 'and in blue');
    const before = cursor(s);
    over(s, s.executor.last(), status);
    assert.equal(cursor(s), before);
    endStay(s.services, PART, 'The report');
    await s.flush();
    assert.match(s.bridge.section(AVA), /November/);
  });
}

test('the end of a turn of another part moves nothing in a chat where one stays', async (t) => {
  const s = await heldCall(t);
  await rest(s);
  await say(s, 'Take the numbers of November.');
  s.timers.advance(1000);
  const before = cursor(s);
  s.services.bus.emit('run.upserted', { id: 'run_other', agentId: AVA, conversationId: s.call, splitId: 'sp_other', status: 'done', startedAt: s.clock.now() } as unknown as Run);
  assert.equal(cursor(s), before);
});

test('words said after the turn of the part began, which it did not take, reach the main part after the stay', async (t) => {
  const s = await heldCall(t);
  await rest(s);
  await say(s, 'Take the numbers of November.');
  s.timers.advance(1000);
  await type(s, 'and in blue');
  s.executor.steers = false;
  s.timers.advance(1000);
  await say(s, 'Send it to Tom.');
  await rest(s, s.executor.last());
  endStay(s.services, PART, 'The report');
  await s.flush();
  const section = s.bridge.section(AVA);
  assert.match(section, /Send it to Tom/);
  assert.doesNotMatch(section, /November/);
});

test('without a part that stays, the end of a turn moves nothing, and one of the main part asks nothing', async (t) => {
  const s = liveSetup();
  t.after(() => s.dispatcher.stop());
  s.startCall();
  s.hub.attachVoice('call_1', fakeSession(), VOICE).heard('Take the numbers of November.', 'person-mic');
  s.timers.advance(1000);
  const before = s.bridge.cursor('call_1', AVA);
  const asked: unknown[] = [];
  const { get } = s.db;
  s.db.get = function (this: typeof s.db, ...args: Parameters<typeof get>) { asked.push(args); return get.apply(this, args); } as typeof get;
  const ended = { id: 'run_1', agentId: AVA, conversationId: s.call, status: 'done', startedAt: s.clock.now() };
  s.services.bus.emit('run.upserted', ended as unknown as Run);
  assert.deepEqual(asked.filter((args) => JSON.stringify(args).includes('stay')), [], 'no question to the store');
  s.services.bus.emit('run.upserted', { ...ended, id: 'run_2', splitId: 'sp_other' } as unknown as Run);
  assert.equal(s.bridge.cursor('call_1', AVA), before);
  assert.match(s.bridge.section(AVA), /November/);
});

test('what is said last before the hang-up stands in the chat for the part', async (t) => {
  const s = await heldCall(t);
  await say(s, 'Take the numbers of November.');
  s.timers.advance(3000);
  s.voice.heard('Send it to Tom.', 'person-mic');
  s.log.end(s.call, 'call_1');
  await s.flush();
  await rest(s);
  const chat = reads(s, stayOf(s.db, PART)!.seen);
  assert.match(chat, /Send it to Tom/);
  assert.doesNotMatch(chat, /November/);
  assert.equal(noted(s), '', 'so no note repeats it');
});

test('what stands in no line of the chat at the hang-up is a note for the part, and for the part alone', async (t) => {
  const s = await heldCall(t);
  await rest(s);
  await say(s, 'Take the numbers of November.');
  s.timers.advance(3000);
  await unsaved(s, 'Send it to Tom.');
  s.log.end(s.call, 'call_1');
  await s.flush();
  assert.match(noted(s), /^The call in this chat has ended\.[^]*Send it to Tom/);
  assert.deepEqual(takeRepairNotes(s.services, AVA, MAIN_THREAD), []);
});

test('the note holds nothing that stands in the chat', async (t) => {
  const s = await heldCall(t);
  await rest(s);
  await say(s, 'Take the numbers of November.');
  s.timers.advance(3000);
  await unsaved(s, 'Send it to Tom.');
  s.log.end(s.call, 'call_1');
  await s.flush();
  assert.doesNotMatch(noted(s), /November/);
});

test('a store that cannot be read at the hang-up costs no note: the main part gets it, as without a part that stays', async (t) => {
  const s = await heldCall(t);
  await rest(s);
  await say(s, 'Take the numbers of November.');
  const { all } = s.db;
  s.db.all = () => { throw new Error('disk gone'); };
  try { s.bridge.end(s.hub.entry('call_1')!, true); } finally { s.db.all = all; }
  assert.match(takeRepairNotes(s.services, AVA, MAIN_THREAD).join(), /November/);
});

test('words added to a line the part had read, right before the hang-up, are a note for it', async (t) => {
  const s = await heldCall(t);
  await say(s, 'Take the numbers');
  s.voice.heard('of last November.', 'person-mic');
  assert.equal(row(s, 'last November'), row(s, 'Take the numbers'), 'one line of the chat');
  s.log.end(s.call, 'call_1');
  await s.flush();
  const note = noted(s);
  assert.match(note, /last November/);
  assert.doesNotMatch(note, /Take the numbers/);
});

test('without a part that stays, words of a call in a turn move no mark, as before', async (t) => {
  const s = liveSetup();
  t.after(() => s.dispatcher.stop());
  s.startCall();
  const voice = s.hub.attachVoice('call_1', fakeSession(), VOICE);
  const main = await s.turn(s.call, '@Ava please build it');
  assert.equal(main.request.agentId, AVA);
  const before = hadTo(main.request.control, s.call, s.call);
  voice.heard('Take the numbers of November.', 'person-mic');
  s.timers.advance(UTTERANCE_QUIET_MS);
  await s.flush();
  assert.match(s.executor.steered.at(-1)!.text, /November/);
  assert.equal(hadTo(main.request.control, s.call, s.call), before);
  assert.match(reads(s, before), /November/, 'its next turn has them in the chat');
});
