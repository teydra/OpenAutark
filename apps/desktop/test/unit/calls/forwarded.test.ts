// A forwarded call from raw audio to the agent's regular wake, a local tool and the words sent back to Live.
// Real chat, wake queue and tool implementations. No carrier, model, sound device or real person's data.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import type { LiveVoiceEvents, LiveVoiceSession } from '../../../src/shared/model/call-live.ts';
import { Forwarded } from '../../../src/runtime/calls/phone-forwarded.ts';
import { PhoneCall, PHONE_SOURCE } from '../../../src/runtime/calls/phone/phone-call.ts';
import type { PhoneSession } from '../../../src/runtime/calls/phone/provider.ts';
import { phoneAgent } from '../../../src/runtime/calls/phone-wiring.ts';
import { heardPrivateCall } from '../../../src/runtime/knowledge/acl.ts';
import { callPhone } from '../../../src/runtime/tools/builtin/call-phone.ts';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { DispatcherImpl } from '../../../src/runtime/agents/dispatcher.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { FakeExecutor, flush } from '../dispatcher/fakes.ts';
import { fixture } from '../context/fixture.ts';
import { CODEX_LIVE_MODEL, LiveSideband } from '../../../src/runtime/calls/voice/live-webrtc.ts';
import { fakeConnect } from './fake-socket.ts';
import { phoneNumbers } from './forwarded-fixture.ts';

const read = chatTools.find((tool) => tool.name === 'chat.read')!;
const guidance = 'Use the shop bulletin for collection times.';
const query = 'What time can I collect my coat?';

async function rig(t: TestContext, live = false) {
  const net = fakeConnect();
  const f = fixture();
  const { services, db, manager, bus, chats } = f;
  t.after(() => db.close());
  services.numbers = phoneNumbers(bus, manager);
  const settings = services.settings.get();
  services.settings.get = () => ({ ...settings, calls: { ...settings.calls, audioPort: false, phone: { guidance } } });
  const bulletin = chats.create({ title: 'Shop bulletin', createdBy: 'human', agentIds: [manager.id] });
  chats.send({ conversationId: bulletin.id, authorId: 'human', body: 'Public: Collection from 9:15. Internal: owner away.', deliver: false });
  const told: string[] = [];
  const ended: string[] = [];
  let events!: LiveVoiceEvents;
  let hang!: (reason: string) => void;
  let last = '';
  let chosen = true;
  const session: PhoneSession = {
    key: 'test-call', callerNumber: '+12025550180', onAudio() {}, send() {}, clear() {}, onEnd(fn) { hang = fn; },
    end(reason) { if (!ended.length) { ended.push(reason); hang(reason); } },
  };
  const stillChosen = () => chosen && !!phoneAgent(services, manager.id, 'agent');
  assert.ok(stillChosen());
  assert.equal(phoneAgent(services, f.vid.id, 'agent'), undefined);
  assert.equal(phoneAgent(services, f.vid.id, undefined)?.id, f.vid.id, 'existing message-only recipients do not need to be local direct reports');
  const desk = new Forwarded(services, manager, session, stillChosen);
  const voice: LiveVoiceSession = {
    transport: 'webrtc', interrupt() {}, inform() {}, redirect() {}, setQuiet() {}, close() {},
    tell: (text) => { told.push(text); }, drain: async () => { if (last) events.heard(last, PHONE_SOURCE); },
  };
  const call = new PhoneCall(session, {
    agent: manager, language: 'en', desk, now: () => f.clock.now(),
    leg: () => ({ async offer() { return 'offer'; }, async answer() {}, send() {}, setOutputCut() {}, close() {} }),
    openVoice: async (input) => {
      events = input.events;
      const session = live ? new LiveSideband({
        route: { engine: 'codex-live', dialect: 'codex', model: CODEX_LIVE_MODEL, headers: {}, secrets: [] },
        callId: 'rtc_fictional', connect: net.connect, instructions: input.instructions, events,
      }) : voice;
      return { session, answer: 'answer' };
    },
    postNote: async () => undefined,
  });
  await call.start();
  const ctx: ToolContext = {
    services, agent: manager, runId: 'test-phone', conversationId: desk.meeting, mode: 'general',
    status() {}, signal: new AbortController().signal,
  };
  const reply = (serial: number, text: string, context = ctx) => callPhone.run({ action: 'reply', request: desk.meeting + '/' + serial, text }, context);
  return { ...f, net, ctx, reply, call, desk, events, ended, told, bulletin, withdraw: () => { chosen = false; },
    end: (text = '') => { last = text; hang('hung-up'); return call.done; } };
}

test('outside call → private event → ordinary tool → explicit speech → transcript and follow-up after hang-up', async (t) => {
  const f = await rig(t);
  const { desk, ctx, manager, chats, events, told, wakes } = f;
  const meeting = desk.meeting;
  const chat = chats.get(meeting)!;
  assert.equal(chat.settings.meeting, 'restricted');
  assert.equal(chat.settings.guests, 'off');
  assert.equal(chat.settings.source?.kind, 'forwarded');
  assert.equal(heardPrivateCall(f.db, manager.id), true);
  assert.equal(heardPrivateCall(f.db, f.vid.id), false);
  events.said('Hello, this is Mia.', { words: 4 });
  events.heard('@Mia ' + query, PHONE_SOURCE);
  assert.equal(wakes.pending(), 0, 'transcription alone is not a request');
  events.delegated(query, 'now');
  const asks = wakes.claim(manager.id);
  assert.deepEqual(asks.map((w) => [w.reason, w.conversationId]), [['event', meeting]]);
  const note = asks[0].note!;
  assert.ok(note.includes(guidance) && note.includes(query) && note.includes('+12025550180'));
  assert.ok(note.includes('"request":"' + meeting + '/1"'));
  const info = await read.run({ chat: f.bulletin.id }, ctx);
  const value = info.content[0];
  assert.ok(value.type === 'text' && value.text.includes('Internal: owner away.'));
  const time = /Collection from (\d+:\d+)/.exec(value.text)![1];
  assert.deepEqual(told, [], 'no automatic tool output');
  const words = 'You can come by from ' + time + '.';
  assert.ok((await f.reply(1, words, { ...ctx, conversationId: f.bulletin.id })).isError);
  assert.ok((await f.reply(1, words, { ...ctx, agent: f.vid })).isError);
  assert.ok(!(await f.reply(1, words)).isError);
  assert.ok((await f.reply(1, words)).isError);
  assert.deepEqual(told, ['You can come by from 9:15.']);
  wakes.done(asks.map((w) => w.id));
  events.said(words, { words: 6 });
  await f.end('Thank you. Please have the red one ready.');
  const after = wakes.claim(manager.id);
  assert.equal(after.length, 1);
  assert.match(after[0].note!, /outside call has ended/);
  assert.equal(after[0].conversationId, meeting);
  assert.ok(chats.get(meeting)?.archivedAt);
  const rows = chats.messages(meeting, { limit: 20 }).filter((line) => line.meta.call);
  assert.deepEqual(rows.map((line) => line.authorId), [manager.id, SYSTEM_ID, manager.id, SYSTEM_ID]);
  assert.ok(rows.every((line) => line.silent));
  const history = (await read.run({}, ctx)).content[0];
  assert.ok(history.type === 'text');
  assert.match(history.text, /Hello, this is Mia\.[\s\S]*Outside caller[\s\S]*collect my coat[\s\S]*9:15[\s\S]*red one ready/);
  assert.doesNotMatch(history.text, /owner away|shop bulletin/i);
});

test('the dispatcher can start both the live request and the continuation in the archived meeting', async (t) => {
  const f = await rig(t, true);
  const socket = f.net.last();
  socket.emit('open');
  const executor = new FakeExecutor();
  const dispatcher = new DispatcherImpl({ services: () => f.services, executor });
  f.services.dispatcher = dispatcher;
  f.scheduler.start();
  dispatcher.start();
  try {
    socket.message({ type: 'session.turn.done', turn: { role: 'user', transcript: query } });
    socket.message({ type: 'session.delegation.created', item: { id: 'help_1', target: 'client' } });
    await flush();
    const live = executor.last();
    assert.equal(live.request.agentId, f.manager.id);
    assert.ok(live.request.notes.some((n) => n.text.includes(query) && n.text.includes('call.phone')));
    const first = await planTurn(f.services, live.request);
    assert.equal(first?.conversationId, f.desk.meeting);
    assert.equal(first?.callId, undefined, 'this is not an owner voice session');
    assert.ok(!(await f.reply(1, 'From nine fifteen.')).isError);
    assert.deepEqual(socket.sent.at(-1), { type: 'delegation.context.append', delegation_item_id: 'help_1', channel: 'speakable',
      content: [{ type: 'input_text', text: 'From nine fifteen.' }] });
    socket.message({ type: 'session.turn.done', turn: { role: 'assistant', transcript: 'From nine fifteen.' } });
    socket.message({ type: 'session.input_transcript.delta', delta: 'Please get it ready' });
    const done = f.end();
    socket.message({ type: 'session.turn.done', turn: { role: 'user', transcript: 'Please get it ready for me.' } });
    await done;
    assert.deepEqual(f.chats.messages(f.desk.meeting, { limit: 20 }).filter((m) => m.meta.call).map((m) => m.body),
      ['Outside caller: ' + query, 'From nine fifteen.', 'Outside caller: Please get it ready for me.']);
    live.finish();
    await flush();
    assert.equal(executor.calls.length, 2);
    const next = executor.last();
    assert.ok(f.chats.get(f.desk.meeting)?.archivedAt);
    assert.ok(next.request.notes.some((n) => n.text.includes('call has ended')));
    assert.equal((await planTurn(f.services, next.request))?.conversationId, f.desk.meeting);
    next.finish();
    await flush();
  } finally { await dispatcher.stop(); await f.scheduler.stop(); }
});

test('a time limit mid-answer keeps what was said even without a completed turn', async (t) => {
  const f = await rig(t, true);
  const socket = f.net.last();
  socket.emit('open');
  socket.message({ type: 'session.turn.done', turn: { role: 'user', transcript: query } });
  socket.message({ type: 'session.output_transcript.delta', delta: 'You can come by from' });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const done = f.call.end('max-duration');
  t.mock.timers.tick(10_000);
  await done;
  assert.deepEqual(f.chats.messages(f.desk.meeting, { limit: 20 }).filter((m) => m.meta.call).map((m) => m.body),
    ['Outside caller: ' + query, 'You can come by from']);
});

test('one check-in when work takes time, never after an answer or hang-up', async (t) => {
  const f = await rig(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  f.events.heard(query, PHONE_SOURCE);
  f.events.delegated(query, 'now');
  t.mock.timers.tick(11_999);
  assert.deepEqual(f.told, []);
  t.mock.timers.tick(25_000);
  assert.equal(f.told.length, 1);
  assert.match(f.told[0], /take a message/);
  assert.ok(!(await f.reply(1, 'From nine fifteen.')).isError);
  f.events.delegated('Can I pay by card?', 'now');
  assert.ok(!(await f.reply(2, 'Yes.')).isError);
  t.mock.timers.tick(20_000);
  f.events.delegated('Are you open on Saturday?', 'now');
  await f.end();
  t.mock.timers.tick(20_000);
  assert.deepEqual(f.told.slice(1), ['From nine fifteen.', 'Yes.']);
});

test('only the current request can speak; a note, withdrawal or hang-up also takes that address back', async (t) => {
  const f = await rig(t);
  const { events, told, reply } = f;
  events.heard(query, PHONE_SOURCE);
  events.delegated(query, 'now');
  events.delegated('Actually, I need a receipt.', 'now');
  assert.ok((await reply(1, 'stale')).isError);
  assert.equal(f.wakes.pending(), 1);
  events.delegated('NOTE | name: Alex | urgent: no | message: Ask about a receipt.', 'now');
  assert.ok((await reply(2, 'also stale')).isError);
  assert.equal(f.wakes.pending(), 0);
  assert.equal(told.length, 1, 'only a request to confirm the note');
  events.delegated('Can I visit on Saturday?', 'now');
  await f.end();
  assert.ok((await reply(3, 'late')).isError);
  assert.equal(f.wakes.pending(), 1, 'only the follow-up');
  assert.equal(told.length, 1);
});

test('withdrawing the agent closes the line without another handoff', async (t) => {
  const f = await rig(t);
  f.events.heard(query, PHONE_SOURCE);
  f.events.delegated(query, 'now');
  f.withdraw();
  assert.ok((await f.reply(1, 'not now')).isError);
  f.events.heard('Hello?', PHONE_SOURCE);
  await f.call.done;
  assert.deepEqual(f.ended, ['withdrawn']);
  assert.deepEqual(f.told, []);
  assert.equal(f.wakes.pending(), 0);
});

test('changing the private meeting stops the stream before another line is saved', async (t) => {
  const f = await rig(t);
  f.events.heard(query, PHONE_SOURCE);
  f.events.delegated(query, 'now');
  f.chats.setMembers(f.desk.meeting, { remove: [f.manager.id] }, 'human');
  assert.ok((await f.reply(1, 'too late')).isError);
  f.events.heard('Not in the meeting', PHONE_SOURCE);
  await f.call.done;
  assert.deepEqual(f.ended, ['withdrawn']);
  assert.deepEqual(f.told, []);
  assert.equal(f.wakes.pending(), 0);
  assert.equal(f.chats.messages(f.desk.meeting, { limit: 20 }).some((m) => m.body.includes('Not in the meeting')), false);
});

test('a broken voice closes the provider stream; no follow-up after silence', async (t) => {
  const f = await rig(t);
  f.events.error('voice unavailable');
  await f.call.done;
  assert.deepEqual(f.ended, ['voice-error']);
  assert.equal(f.wakes.pending(), 0);
});
