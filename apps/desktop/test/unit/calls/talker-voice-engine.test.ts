// The free voice as an engine of the call's one voice seam (src/runtime/calls/voice/talker-voice.ts over the running
// CallTalker, talker.ts note and cut), with the real chat service and a scripted voice (voice-fake.ts): the engine id and the
// device-speech transport, the person's live lines as `heard` (whole lines, no partials) and the voice's final rows as `said`,
// inform and tell as notes in the talker's next input (a status never starts an answer, the same key replaces its older self,
// tell answers at once, an agent's line already in the chat is not told twice), interrupt cutting a running answer, the quiet
// system line when the talker does not hold the call, and close letting go.
// Owns: these assertions only. Never: a real model.
// (File named -engine because talker-voice.test.ts is the older test of the call voice's team form.)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { LiveVoiceConfig, LiveVoiceEvents } from '../../../src/shared/model/call-live.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { CallTalker } from '../../../src/runtime/calls/talker.ts';
import { createTalkerVoice } from '../../../src/runtime/calls/voice/talker-voice.ts';
import { agent, harness } from '../chat/harness.ts';
import { fakeVoice, type FakeSaid } from './voice-fake.ts';

const CONFIG: LiveVoiceConfig = { engine: 'talker', model: 'free', instructions: '', context: '', history: [], tools: false };

async function setup(answer: (input: string, index: number) => FakeSaid = () => 'Ok.', options: { started?: boolean } = {}) {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  Object.assign(h.services, { secrets: { redact: (text: string) => text.replace('s3cret', '[hidden]') }, settings: { get: () => ({ profile: { name: 'Gerd', language: 'en' }, voice: {} }) } });
  const services = h.services as RuntimeServices;
  const log = new CallLog(() => services);
  const callId = log.start(chat.id, { key: 'pc', name: 'Office PC' });
  const fake = fakeVoice(answer);
  const talker = new CallTalker({ services: () => services, voice: fake.opener, calls: log });
  if (options.started !== false) talker.started(chat.id, callId);
  const seen: Array<[string, ...unknown[]]> = [];
  const events = {
    heard: (text: string, source: string) => seen.push(['heard', text, source]), said: (text: string, heard: unknown) => seen.push(['said', text, heard]),
    heardPartial: () => seen.push(['heardPartial']), closed: (reason?: string) => seen.push(['closed', reason]), error: (message: string) => seen.push(['error', message]),
  } as unknown as LiveVoiceEvents;
  const engine = createTalkerVoice({ services: () => services, talker, conversationId: chat.id, callId });
  const { session } = await engine.open(CONFIG, events, {});
  const live = (body: string, call = callId): Message => h.chats.send({ conversationId: chat.id, body, authorId: HUMAN_ID, authorKind: 'human', silent: true, speech: { source: 'endpoint', live: true }, meta: { call: { id: call, participant: 'device:pc', name: 'Office PC' } } });
  const say = (body: string): Message => { const message = live(body); talker.heard(message); return message; };
  const of = (kind: string) => seen.filter(([name]) => name === kind).map(([, ...rest]) => rest);
  const systemRows = () => h.chats.messages(chat.id, { limit: 30 }).filter((row) => row.authorKind === 'system' && row.meta.call === undefined); // not the call's own start row
  return { ...h, chat, callId, talker, fake, session, engine, say, live, seen, of, systemRows, rows: () => h.chats.messages(chat.id, { limit: 30 }).filter((row) => row.meta.call?.voice === 'talker') };
}

const settled = async () => { for (let round = 0; round < 8; round++) await new Promise<void>((resolve) => setTimeout(resolve, 5)); };

test('the engine: id talker, device speech, no mic audio and no delegation of its own', async () => {
  const h = await setup();
  assert.equal(h.engine.id, 'talker');
  assert.equal(h.session.transport, 'device-speech');
  assert.equal(h.session.sendAudio, undefined, 'the device recognises the speech');
});

test('heard is the person\'s live line of this call, whole; said is the voice\'s final row with its words; nothing else', async () => {
  const h = await setup(() => 'Der Build läuft noch durch. Danach schicke ich die Zahlen.');
  h.live('A line of another call', 'call_other');
  h.chats.send({ conversationId: h.chat.id, body: 'typed in the chat, no call', authorId: HUMAN_ID, authorKind: 'human' });
  h.say('How far is the build?');
  await settled();
  assert.deepEqual(h.of('heard'), [['How far is the build?', 'person-mic']]);
  assert.deepEqual(h.of('heardPartial'), [], 'no partials');
  assert.deepEqual(h.of('said'), [['Der Build läuft noch durch. Danach schicke ich die Zahlen.', { words: 10, by: h.rows()[0].authorId }]], 'once, when the row is final, with the author of its row (the hub labels the line with it)');
  assert.equal(h.rows().length, 1);
});

test('inform is a note in the next input and starts no answer; the same key keeps only its newest; a secret stays out', async () => {
  const h = await setup();
  h.session.inform('Status of Ava: building the site', 'status:ag_ava');
  h.session.inform('Status of Ava: testing the site, key s3cret', 'status:ag_ava');
  h.session.inform('Status of Ben: idle', 'status:ag_ben');
  await settled();
  assert.equal(h.fake.inputs.length, 0, 'a status is never answered');
  h.say('How is it going?');
  await settled();
  const [input] = h.fake.inputs;
  assert.match(input, /For me to know, not to say unless it fits or I am asked: Status of Ava: testing the site, key \[hidden\]/);
  assert.match(input, /Status of Ben: idle/);
  assert.equal(input.includes('building the site'), false, 'the older status of that key is gone');
  assert.match(input, /Gerd said: "How is it going\?"/);
  assert.ok(input.indexOf('Status of Ben') < input.indexOf('Gerd said'), 'the notes come before the line');
  h.session.inform('Status of Ben: idle', 'status:ag_ben');
  await settled();
  assert.equal(h.fake.inputs.length, 1, 'still no answer of its own');
});

test('tell is answered at once in the voice\'s own words; an agent\'s line already in the chat is not told twice', async () => {
  const h = await setup(() => 'The build is done, Gerd.');
  h.session.tell('Build finished: 3 files changed.');
  await settled();
  assert.equal(h.fake.inputs.length, 1);
  assert.match(h.fake.inputs[0], /Something to tell the person now, in my own words, short: "Build finished: 3 files changed\."/);
  assert.equal(h.rows()[0].body, 'The build is done, Gerd.');
  assert.equal(h.of('said').length, 1);
  h.chats.send({ conversationId: h.chat.id, body: 'Done – see the file.', authorId: 'ag_ava', authorKind: 'agent', silent: true });
  await settled();
  const inputs = h.fake.inputs.length; // the talker reads that quiet line itself (ownLine)
  h.session.tell('Done – see the file.');
  await settled();
  assert.equal(h.fake.inputs.length, inputs, 'the same line is not told again');
});

test('redirect and quiet are notes too; the newest of each is the one the voice reads', async () => {
  const h = await setup();
  h.session.redirect('Stopped. Say only "Stopped."');
  h.session.redirect('I am Ava again.');
  h.session.setQuiet(true);
  h.session.setQuiet(true);
  h.say('Hello?');
  await settled();
  const [input] = h.fake.inputs;
  assert.equal(input.includes('Stopped. Say only'), false);
  assert.match(input, /New standing rules for me from now on – they replace my earlier ones: I am Ava again\./);
  assert.equal([...input.matchAll(/Speak only when addressed/g)].length, 1, 'quiet once');
});

test('interrupt cuts the running answer: what was said stays, the voice is free for the next note', async () => {
  const h = await setup((_input, index) => (index === 0 ? { stream: 'Eins zwei drei. Vier fünf', then: 'hang' } : 'Gut.'));
  h.say('Count for me.');
  await settled();
  h.session.interrupt();
  await settled();
  assert.equal(h.rows()[0].state, 'final');
  assert.equal(h.rows()[0].body, 'Eins zwei drei.');
  h.session.tell('Something new.');
  await settled();
  assert.equal(h.fake.inputs.length, 2, 'the next note is answered: the cut left no answer running');
});

test('the talker does not hold the call: inform and tell fall back to a quiet system line, the first one says so, a key replaces its older line', async () => {
  const h = await setup(() => 'Ok.', { started: false });
  h.session.inform('Status of Ava: building', 'status:ag_ava');
  h.session.inform('Status of Ava: testing', 'status:ag_ava');
  h.session.tell('Build finished.');
  const rows = h.systemRows();
  assert.deepEqual(rows.map((row) => row.body), ['The free voice is not running for this call, so these notes only stand here. Status of Ava: testing', 'Build finished.']);
  assert.ok(rows.every((row) => row.silent && row.meta.call === undefined), 'quiet, not read aloud');
  assert.equal(h.fake.inputs.length, 0);
  assert.equal(h.wakeRows().length, 0, 'nobody is woken');
});

test('close lets go: later lines are not reported, closed comes once, and the talker\'s own session goes on', async () => {
  const h = await setup();
  h.session.close();
  h.session.close();
  h.say('After the close.');
  await settled();
  assert.deepEqual(h.of('closed'), [[undefined]]);
  assert.deepEqual(h.of('heard'), []);
  assert.equal(h.fake.closed, 0, 'the talker closes its conversation with the call, not here');
  assert.equal(h.fake.inputs.length, 1, 'the call goes on being answered');
});
