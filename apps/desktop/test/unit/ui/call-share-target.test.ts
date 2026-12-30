// A stream stays in the call and chat of its tap, including while the camera opens and a look takes its pictures.
// Owns: these assertions. Never: real media, a socket or a timer waiting for the call to end.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { batch, effect } from '@preact/signals';
import type { CallLiveState } from '../../../src/shared/model/call-live.ts';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import { dropLive, putLive } from '../../../src/ui/calls/call-live-store.ts';
import type { LiveCall } from '../../../src/shared/model/call.ts';
import { liveCalls } from '../../../src/ui/chat/call/call-notices.ts';
import { PeopleAudio } from '../../../src/ui/chat/call/people-audio.ts';
import { videoFor, watchPeopleAudio } from '../../../src/ui/chat/call/people-call.ts';
import { callShare, callShares, lookFrames, shareReady, shownNow, shownWith, stopShare, toggleShare } from '../../../src/ui/chat/call/call-view.ts';
import { realtimeChat } from '../../../src/ui/chat/call/realtime-call.ts';
import { lastLook, requested, watchShare } from '../../../src/ui/chat/call/share-link.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { loadSession, session, sessionDisconnected } from '../../../src/ui/lib/session.ts';
import { conversations } from '../../../src/ui/lib/store.ts';

const CHAT = '1';
const CALL = 'call_a';
const OTHER = 'call_b';
const chat = (id = CHAT, chatRef = 'ref:a') => ({ id, chatRef }) as (typeof conversations.value)[number];
const live = (callId: string) => putLive({ callId, conversationId: CHAT, state: 'running', seq: 1 } as CallLiveState);
const connect = (person = 'per_a', device = 'device_a') => loadSession(async () => ({
  kind: 'person', secure: true, allowedMethods: ['calls.peers'], chatRefs: true, person: { id: person }, device,
}) as unknown as SessionInfo);
const flush = () => new Promise<void>((done) => setImmediate(done));

let drawn = 0;
Object.assign(globalThis, { document: {
  createElement: (tag: string) => tag === 'video' ? { videoWidth: 640, videoHeight: 360, play: async () => undefined }
    : { getContext: () => ({ drawImage: () => drawn++ }), toDataURL: () => 'data:image/jpeg;base64,AAAA' },
} });

async function page(t: TestContext, refuseBoth = false) {
  const { call, on } = rpc;
  const status = rpc.status.peek();
  const navigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')!;
  const announcements: string[] = [];
  const answers: unknown[] = [];
  const seats: ((joined: boolean | string) => void)[] = [];
  let relay: Promise<unknown> | undefined;
  let look: (ask: unknown) => void = () => undefined;
  rpc.call = (async (method: string, params: { kind?: string; callId: string }) => {
    if (method === 'calls.pcRelay' && relay) return relay;
    if (method === 'calls.peers') return new Promise<unknown>((resolve) => seats.push((joined) => resolve({
      me: 'momo/device:pc', audio: false, peers: joined ? [{ id: typeof joined === 'string' ? joined : 'kim/device:pc', name: 'Kim' }] : [],
    })));
    if (method === 'calls.share' && params.kind) announcements.push(params.callId);
    if (method === 'calls.share' && params.kind === 'both' && refuseBoth) throw new Error('one only');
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
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'Chrome', mediaDevices: { getUserMedia, getDisplayMedia: getUserMedia } } });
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
    announcements, answers, seats, track, waitForRelay: (p: Promise<unknown>) => { relay = p; }, opened: () => opened,
    start: () => toggleShare(CHAT, 'camera'),
    ask: async (frames = 1, kind?: string) => { look({ kind, callId: CALL, requestId: 7, device: 'pc', by: 'Ava', frames }); await flush(); },
  };
}

async function localMeeting(t: TestContext, refuseBoth = false) {
  const p = await page(t, refuseBoth);
  conversations.value = [{ ...chat(), settings: { room: true }, members: [{ memberId: 'human' }] } as typeof conversations.value[number]];
  const screen = { ...p.track };
  Object.assign(navigator.mediaDevices, { getDisplayMedia: async () => ({ getTracks: () => [screen], getVideoTracks: () => [screen] }) });
  await p.start();
  await flush();
  return { ...p, screen };
}

test('if an older live voice refuses both pictures the previous camera stays on', async (t) => {
  const p = await localMeeting(t, true);
  await toggleShare(CHAT, 'screen');
  await flush();
  assert.equal(p.track.stopped, false);
  assert.equal(p.screen.stopped, true);
  assert.equal(requested()?.kind, 'camera');
});

test('one camera look spans adding a screen; losing both ends both without relisting either', async (t) => {
  const p = await localMeeting(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await p.ask(2, 'camera');
  assert.equal(drawn, 1);
  await toggleShare(CHAT, 'screen');
  await flush();
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(drawn, 2);
  assert.equal(p.answers.length, 1);
  assert.deepEqual(lastLook.peek()?.kinds, ['camera']);
  const state = { callId: CALL, conversationId: CHAT, state: 'running' };
  putLive({ ...state, seq: 2, shares: ['screen', 'camera'].map((kind) => ({ device: 'pc', name: 'PC', kind })) } as CallLiveState);
  putLive({ ...state, seq: 3 } as CallLiveState);
  assert.equal(p.track.stopped, true);
  assert.equal(p.screen.stopped, true);
  assert.deepEqual(p.announcements, [CALL, CALL]);
});

async function member(t: TestContext, kind: SessionInfo['kind'] = 'person', company = false) {
  const p = await page(t);
  if (kind !== 'person') await loadSession(async () => ({
    kind, secure: true, device: 'device_a', chatRefs: true, allowedMethods: ['calls.peers'],
  }) as SessionInfo);
  dropLive(CALL);
  const old = Object.getOwnPropertyDescriptor(globalThis, 'RTCPeerConnection');
  Object.defineProperty(globalThis, 'RTCPeerConnection', { configurable: true, value: class {} });
  const updates = t.mock.method(PeopleAudio.prototype, 'update', () => undefined); // no sockets or real media
  const calls = liveCalls as unknown as { value: LiveCall[] };
  const row: LiveCall = { callId: CALL, conversationId: CHAT, state: 'running', rowId: 'm', others: true };
  const meeting = { ...chat(), settings: company ? { room: true } : { meeting: 'restricted' as const }, members: [{ memberId: 'human' }] } as typeof conversations.value[number];
  conversations.value = [meeting];
  calls.value = [row];
  const off = watchPeopleAudio(liveCalls, () => true);
  t.after(() => {
    off(); calls.value = [];
    if (old) Object.defineProperty(globalThis, 'RTCPeerConnection', old);
    else Reflect.deleteProperty(globalThis, 'RTCPeerConnection');
  });
  const reply = async (joined: boolean | string) => { p.seats.shift()!(joined); await flush(); };
  return { ...p, reply, calls, row, meeting, updates };
}

test('Share becomes available only on confirmation of this seat, without queuing a tap', async (t) => {
  const p = await member(t);
  const ready: boolean[] = [];
  t.after(effect(() => { ready.push(shareReady(CHAT)); }));
  assert.equal(ready.at(-1), false);
  await p.reply(true);
  assert.equal(ready.at(-1), true);
  assert.equal(p.opened(), 0);
  await toggleShare(CHAT, 'screen');
  assert.equal(p.opened(), 1);
  p.calls.value = [{ ...p.row, device: 'another device' }];
  await p.reply(false);
  assert.equal(ready.at(-1), false);
  assert.equal(p.track.stopped, true);
});

test('a linked meeting member sends camera to people without announcing or attaching it for agents', async (t) => {
  const p = await member(t);
  await p.start();
  assert.equal(p.opened(), 0, 'seeing the meeting is not a seat');
  await p.reply(true);
  await p.start();
  assert.equal(p.opened(), 1);
  assert.deepEqual(videoFor(CHAT, CALL), { kind: 'camera', track: p.track });
  assert.equal(videoFor(CHAT, OTHER), null);
  await p.ask();
  assert.deepEqual(p.announcements, []);
  assert.deepEqual(p.answers, []);
  assert.equal(await shownNow(CHAT), undefined);
  assert.deepEqual(await shownWith(CHAT, 'ref:a'), []);
  assert.deepEqual(await lookFrames(CHAT, 1), []);
  assert.equal(drawn, 0);
  p.calls.value = [{ ...p.row, device: 'another device' }];
  await p.reply(true);
  assert.equal(videoFor(CHAT, CALL)?.kind, 'camera', 'refresh of the same leg');
  p.calls.value = [p.row];
  await p.reply(false);
  assert.equal(p.track.stopped, true);
  assert.equal(videoFor(CHAT, CALL), null);
  await p.start();
  assert.equal(p.opened(), 1, 'a refusal is not a new seat');
});

test('a linked meeting member sends a screen to people the same way, until the seat is gone', async (t) => {
  const p = await member(t);
  await p.reply(true);
  await toggleShare(CHAT, 'screen');
  assert.deepEqual(videoFor(CHAT, CALL), { kind: 'screen', track: p.track });
  assert.deepEqual(p.announcements, []);
  p.calls.value = [{ ...p.row, device: 'another device' }];
  await p.reply(false);
  assert.equal(p.track.stopped, true);
  assert.equal(videoFor(CHAT, CALL), null);
});

test('a linked member stops either source independently, even when an old picker ends late', async (t) => {
  const p = await member(t);
  await p.reply(true);
  const screens: { stopped: boolean; ended(): void }[] = [];
  Object.assign(navigator.mediaDevices, { getDisplayMedia: async () => {
    const track = { stopped: false, stop() { this.stopped = true; }, ended() {},
      addEventListener(event: string, fn: () => void) { if (event === 'ended') this.ended = fn; } };
    screens.push(track);
    return { getTracks: () => [track], getVideoTracks: () => [track] };
  } });
  const kinds = () => callShares.peek().map(({ kind }) => kind);
  await p.start();
  await toggleShare(CHAT, 'screen');
  assert.deepEqual(kinds(), ['screen', 'camera']);
  assert.deepEqual(videoFor(CHAT, CALL), { kind: 'screen', track: screens[0] });
  assert.equal(requested(), undefined, 'an older look cannot silently switch to the new source');
  assert.deepEqual(videoFor(CHAT, CALL, requested('camera')), { kind: 'camera', track: p.track });
  stopShare(CHAT, 'screen');
  assert.equal(screens[0].stopped, true);
  assert.equal(p.track.stopped, false);
  assert.equal(requested()?.kind, 'camera');
  await toggleShare(CHAT, 'screen');
  screens[0].ended();
  assert.deepEqual(kinds(), ['screen', 'camera']);
  await p.start(); // the camera button again
  assert.deepEqual(kinds(), ['screen']);
  assert.equal(p.track.stopped, true);
  assert.equal(screens[1].stopped, false);
  screens[1].ended();
  assert.deepEqual(kinds(), []);
  assert.deepEqual(p.announcements, []);
});

test('two simultaneous permissions: losing the linked seat closes both sources', async (t) => {
  const p = await member(t);
  await p.reply(true);
  const screen = { ...p.track };
  Object.assign(navigator.mediaDevices, { getDisplayMedia: async () => ({ getTracks: () => [screen], getVideoTracks: () => [screen] }) });
  await Promise.all([p.start(), toggleShare(CHAT, 'screen')]);
  assert.equal(callShares.peek().length, 2);
  p.calls.value = [{ ...p.row, device: 'another device' }];
  await p.reply(false);
  assert.equal(p.track.stopped, true);
  assert.equal(screen.stopped, true);
  assert.equal(callShares.peek().length, 0);
});

test('a linked seat permits neither a screen nor a camera on conflicting holder state', async (t) => {
  const p = await member(t);
  await p.reply(true);
  live(OTHER);
  await toggleShare(CHAT, 'screen');
  await p.start();
  assert.equal(p.opened(), 0);
  assert.deepEqual(p.announcements, []);
});

test('a linked camera permission expires with the connection that confirmed membership', async (t) => {
  const p = await member(t);
  await p.reply(true);
  const started = p.start();
  sessionDisconnected();
  await connect();
  await started;
  assert.equal(p.track.stopped, true);
  assert.equal(videoFor(CHAT, CALL), null);
  await p.start();
  assert.equal(p.opened(), 1);
});

test('a stale peer list and the old camera permission cannot cross losing and regaining an invitation', async (t) => {
  const p = await member(t);
  await p.reply(true);
  const started = p.start();
  p.calls.value = [{ ...p.row, device: 'new list' }];
  conversations.value = [{ ...p.meeting, members: [] }];
  conversations.value = [p.meeting];
  await p.reply(true); // old list
  await started;
  assert.equal(p.track.stopped, true);
  await p.start();
  assert.equal(p.opened(), 1);
  assert.equal(callShare.peek(), null);
  await p.reply(true); // fresh list
  await p.start();
  assert.equal(p.opened(), 2);
});

for (const kind of ['owner', 'device'] as const) {
  test(`a restricted ${kind} cannot carry camera consent through removal and immediate re-invitation`, async (t) => {
    const p = await member(t, kind);
    await p.reply(true);
    const started = p.start();
    conversations.value = [{ ...p.meeting, members: [] }];
    conversations.value = [p.meeting];
    await started;
    assert.equal(p.track.stopped, true);
    assert.equal(videoFor(CHAT, CALL), null);
    await p.reply(false); // revocation
    await p.reply(true); // the new invitation
    await p.start();
    assert.equal(p.opened(), 2);
    assert.equal(videoFor(CHAT, CALL)?.kind, 'camera');
    conversations.value = [{ ...p.meeting, settings: { ...p.meeting.settings, ownOf: 'per_b' } }];
    assert.equal(videoFor(CHAT, CALL), null, 'the human row changed owners');
  });
}

test('a company meeting drops the old camera recipient before waiting for a relay', async (t) => {
  const p = await member(t, 'owner', true);
  await p.reply(true);
  assert.ok(p.updates.mock.calls.some((c) => c.arguments[1]!.some((peer) => peer.id === 'kim/device:pc')));
  const relay = Promise.withResolvers<void>();
  p.waitForRelay(relay.promise.then(() => ({})));
  const before = p.updates.mock.callCount();
  try {
    p.calls.value = [{ ...p.row, device: 'old list' }];
    await p.reply(true); // Kim's old list waits on the same relay
    p.calls.value = [{ ...p.row, device: 'new list' }];
    await p.reply('alex/device:pc');
    await p.start();
    assert.equal(videoFor(CHAT, CALL)?.kind, 'camera');
    assert.ok(p.updates.mock.callCount() > before, 'drop Kim now, before Alex connects');
    assert.deepEqual(p.updates.mock.calls[before]!.arguments[1], []);
  } finally {
    relay.resolve();
    await flush();
  }
  const peers = p.updates.mock.calls.slice(before).flatMap((c) => c.arguments[1]!.map((peer) => peer.id));
  assert.deepEqual(peers, ['alex/device:pc'], 'the late relay cannot bring Kim back');
});

test('two running calls at a linked address cannot inherit a camera, nor can a replacement', async (t) => {
  const p = await member(t);
  await p.reply(true);
  await p.start();
  const next = { ...p.row, callId: OTHER };
  p.calls.value = [p.row, next];
  assert.equal(p.track.stopped, true);
  await p.start();
  p.calls.value = [next];
  await p.start();
  assert.equal(p.opened(), 1);
  assert.equal(videoFor(CHAT, OTHER), null);
});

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
