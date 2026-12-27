// A stream stays in the call and chat of its tap, including while the camera opens and a look takes its pictures.
// Owns: these assertions. Never: real media, a socket or a timer waiting for the call to end.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { batch } from '@preact/signals';
import type { CallLiveState } from '../../../src/shared/model/call-live.ts';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import { dropLive, putLive } from '../../../src/ui/calls/call-live-store.ts';
import { callShare, lookFrames, shownNow, stopShare, toggleShare } from '../../../src/ui/chat/call/call-view.ts';
import { realtimeChat } from '../../../src/ui/chat/call/realtime-call.ts';
import { lastLook, watchShare } from '../../../src/ui/chat/call/share-link.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { loadSession, session, sessionDisconnected } from '../../../src/ui/lib/session.ts';
import { conversations } from '../../../src/ui/lib/store.ts';

const CHAT = '1';
const CALL = 'call_a';
const OTHER = 'call_b';
const chat = (id = CHAT, chatRef = 'ref:a') => ({ id, chatRef }) as (typeof conversations.value)[number];
const live = (callId: string) => putLive({ callId, conversationId: CHAT, state: 'running', seq: 1 } as CallLiveState);
const connect = (person = 'per_a', device = 'device_a') => loadSession(async () => ({
  kind: 'person', secure: true, allowedMethods: [], chatRefs: true, person: { id: person }, device,
}) as unknown as SessionInfo);
const flush = () => new Promise<void>((done) => setImmediate(done));

let drawn = 0;
Object.assign(globalThis, { document: {
  createElement: (tag: string) => tag === 'video' ? { videoWidth: 640, videoHeight: 360, play: async () => undefined }
    : { getContext: () => ({ drawImage: () => drawn++ }), toDataURL: () => 'data:image/jpeg;base64,AAAA' },
} });

async function page(t: TestContext) {
  const { call, on } = rpc;
  const status = rpc.status.peek();
  const navigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')!;
  const announcements: string[] = [];
  const answers: unknown[] = [];
  let look: (ask: unknown) => void = () => undefined;
  rpc.call = (async (method: string, params: { kind?: string; callId: string }) => {
    if (method === 'calls.share' && params.kind) announcements.push(params.callId);
    if (method === 'calls.lookFrame') answers.push(params);
    return method === 'calls.share' ? { device: 'pc' } : { taken: true };
  }) as typeof rpc.call;
  rpc.on = ((event: string, fn: (ask: unknown) => void) => {
    if (event === 'calls.look') look = fn;
    return () => undefined;
  }) as typeof rpc.on;
  const track = { stopped: false, stop() { this.stopped = true; }, addEventListener() {} };
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  let opened = 0;
  const getUserMedia = async () => { opened++; return stream; };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'Chrome', mediaDevices: { getUserMedia } } });
  rpc.status.value = 'open';
  await connect();
  conversations.value = [chat()];
  live(CALL);
  realtimeChat.value = CHAT;
  drawn = 0;
  const off = watchShare();
  t.after(() => {
    stopShare(); off(); realtimeChat.value = null;
    dropLive(CALL); dropLive(OTHER);
    conversations.value = []; sessionDisconnected(); session.value = null;
    Object.assign(rpc, { call, on });
    rpc.status.value = status;
    Object.defineProperty(globalThis, 'navigator', navigator);
  });
  return {
    announcements, answers, track, opened: () => opened,
    start: () => toggleShare(CHAT, 'camera'),
    ask: async (frames = 1) => { look({ callId: CALL, requestId: 7, device: 'pc', by: 'Ava', frames }); await flush(); },
  };
}

test('call B replaces call A at the same number without ever getting A’s camera', async (t) => {
  const p = await page(t);
  await p.start();
  assert.deepEqual(p.announcements, [CALL]);
  batch(() => { dropLive(CALL); live(OTHER); });
  assert.equal(p.track.stopped, true);
  assert.equal(callShare.peek(), null);
  assert.deepEqual(p.announcements, [CALL]);
  await p.ask();
  assert.deepEqual(p.answers, []);
});

test('an ambiguous or moved chat stops a share even before the call changes', async (t) => {
  const p = await page(t);
  await p.start();
  conversations.value = [chat(), chat('2')];
  assert.equal(p.track.stopped, true);
  conversations.value = [chat('2'), chat(CHAT, 'ref:b')];
  assert.deepEqual(p.announcements, [CALL]);
  assert.equal(await shownNow(CHAT), undefined);
  assert.deepEqual(await lookFrames(CHAT, 1), []);
});

test('a late camera opening is bound to the call as of the tap, not as of the permission answer', async (t) => {
  const p = await page(t);
  const started = p.start();
  batch(() => { dropLive(CALL); live(OTHER); });
  await started;
  assert.equal(p.track.stopped, true);
  assert.deepEqual(p.announcements, []);
  conversations.value = [];
  await p.start();
  assert.equal(p.opened(), 1, 'no permission request for a number without a reference');
});

test('the same pairing can reconnect, but sends nothing before the handshake or on another pairing', async (t) => {
  const p = await page(t);
  await p.start();
  sessionDisconnected();
  await p.ask();
  assert.equal(await shownNow(CHAT), undefined);
  assert.deepEqual(await lookFrames(CHAT, 1), []);
  assert.equal(drawn, 0);
  assert.equal(p.track.stopped, false);
  await connect();
  await p.ask();
  assert.equal(p.answers.length, 1);
  assert.deepEqual(p.announcements, [CALL]);
  await connect('per_a', 'device_b');
  assert.equal(p.track.stopped, true);
  assert.equal(callShare.peek(), null);
  assert.equal(lastLook.peek(), null);
});

test('a session refresh preserves a look, but a new link does not inherit even one of its frames', async (t) => {
  const p = await page(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await p.start();
  for (const disconnected of [false, true]) {
    await p.ask(2);
    if (disconnected) sessionDisconnected();
    await connect();
    t.mock.timers.tick(1000);
    await flush();
    assert.equal(p.answers.length, 1);
    assert.equal(p.track.stopped, false);
  }
  await p.ask();
  assert.equal(p.answers.length, 2, 'a new look still works on this call');
});

test('a picture already taken cannot follow a new author into the reply', async (t) => {
  const p = await page(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await p.start();
  await p.ask(2);
  assert.equal(drawn, 1);
  await connect('per_b');
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(drawn, 1);
  assert.deepEqual(p.answers, []);
  assert.equal(p.track.stopped, true);
});
