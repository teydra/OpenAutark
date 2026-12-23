// A live voice call knows its chat from the first second (08.12.2026: asked about the work just talked about, the voice asked
// "Which book?"). ChatGPT's Live route ignores the `instructions` of the create body and refuses to change them later; it
// reads the session's opening items and appended context. Driven as a phone does it – calls.voiceOffer through the RPC table,
// the real hub, wiring and codex-live engine – with a fake provider: its create body and control line are what is asserted.
// Owns: these assertions only. Never: a real provider, microphone or peer connection.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nullLogger } from '../fakes.ts';
import { RpcServer } from '../../../src/runtime/rpc/server.ts';
import { HandlerTable } from '../../../src/runtime/rpc/table.ts';
import { register as callsVoice } from '../../../src/runtime/rpc/handlers/calls-voice.ts';
import { CodexLive } from '../../../src/runtime/calls/voice/voice-engines.ts';
import type { EngineCandidate } from '../../../src/runtime/calls/voice/engine-choice.ts';
import type { LiveFetch } from '../../../src/runtime/calls/voice/live-webrtc.ts';
import type { VoiceCallsDeps } from '../../../src/runtime/calls/voice/voice-calls.ts';
import { stopVoice, voiceCallsOf, wireVoice } from '../../../src/runtime/calls/voice/wiring.ts';
import { PHONE, TestClient, fakeExtras } from '../rpc/s1-helpers.ts';
import { fakeConnect } from './fake-socket.ts';
import { liveSetup } from './live-fixture.ts';

const ASKED = 'How long is the book now?';
const ANSWERED = 'The rewrite is at 120 pages.';

type Sent = { type: string; content?: Array<{ text: string }> };

/** A running call with Ava in a chat about a book, its voice opened by a phone. */
async function phoneCall(t: { after(fn: () => void): void }, setup: (s: ReturnType<typeof liveSetup>) => void = () => {}) {
  const s = liveSetup();
  setup(s);
  const logged: string[] = [];
  const line = (msg: string, data?: unknown) => { logged.push(`${msg} ${JSON.stringify(data ?? {})}`); };
  Object.assign(s.services, { log: { ...s.services.log, debug: line, info: line, warn: line, error: line } });
  const chat = s.chats.create({ agentIds: ['ag_ava'], createdBy: 'human', title: 'Book' }).id;
  s.chats.send({ conversationId: chat, authorId: 'human', body: ASKED, deliver: false } as never);
  s.chats.send({ conversationId: chat, authorId: 'ag_ava', authorKind: 'agent', body: ANSWERED, deliver: false } as never);
  Object.assign(s.log, { running: () => [{ callId: 'call_1', conversationId: chat }], holder: () => 'device:phone', who: () => 'device:phone' });

  const sockets = fakeConnect();
  let created: { session: { instructions: string; initial_items?: Array<{ role: string; content: Array<{ text: string }> }> } } | undefined;
  const fetch: LiveFetch = async (_url, init) => {
    created = JSON.parse(init.body!);
    return { status: 201, headers: { get: () => 'calls/rtc_1' }, text: async () => JSON.stringify({ sdp: 'v=0' }) };
  };
  wireVoice(s.services, { log: s.log } as never, { fetch });
  t.after(() => stopVoice(s.services));
  const voices = voiceCallsOf(s.services)!;
  voices.candidates = () => [{ offer: { id: 'codex-live', label: 'ChatGPT Live', paid: 'plan', available: true }, model: 'live' } as EngineCandidate];
  Object.assign((voices as unknown as { deps: VoiceCallsDeps }).deps, {
    connect: sockets.connect,
    engine: () => new CodexLive({ provider: 'codex', home: 'h' }, { fetch, connect: sockets.connect }, () => ({ token: 't', accountId: 'a' })),
  });
  s.log.records.set('call_1', { id: 'call_1', participant: 'device:phone', name: 'Phone', startedAt: s.clock.now() } as never);
  s.log.start(chat, 'call_1');

  const table = new HandlerTable();
  callsVoice(table);
  const server = new RpcServer({ services: () => s.services, extras: () => fakeExtras(), table, log: nullLogger });
  t.after(() => server.close());
  await new TestClient(server, PHONE).call('calls.voiceOffer', { callId: 'call_1', sdp: 'v=0\r\n' });
  const socket = sockets.last();
  socket.emit('open');
  /** The text of the context appended on the control line since `from`. */
  const appended = (from = 0) => (socket.sent as Sent[]).slice(from).filter((event) => event.type === 'session.context.append').map((event) => event.content![0].text).join('');
  return { s, chat, socket, logged, appended, created: () => created! };
}

test('calls.voiceOffer from a phone: the voice session is created knowing who it is and what the chat said', async (t) => {
  const call = await phoneCall(t);
  const items = call.created().session.initial_items;
  assert.equal(items?.length, 1, 'ChatGPT Live reads the opening items, not `instructions`');
  assert.equal(items![0].role, 'developer');
  const text = items![0].content[0].text;
  assert.match(text, /^I am Ava, speaking live in a voice call in the chat "Book"/);
  assert.match(text, /My rules in this call:\n1\. /);
  assert.match(text, /### The chat's last lines \(oldest first\)\nLena: How long is the book now\?\nAva: The rewrite is at 120 pages\./);
  assert.equal(text.split(ANSWERED).length, 2, 'each line once');
  assert.equal(call.created().session.instructions.startsWith(text), true);
});

test('a change of the call\'s roles says the whole text again – chat and role with the rules, never the rules alone', async (t) => {
  const call = await phoneCall(t);
  const before = call.socket.sent.length;
  call.s.hub.setRole('call_1', 'ag_ben', 'in', 'person');
  const text = call.appended(before);
  assert.match(text, /I am Ava, speaking live[\s\S]*This call has more agents: Ben[\s\S]*My rules in this call:[\s\S]*### Ben[\s\S]*Ava: The rewrite is at 120 pages\./);
  assert.match(text, /## Who is in this call\nPeople: Lena\.\nAgents: Ava, Ben\./, 'the names the speaker labels use, Ben now among them');
  assert.ok(!(call.socket.sent as Sent[]).some((event) => event.type === 'session.update'), 'ChatGPT Live refuses an update');
});

test('what the voice was saying when they hung up is a line of the call', async (t) => {
  const call = await phoneCall(t);
  call.socket.message({ type: 'input_transcript.added', delta: 'And the book now?' });
  call.socket.message({ type: 'turn.created', turn: { role: 'assistant' } });
  call.socket.message({ type: 'output_transcript.added', delta: 'It is at 120' });
  call.s.log.end(call.chat, 'call_1');
  call.s.timers.advance(10_000);
  await call.s.flush();
  const spoken = call.s.chats.messages(call.chat, { limit: 20 }).filter((message) => message.authorKind === 'agent' && message.meta.via === 'voice').map((message) => message.body);
  assert.deepEqual(spoken, ['It is at 120']);
});

test('the log says which sections went to the voice and how long they are – never a word of them', async (t) => {
  const call = await phoneCall(t);
  call.s.hub.setRole('call_1', 'ag_ben', 'in', 'person');
  const opened = call.logged.find((one) => one.startsWith('call voice engine opened '));
  assert.match(opened ?? '', /"chars":\d+,"sections":"self \d+, rules \d+, people \d+, about \d+, agents \d+, chat \d+"/); // about: the product's words (7-1.5); people: who is in the call (20.12.2026)
  assert.equal(call.logged.filter((one) => /^call voice (send .*"what":"instructions"|instructions )/.test(one)).length, 1, 'one line per role change');
  assert.ok(call.logged.some((one) => /^call voice send .*"what":"instructions","chars":\d+/.test(one)));
  assert.ok(!call.logged.some((one) => one.startsWith('call voice opened without call text ')));
  const all = call.logged.join('\n');
  for (const words of ['How long', '120 pages', 'speaking live', 'My rules']) assert.ok(!all.includes(words), `the log holds "${words}"`);
});

test('a person\'s call with no call text from the hub still opens, and the log says so with the call and engine only', async (t) => {
  const call = await phoneCall(t, (s) => { s.hub.brief = () => undefined; });
  assert.equal(call.created().session.initial_items?.length, 1, 'the older text stands in');
  const said = call.logged.filter((one) => one.startsWith('call voice opened without call text '));
  assert.deepEqual(said, ['call voice opened without call text {"callId":"call_1","engine":"codex-live"}']);
});
