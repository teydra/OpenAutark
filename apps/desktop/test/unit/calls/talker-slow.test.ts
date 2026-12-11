// 23.1.105 (0.3.52 on a local model under load, 11.12.2026): every line of the free voice was cut at 12 s before its first
// word, and the call stayed silent – no word, no note on the card. A model slow to its first word now has the call hear one
// calm line of the program and the card say why, while the ask waits on; a model with nothing by the limit has the call
// hear that the answer comes in the chat, and the line goes to the agent – as does one cut mid-sentence or failed (Vera, #624). A line replaced by a newer one says nothing of
// it, and the newer ask carries both lines (21.4.25 point 3).
// Owns: these assertions only. Never: a real model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { LATE_LINE, SLOW_LINE, lateNote, localNote, slowNote } from '../../../src/runtime/calls/no-lane.ts';
import { CallTalker } from '../../../src/runtime/calls/talker.ts';
import { agent, harness } from '../chat/harness.ts';
import { fakeVoice, type FakeSaid } from './voice-fake.ts';

const SLOW = 30;
const LIMIT = 120;

function setup(answer: (input: string, index: number) => FakeSaid, route?: { model: string; local: boolean }) {
  const h = harness();
  h.org.add(agent('ag_ben', 'Ben'));
  const chat = h.chats.create({ agentIds: ['ag_ben'], createdBy: HUMAN_ID });
  Object.assign(h.services, { secrets: { redact: (text: string) => text }, settings: { get: () => ({ profile: { name: 'Gerd', language: 'de' }, voice: {} }) } });
  const services = h.services as RuntimeServices;
  const log = new CallLog(() => services);
  const callId = log.start(chat.id, { key: 'pc', name: 'Office PC' });
  const fake = fakeVoice(answer);
  if (route) { const open = fake.opener; fake.opener = (o) => ({ ...open(o), route: () => route }); }
  const talker = new CallTalker({ services: () => services, voice: fake.opener, calls: log, slowMs: SLOW, timeoutMs: LIMIT });
  const say = (body: string): Message => {
    const message = h.chats.send({ conversationId: chat.id, body, authorId: HUMAN_ID, authorKind: 'human', silent: true, speech: { source: 'endpoint', live: true }, meta: { call: { id: callId, participant: 'device:pc', name: 'Office PC' } } });
    talker.heard(message);
    return message;
  };
  const rows = () => h.chats.messages(chat.id, { limit: 50 });
  const program = () => rows().filter((m) => m.authorKind === 'system' && m.kind === 'text').map((m) => [m.authorId, m.body, m.meta.call?.id]);
  const card = () => rows().filter((m) => m.kind === 'status' && m.meta.status?.type === 'note' && /^Free voice: its model/.test(m.meta.status.text)).map((m) => [m.authorId, m.meta.status?.text, m.meta.status?.details?.callId]);
  const voice = () => rows().filter((m) => m.meta.call?.voice === 'talker').map((m) => m.body);
  return { ...h, chat, callId, talker, fake, say, program, card, voice, rows };
}

const after = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

test('a model slow to its first word: the call hears one calm line, the card says why, and the answer still comes', async () => {
  const h = setup(() => ({ stream: 'Ein Apfelstrudel braucht Äpfel und Teig.', then: 'late', ms: SLOW + 40 }));
  h.say('Was brauche ich für einen Apfelstrudel?');
  await after(SLOW + 100);
  assert.deepEqual(h.program(), [[SYSTEM_ID, SLOW_LINE.de, h.callId]], 'one calm line, read aloud by the device');
  assert.deepEqual(h.card(), [['ag_ben', slowNote(SLOW), h.callId]], 'the card says why');
  assert.deepEqual(h.voice(), ['Ein Apfelstrudel braucht Äpfel und Teig.'], 'the ask waited on and its answer is heard');
  assert.equal(h.wakeRows().length, 0, 'the voice answered: the agent is not woken');
});

test('a model with no word by the limit: the call hears that the answer comes in the chat, and the line goes to the agent', async () => {
  const h = setup(() => ({ stream: '', then: 'hang' }));
  h.say('Wie lang ist das Buch jetzt?');
  await after(LIMIT + 80);
  assert.deepEqual(h.program().map((row) => row[1]), [SLOW_LINE.de, LATE_LINE.de], 'never silent: first the calm line, then where the answer comes');
  assert.deepEqual(h.card().map((row) => row[1]), [slowNote(SLOW), lateNote(LIMIT)]);
  assert.deepEqual(h.wakeRows().map((wake) => wake.agent_id), ['ag_ben'], 'the agent answers in the chat');
  assert.equal(h.voice().filter((body) => body).length, 0);
});

test('a model that answers in time: nothing of the program is heard or noted', async () => {
  const h = setup(() => 'Ja, gern.');
  h.say('Hörst du mich?');
  await after(LIMIT + 40);
  assert.deepEqual([h.program(), h.card(), h.voice()], [[], [], ['Ja, gern.']]);
});

test('a line replaced by a newer one before any word says nothing of it, and the newer ask carries both lines', async () => {
  const h = setup((_input, index) => (index === 0 ? { stream: '', then: 'hang' } : { stream: 'Kurz: Äpfel, Teig, Zimt.', then: 'late', ms: SLOW + 30 }));
  h.say('Was brauche ich für einen Apfelstrudel?');
  await after(SLOW / 3);
  h.say('Sag mir es bitte ganz kurz.');
  await after(SLOW + 90);
  assert.equal(h.fake.inputs.length, 2);
  assert.match(h.fake.inputs[1], /Apfelstrudel[\s\S]*ganz kurz/, 'the joined text is asked again');
  assert.deepEqual(h.program().map((row) => row[1]), [SLOW_LINE.de], 'one calm line – the replaced ask says nothing');
  assert.deepEqual(h.voice(), ['Kurz: Äpfel, Teig, Zimt.']);
  assert.equal(h.wakeRows().length, 0);
});

test('a model cut at the limit in the middle of its answer: what it said stands, and the call hears where the rest comes', async () => {
  const h = setup(() => ({ stream: 'Das Buch hat jetzt zwölf Kapitel. Das letzte', then: 'hang' }));
  h.say('Wie lang ist das Buch jetzt?');
  await after(LIMIT + 80);
  assert.deepEqual(h.voice(), ['Das Buch hat jetzt zwölf Kapitel.']);
  assert.deepEqual([h.program().map((row) => row[1]), h.card().map((row) => row[1])], [[LATE_LINE.de], [lateNote(LIMIT)]], 'it wrote: no calm line, but never silent at the cut');
  assert.deepEqual(h.wakeRows().map((wake) => wake.agent_id), ['ag_ben']);
});

test('a model that fails with an error (a local model out of memory): the call hears where the answer comes, the card says why', async () => {
  const h = setup(() => new Error('the local model ran out of memory'));
  h.say('Wie lang ist das Buch jetzt?');
  await after(40);
  assert.deepEqual([h.program().map((row) => row[1]), h.card().map((row) => row[1])], [[LATE_LINE.de], [lateNote()]]);
  assert.deepEqual(h.wakeRows().map((wake) => wake.agent_id), ['ag_ben'], 'the agent answers in the chat');
});

test('a local model slow to its first word: the card says once that it runs on this PC', async () => {
  const h = setup(() => ({ stream: 'Ja, gern.', then: 'late', ms: SLOW + 40 }), { model: 'llama3.2:3b', local: true });
  const note = () => h.rows().filter((m) => m.kind === 'status' && m.meta.status?.text === localNote('llama3.2:3b'));
  h.say('Hörst du mich?');
  await after(SLOW + 100);
  assert.equal(note().length, 1);
  assert.equal(note()[0].meta.status?.details?.callId, h.callId);
  assert.equal(localNote('llama3.2:3b'), 'Free voice: answers with a local model (llama3.2:3b) on this PC – can be slow.');
});

test('a plan or key model slow to its first word: the card does not name a local model', async () => {
  const h = setup(() => ({ stream: 'Ja, gern.', then: 'late', ms: SLOW + 40 }), { model: 'big', local: false });
  h.say('Hörst du mich?');
  await after(SLOW + 100);
  assert.equal(h.rows().filter((m) => /local model/.test(m.meta.status?.text ?? '')).length, 0);
});
