// What this page shows in its call and who may see it (ui/chat/call/share-link.ts, call-view.ts lookFrames, Calls v3 point 4):
// the PC is told when it starts and stops; a calls.look is answered only for this device and call, with the same grab a
// spoken line takes and the marked cut-out; the share ends with this device's talking there and with the link; a phone
// browser has no screen row (the Android app's: phone-screen.test.ts).
// Owns: these assertions only. Never: a real screen, canvas, socket or runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DROP_GRACE_MS, LOOK_FRAME_CHARS } from '../../../src/shared/model/call-share.ts';
import type { CallLiveState } from '../../../src/shared/model/call-live.ts';
import { dropLive, putLive } from '../../../src/ui/calls/call-live-store.ts';
import { shareStrip } from '../../../src/ui/calls/in-call-model.ts';
import { callCut, callShare, canShare, lookFrames, stopShare, toggleShare } from '../../../src/ui/chat/call/call-view.ts';
import { realtimeChat } from '../../../src/ui/chat/call/realtime-call.ts';
import { lastLook, SHARE_GONE_MS, watchShare } from '../../../src/ui/chat/call/share-link.ts';
import { recordKey } from '../../../src/ui/chat/composer/record-take.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { negotiated, session } from '../../../src/ui/lib/session.ts';
import { voiceSessions } from '../../../src/ui/lib/shell-state.ts';
import { conversations } from '../../../src/ui/lib/store.ts';
import { toasts } from '../../../src/ui/lib/toasts.ts';

const CHAT = 'ch_share000001';
const CALL = 'call_share_1';
const chatRef = 'ref:share';

function connected(t: { after(fn: () => void): void }) {
  const before = rpc.status.peek();
  rpc.status.value = 'open';
  session.value = { kind: 'owner', chatRefs: true, allowedMethods: [] } as unknown as typeof session.value;
  negotiated.value = session.value;
  conversations.value = [{ id: CHAT, chatRef }] as typeof conversations.value;
  putLive({ callId: CALL, conversationId: CHAT, state: 'running', seq: 1 } as CallLiveState);
  t.after(() => { dropLive(CALL); conversations.value = []; negotiated.value = session.value = null; rpc.status.value = before; });
}

/** The characters of base64 the fake canvas gives at a JPEG quality. */
let jpegChars = (_quality: number): number => 8;
const drawn: number[][] = [];
Object.assign(globalThis, {
  document: {
    createElement: (tag: string) => tag === 'video'
      ? { videoWidth: 1920, videoHeight: 1080, srcObject: null, play: async () => undefined }
      : {
        width: 0, height: 0,
        getContext: () => ({ drawImage: (_source: unknown, ...rect: number[]) => { drawn.push(rect); } }),
        toDataURL: (_type: string, quality: number) => `data:image/jpeg;base64,${'A'.repeat(jpegChars(quality))}`,
      },
  },
});

const stream = () => {
  const track = { stopped: false, stop() { this.stopped = true; } };
  return { track, getTracks: () => [track], getVideoTracks: () => [track] };
};
const show = (kind: 'screen' | 'camera' = 'screen') => {
  const made = stream();
  callShare.value = { kind, conversationId: CHAT, callId: CALL, chatRef, scope: 'owner', author: recordKey(CHAT), stream: made as unknown as MediaStream };
  return made;
};
const who = () => lastLook.value?.by; // read fresh: the type checker would keep an earlier assert's null
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve)); };

function page(t: { after(fn: () => void): void }, refuse = false, taken = true) {
  const sent: Array<[string, Record<string, unknown>]> = [];
  const handlers = new Map<string, (data: unknown) => void>();
  const { call, on } = rpc;
  rpc.call = (async (method: string, params: Record<string, unknown>) => {
    sent.push([method, params]);
    if (method === 'calls.share' && params['kind'] && refuse) throw new Error('Sharing works on a device that is in a call this PC holds.');
    return method === 'calls.share' ? { device: 'pc' } : { taken };
  }) as typeof rpc.call;
  rpc.on = ((event: string, handler: (data: unknown) => void) => { handlers.set(event, handler); return () => handlers.delete(event); }) as typeof rpc.on;
  connected(t);
  realtimeChat.value = CHAT;
  let stop = watchShare();
  t.after(() => { callShare.value = null; stop(); callCut.value = null; realtimeChat.value = null; voiceSessions.value = []; Object.assign(rpc, { call, on }); jpegChars = () => 8; });
  const ask = async (extra: Record<string, unknown> = {}) => {
    handlers.get('calls.look')!({ callId: CALL, requestId: 7, device: 'pc', frames: 1, by: 'Ava', ...extra });
    await flush();
  };
  const frames = () => sent.filter(([method]) => method === 'calls.lookFrame').map(([, params]) => params);
  return { sent, ask, frames, remount: () => { stop(); stop = watchShare(); } };
}

test('the PC is told what this page shows, and that it stopped', async (t) => {
  const p = page(t);
  show('camera');
  await flush();
  assert.deepEqual(p.sent, [['calls.share', { callId: CALL, kind: 'camera' }]]);
  callShare.value = null;
  await flush();
  assert.deepEqual(p.sent.at(-1), ['calls.share', { callId: CALL, kind: null }]);
});

test('a change of voice tells the PC nothing new: the share stays on this device\'s leg there, and looks are answered', async (t) => {
  const p = page(t);
  show();
  await flush();
  realtimeChat.value = null; // between the two voices
  await flush();
  voiceSessions.value = [{ conversationId: CHAT } as unknown as (typeof voiceSessions.value)[number]];
  await flush();
  assert.deepEqual(p.sent, [['calls.share', { callId: CALL, kind: 'screen' }]]);
  await p.ask();
  assert.equal(p.frames().length, 1);
});

test('a look the PC no longer waits for is not shown as one', async (t) => {
  const p = page(t, false, false);
  show();
  await flush();
  await p.ask();
  assert.equal(p.frames().length, 1);
  assert.equal(lastLook.value, null);
});

test('a look is answered only by the named device while it shows on that call; the person sees who looked', async (t) => {
  const p = page(t);
  await p.ask();
  assert.equal(p.frames().length, 0, 'nothing shows: no picture');
  show();
  await flush();
  await p.ask({ device: 'dev_phone' });
  await p.ask({ callId: 'call_other' });
  assert.equal(p.frames().length, 0);
  assert.equal(lastLook.value, null);
  callCut.value = { x: 0.5, y: 0.5, w: 0.25, h: 0.5 };
  drawn.length = 0;
  await p.ask();
  const [answered] = p.frames();
  assert.equal(answered['requestId'], 7);
  const [one] = answered['frames'] as Array<Record<string, unknown>>;
  assert.deepEqual([one['mime'], one['dataBase64'], one['width'], one['height'], one['cut']], ['image/jpeg', 'AAAAAAAA', 480, 540, true]);
  assert.deepEqual(drawn[0], [960, 540, 480, 540, 0, 0, 480, 540], 'the grab a spoken line takes, of the marked part');
  assert.ok(callCut.value, 'a look leaves the mark where it is');
  assert.equal(who(), 'Ava');
  const told = p.sent.length;
  p.remount(); // the layout switched between PC and phone width
  await flush();
  assert.equal(who(), 'Ava');
  assert.equal(p.sent.length, told, 'the PC is not told twice');
  await p.ask({ requestId: 8 });
  assert.equal(p.frames().length, 2, 'and looks are still answered');
  callShare.value = null;
  await flush();
  assert.equal(lastLook.value, null);
});

test('pictures one a second, none once it stopped; one too big for the socket is taken rougher, or left out', async (t) => {
  page(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const second = async () => { await flush(); t.mock.timers.tick(1_000); await flush(); };
  show();
  const three = lookFrames(CHAT, 3);
  await second();
  await second();
  assert.equal((await three).length, 3);
  const cut = lookFrames(CHAT, 3);
  await flush();
  callShare.value = null;
  await second();
  assert.equal((await cut).length, 1);

  show();
  jpegChars = (quality) => quality === 0.8 ? LOOK_FRAME_CHARS + 4 : 12;
  assert.equal((await lookFrames(CHAT, 1))[0].dataBase64.length, 12);
  jpegChars = () => LOOK_FRAME_CHARS + 4;
  assert.deepEqual(await lookFrames(CHAT, 1), []);
  assert.deepEqual(await lookFrames('ch_elsewhere01', 1), [], 'only for the chat it shows on');
});

test('the share ends when this device stays out of the call, not during a change of voice', async (t) => {
  page(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const made = show();
  realtimeChat.value = null;
  t.mock.timers.tick(SHARE_GONE_MS - 1);
  realtimeChat.value = CHAT; // back within the moment
  t.mock.timers.tick(SHARE_GONE_MS);
  assert.ok(callShare.value);
  realtimeChat.value = null;
  t.mock.timers.tick(SHARE_GONE_MS);
  assert.equal(callShare.value, null);
  assert.equal(made.track.stopped, true, 'the screen is no longer captured');
});

test('a share outlives a short loss of the link to the PC, and ends when the PC lets the device go', async (t) => {
  page(t);
  t.after(() => { rpc.status.value = 'open'; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const made = show();
  rpc.status.value = 'closed';
  realtimeChat.value = null; // its voice needs the link too
  t.mock.timers.tick(DROP_GRACE_MS - 1);
  assert.ok(callShare.value);
  rpc.status.value = 'open';
  realtimeChat.value = CHAT;
  t.mock.timers.tick(DROP_GRACE_MS);
  assert.ok(callShare.value, 'back in time: it goes on');
  rpc.status.value = 'closed';
  t.mock.timers.tick(DROP_GRACE_MS);
  assert.equal(callShare.value, null);
  assert.equal(made.track.stopped, true);
});

test('a PC that refuses the share: the live voice stops showing (nobody could see it)', async (t) => {
  page(t, true);
  show();
  await flush();
  assert.equal(callShare.value, null);
});

/** The PC's live state of the call, naming who shows something (hub: CallLiveState.shares). */
let seq = 1;
const pcSays = (...devices: string[]) => putLive({ callId: CALL, conversationId: CHAT, state: 'running', startedAt: 0, scope: 'chat', agents: [], people: [], caption: [], seq: ++seq, shares: devices.map((device) => ({ device, name: device, kind: 'screen' })) } as unknown as CallLiveState);

test('a share the PC no longer holds ends here: nothing claims "sharing" that call.look cannot see, and the person is told', async (t) => {
  page(t);
  const made = show();
  await flush();
  pcSays('pc', 'dev_phone');
  assert.ok(callShare.value, 'the PC holds it: the strip says so');
  pcSays('dev_phone'); // this device's leg ended and came in again without it
  assert.equal(callShare.value, null, 'the one thing the strip, the pill and the share row read');
  assert.equal(made.track.stopped, true, 'no picture goes on with the spoken lines either');
  assert.equal(toasts.value.at(-1)?.title, 'Your screen is no longer shared');
});

test('the PC\'s state may arrive before its answer to calls.share: a later drop still ends the share', async (t) => {
  page(t);
  seq += 1;
  show();
  pcSays('pc'); // the event, ahead of the answer
  await flush();
  pcSays();
  assert.equal(callShare.value, null);
});

test('a state that never named this share ends nothing: not yet told, refused with the free voice, or an older PC', async (t) => {
  page(t);
  show();
  await flush();
  pcSays();
  pcSays('dev_phone');
  assert.ok(callShare.value);
});

test('a phone browser shows its camera, not its screen', (t) => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator')!;
  t.after(() => { Object.defineProperty(globalThis, 'navigator', before); });
  const as = (userAgent: string) => Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent, mediaDevices: { getUserMedia: () => undefined, getDisplayMedia: () => undefined } } });
  as('Mozilla/5.0 (X11; Linux x86_64) Chrome/140');
  assert.deepEqual([canShare('screen'), canShare('camera')], [true, true]);
  as('Mozilla/5.0 (Linux; Android 16; wv) Chrome/140 Mobile');
  assert.deepEqual([canShare('screen'), canShare('camera')], [false, true]);
});

test('a camera that opens after the hang-up is closed at once; another chat\'s hang-up leaves it alone', async (t) => {
  connected(t);
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator')!;
  t.after(() => { Object.defineProperty(globalThis, 'navigator', before); callShare.value = null; });
  let give: (made: unknown) => void = () => undefined;
  let deny: (why: Error) => void = () => undefined;
  const getUserMedia = () => new Promise((resolve, reject) => { give = resolve; deny = reject; });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'Chrome/140', mediaDevices: { getUserMedia } } });
  const made = () => { const one = stream(); Object.assign(one.track, { addEventListener() { /* never ends by itself */ } }); return one; };
  const tap = async (stopped?: string) => { const opened = toggleShare(CHAT, 'camera'); await flush(); if (stopped) stopShare(stopped); return opened; };

  const shown = () => callShare.value?.stream;

  const late = made();
  let opened = tap(CHAT);
  await flush();
  give(late);
  await opened;
  assert.equal(shown(), undefined);
  assert.equal(late.track.stopped, true, 'the camera is off again');

  const told = toasts.value.length;
  opened = tap(CHAT);
  await flush();
  deny(new Error('no camera'));
  await opened;
  assert.equal(toasts.value.length, told, 'nobody waits for it any more');

  const kept = made();
  opened = tap('ch_elsewhere01');
  await flush();
  give(kept);
  await opened;
  assert.equal(shown(), kept as unknown as MediaStream);
  assert.equal(kept.track.stopped, false);
});

test('the strip says what is shown and who looked when', () => {
  assert.deepEqual(shareStrip('screen', null), { what: 'Sharing your screen' });
  const words = shareStrip('camera', { by: 'Ava', at: Date.UTC(2026, 11, 8, 12, 0) });
  assert.equal(words.what, 'Sharing your camera');
  assert.match(words.looked ?? '', /^Ava looked · \d/);
});
