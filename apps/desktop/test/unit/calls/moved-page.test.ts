// 7.1.6: PC A, which holds a phone's call, dies, and the phone's page is on PC B by then: the phone's voice conversation (the
// real VoiceSessions) against B's real CallLog and Rings. A person who already spoke on B is a guest of that call there: when
// it ends by itself the phone leaves it, so that the next call is a new one; words that still wait are not lost. The live voice
// asks the same rows why its call left the list (ui/chat/call/lost-pc.ts whyGone).
// Owns: these assertions only. Never: two real PCs, a network, or audio.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import { callHolder, type CallRecord } from '../../../src/shared/model/call.ts';
import { DROP_GRACE_MS } from '../../../src/shared/model/call-share.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { soundOnOther } from '../../../src/runtime/calls/call-attach.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { Rings } from '../../../src/runtime/calls/ring.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { recentCalls } from '../../../src/runtime/rpc/handlers/calls-ring.ts';
import { CALL_LOST, VoiceSessions, type ConversationRpc } from '../../../src/shared/voice/conversation.ts';
import { whyGone } from '../../../src/ui/chat/call/lost-pc.ts';
import { agent, harness } from '../chat/harness.ts';

const tick = async () => { for (let i = 0; i < 8; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };
const PHONE = { key: 'dev_phone', name: 'Phone', personId: 'user:1' };
const OLD = 'call_on_a';

/** B with the call of A as it synced; the phone's page starts on A and moves here. */
async function onB(heard: string[]) {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  const repo = new DevicesRepo(h.db);
  for (const [id, self] of [['dev_b', true], ['dev_a', false]] as const) repo.upsert({ id, name: id, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self } as never);
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID, lead: 'ag_ava' });
  let aOnline = true;
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: 'Gerd', timezone: 'UTC' } }) },
    secrets: { redact: (text: string) => text },
    host: { ...h.services.host, notify: async () => true },
    devices: { online: () => aOnline },
  });
  const services = h.services as RuntimeServices;
  const noTimers = { set: () => 0, clear: () => undefined };
  const log = new CallLog(() => services, noTimers as never);
  const rings = new Rings({ services: () => services, log, timers: noTimers as never });
  log.listed = (conversationId) => rings.current(conversationId); // as runtime/calls/wiring.ts
  const record: CallRecord = { id: OLD, participant: 'device:dev_phone', name: 'Phone', pc: 'dev_a', personId: 'user:1', startedAt: h.clock.now(), lines: [] };
  h.chats.send({ conversationId: chat.id, body: 'Call from Phone', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Call from Phone' }, call: record } });

  const signal = new AbortController().signal; // the phone's connection to B
  const starts: Array<{ callId: string; joined?: true; own?: true }> = [];
  const told: Array<string | undefined> = [];
  const waits: Array<() => void> = [];
  let onA = true;
  const rpc = {
    call: async (method: string, params: Record<string, any>) => {
      if (method === 'chats.get') return { id: params.id, title: 'Main' };
      if (method === 'agents.activity') return [];
      if (method === 'voice.transcribe') return { text: heard.shift() ?? '' };
      if (method === 'calls.live') return { calls: rings.live() };
      if (method === 'calls.recent') return { calls: recentCalls(services, params.limit) };
      if (method === 'calls.end') { log.end(params.callId, PHONE.key); return { ok: true }; }
      if (method === 'calls.start') {
        if (onA) return { callId: OLD, holder: 'dev_a/device:dev_phone' };
        const callId = log.start(chat.id, PHONE as never, signal, undefined, { handoff: true });
        const row = log.record(chat.id, callId);
        const answer = { callId, holder: log.who(PHONE.key), ...(row && callHolder(row) !== log.who(PHONE.key) ? { joined: true as const, ...(soundOnOther(row, PHONE, log.who(PHONE.key)) ? { own: true as const } : {}) } : {}) }; // rpc/handlers/calls.ts answer()
        starts.push(answer);
        return answer;
      }
      if (method === 'messages.send') { // rpc/handlers/messages.ts: a spoken line brings the device into its call
        const callId = log.start(chat.id, PHONE as never, signal, params.speech?.call);
        return h.chats.send({ conversationId: chat.id, body: params.body, authorId: HUMAN_ID, authorKind: 'human', speech: params.speech, meta: { call: { id: callId, participant: 'device:dev_phone', name: 'Phone' } } });
      }
      return { ok: true };
    },
    on: h.bus.on.bind(h.bus),
    subscribe: async () => () => undefined,
  } as unknown as ConversationRpc;
  let ids = 0;
  const voice = new VoiceSessions({
    rpc, publish: (_mic, error) => told.push(error), speak: () => undefined, silence: () => undefined, newId: () => `id${++ids}`,
    after: (ms, fn) => { if (ms !== DROP_GRACE_MS) return () => undefined; waits.push(fn); return () => { const at = waits.indexOf(fn); if (at >= 0) waits.splice(at, 1); }; },
  });
  const view = await voice.start(chat.id);
  onA = false;
  await voice.resync(); // the page's reconnect, at B
  return {
    voice, starts, told, chat, h, rpc,
    listed: () => rings.live().map((one) => one.callId),
    say: async () => { await voice.utterance(view.id, `f${++ids}`); await tick(); },
    lines: () => h.chats.messages(chat.id, { limit: 50 }).filter((message) => message.authorId === HUMAN_ID && message.kind !== 'status').map((message) => message.body),
    /** B found A gone, or A is back. */
    a: async (online: boolean) => { aOnline = online; h.bus.emit('device.upserted', { id: 'dev_a' } as never); await tick(); },
    grace: async () => { for (const fn of waits.splice(0)) fn(); await tick(); },
  };
}

test('a person who spoke on B, whose call ended by itself there, calls again: a new call, which A\'s return does not touch', async () => {
  const p = await onB(['Hello, are you still there?']);
  await p.say();
  assert.deepEqual(p.lines(), ['Hello, are you still there?']);
  await p.a(false);
  assert.equal(p.voice.active, true, 'two PCs may lose each other for a moment');
  await p.grace();
  assert.deepEqual([p.voice.active, p.told.at(-1)], [false, CALL_LOST]);
  await p.voice.start(p.chat.id);
  assert.notEqual(p.starts.at(-1)?.callId, OLD);
  assert.equal(p.starts.at(-1)?.joined, undefined, 'it holds its own call: the live voice can run in it');
  await p.a(true);
  await p.grace();
  assert.equal(p.voice.active, true);
});

test('7.1.14: the call still names the phone on A, where its page was before: a start on B opens this phone\'s microphone, it is no other device', async () => {
  const p = await onB(['Hello, are you still there?', 'And now?']);
  await p.say(); // the phone is a guest of A's call here
  const again = await p.rpc.call('calls.start', { conversationId: p.chat.id });
  assert.deepEqual([again.callId, again.joined, again.own], [OLD, true, undefined]);
  await p.say();
  assert.deepEqual(p.lines(), ['Hello, are you still there?', 'And now?']);
});

test('words said over a reply wait for its end: the call does not go before they are sent', async () => {
  const p = await onB(['Hello, are you still there?', 'Please cancel the order.']);
  await p.say();
  p.h.chats.send({ conversationId: p.chat.id, body: 'Yes, I am here.', authorId: 'ag_ava', authorKind: 'agent' });
  await tick();
  await p.a(false);
  await p.say(); // the reply is still read
  await p.grace();
  assert.equal(p.voice.active, true);
  p.voice.spokenDone(p.voice.view()!.id);
  await tick();
  assert.deepEqual(p.lines(), ['Hello, are you still there?', 'Please cancel the order.']);
  await p.grace();
  assert.deepEqual([p.voice.active, p.told.at(-1)], [false, CALL_LOST]);
});

test('the live voice whose call left the list of B asks the call rows there: the call of a dead PC is left and the next one is new; one that was ended says nothing', async () => {
  const p = await onB(['Hello, are you still there?']);
  await p.say(); // the phone is a guest of A's call here
  assert.deepEqual(p.listed(), [OLD]);
  await p.a(false);
  assert.deepEqual(p.listed(), []);
  assert.equal(await whyGone(p.rpc.call as never, OLD), CALL_LOST);
  await tick();
  const { callId } = await p.rpc.call('calls.start', { conversationId: p.chat.id });
  assert.notEqual(callId, OLD);
  assert.deepEqual(p.listed(), [callId]);
  await p.rpc.call('calls.end', { callId });
  assert.deepEqual(p.listed(), []);
  assert.equal(await whyGone(p.rpc.call as never, callId), undefined);
});
