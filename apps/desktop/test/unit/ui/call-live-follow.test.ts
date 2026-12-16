// The call screen's status follows the call's one live state: a phone app follows only the chat it shows, so the screen must
// follow the chat of every running call itself – else it keeps the state it loaded when the call began (voice not there
// yet: "Connecting…") while the agent already talks. (ui/calls/call-live-store.ts watchLive, in-call-model.ts engineBadge)
// Owns: these assertions only. Never: a real socket or runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CallLiveState } from '../../../src/shared/model/call-live.ts';
import type { LiveCall } from '../../../src/shared/model/call.ts';
import * as store from '../../../src/ui/calls/call-live-store.ts';
import { engineBadge } from '../../../src/ui/calls/in-call-model.ts';
import { liveCalls } from '../../../src/ui/chat/call/call-notices.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';

const CHAT = 'ch_follow000001';
const CALL = 'call_follow_1';
const state = (extra: Partial<CallLiveState>): CallLiveState => ({ callId: CALL, conversationId: CHAT, state: 'running', startedAt: 0, scope: 'chat', agents: [], people: [], caption: [], seq: 1, ...extra } as unknown as CallLiveState);
// the list is read-only for views; the test plays the runtime's 'calls.live' answer by writing the signal itself
const setCalls = (list: LiveCall[]): void => { (liveCalls as unknown as { value: LiveCall[] }).value = list; };
const running = { callId: CALL, conversationId: CHAT, state: 'running' } as unknown as LiveCall;

test('callTopics: one chat topic per running call', () => {
  assert.deepEqual(store.callTopics([{ conversationId: 'a', state: 'running' }, { conversationId: 'a', state: 'running' }, { conversationId: 'b', state: 'ringing' }, { conversationId: 'c', state: 'running' }]), ['chat:a', 'chat:c']);
  assert.deepEqual(store.callTopics([]), []);
});

test('a running call is followed on its chat from any screen, and its voice shows as soon as the state says so', async (t) => {
  const subscribed: string[] = [];
  const released: string[] = [];
  const handlers = new Map<string, (data: unknown) => void>();
  const { call, on, subscribe, unsubscribe } = rpc;
  rpc.call = (async (method: string) => (method === 'calls.state' ? state({ seq: 1 }) : {})) as typeof rpc.call;
  rpc.on = ((event: string, handler: (data: unknown) => void) => { handlers.set(event, handler); return () => handlers.delete(event); }) as typeof rpc.on;
  rpc.subscribe = ((topics: string[]) => { subscribed.push(...topics); }) as typeof rpc.subscribe;
  rpc.unsubscribe = ((topics: string[]) => { released.push(...topics); }) as typeof rpc.unsubscribe;
  t.after(() => { Object.assign(rpc, { call, on, subscribe, unsubscribe }); setCalls([]); });
  store.watchLive();
  assert.deepEqual(subscribed, [], 'no call, nothing followed');
  setCalls([running]);
  assert.deepEqual(subscribed, [`chat:${CHAT}`], 'the call\'s chat is followed without a share and without the chat on screen');
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(engineBadge(store.liveInChat(CHAT)?.voice), 'Voice', 'the first state: the voice is not up yet');
  handlers.get('calls.state')!(state({ seq: 2, voice: { engine: 'codex-live', model: 'm', transport: 'webrtc', paid: 'plan', mode: 'live', wordsSpoken: 0 } }));
  assert.equal(engineBadge(store.liveInChat(CHAT)?.voice), 'ChatGPT Live', 'the agent\'s voice is up: the screen says so');
  setCalls([]);
  assert.deepEqual(released, [`chat:${CHAT}`], 'the call ended: its chat is let go');

  setCalls([running]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(store.liveInChat(CHAT)?.callId, CALL, 'a call returning after a gap gets its state again');
  setCalls([]);
  setCalls([running]);
  setCalls([]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(store.liveInChat(CHAT), undefined, 'a late reply cannot resurrect a call');
});
