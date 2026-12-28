// What this window does for an agent's eyes (ui/chat/call/seen-video.ts): it tells the PC whose videos it receives, draws the
// chosen ones into one picture only when asked, reads a stream only while an agent sees someone, and hands on who is seen.
// Owns: these assertions only. Never: a real canvas, stream or runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signal } from '@preact/signals';
import type { LiveCall } from '../../../src/shared/model/call.ts';
import type { CallLiveState } from '../../../src/shared/model/call-live.ts';
import type { CallShare } from '../../../src/shared/model/call-share.ts';
import { putLive } from '../../../src/ui/calls/call-live-store.ts';
import { shareStrip } from '../../../src/ui/calls/in-call-model.ts';
import { callShare } from '../../../src/ui/chat/call/call-view.ts';
import { PeopleSeen, seenPeers } from '../../../src/ui/chat/call/people-call.ts';
import { watchSeen } from '../../../src/ui/chat/call/seen-video.ts';
import { lastLook } from '../../../src/ui/chat/call/share-link.ts';
import { recordKey } from '../../../src/ui/chat/composer/record-take.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { negotiated, session } from '../../../src/ui/lib/session.ts';
import { conversations } from '../../../src/ui/lib/store.ts';

const CHAT = 'ch_seen0000001';
const CALL = 'call_seen_1';
const chatRef = 'ref:seen';

interface Video { videoWidth: number; videoHeight: number; readyState: number; srcObject: unknown }
type Stream = MediaStream & { size: [number, number]; dead?: true };
const made: Video[] = [];
let words: string[] = [];
let drawn: unknown[] = [];
let canvases = 0;
Object.assign(globalThis, {
  document: {
    createElement: (tag: string) => {
      if (tag === 'video') {
        const video = {
          source: null as Stream | null,
          get srcObject() { return this.source; },
          set srcObject(stream: Stream | null) { this.source = stream; },
          get videoWidth() { return this.source?.size[0] ?? 0; },
          get videoHeight() { return this.source?.size[1] ?? 0; },
          get readyState() { return this.source && !this.source.dead ? 2 : 0; },
          play: async () => undefined, addEventListener: () => undefined,
        };
        made.push(video);
        return video;
      }
      canvases++;
      return {
        width: 0, height: 0,
        getContext: () => ({ fillRect: () => undefined, drawImage: (image: unknown) => { drawn.push(image); }, fillText: (text: string) => { words.push(text); } }),
        toDataURL: () => 'data:image/jpeg;base64,AAAA',
      };
    },
  },
});

const stream = (width: number, height: number, dead?: true) => ({ size: [width, height], ...(dead ? { dead } : {}), getVideoTracks: () => [] }) as unknown as Stream;
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve)); };

let seq = 0;
const pcSays = (shares: CallShare[] = []) => putLive({ callId: CALL, conversationId: CHAT, state: 'running', startedAt: 0, scope: 'chat', agents: [], people: [], caption: [], seq: ++seq, shares } as unknown as CallLiveState);

function page(t: { after(fn: () => void): void }) {
  made.length = 0; words = []; drawn = []; canvases = 0;
  const sent: Array<[string, Record<string, unknown>]> = [];
  let onLook: (data: unknown) => void = () => undefined;
  let onOpen: () => void = () => undefined;
  const { call, on } = rpc;
  const before = rpc.onOpen;
  const status = rpc.status.peek();
  rpc.status.value = 'open';
  session.value = { kind: 'owner', chatRefs: true, allowedMethods: [], capabilities: [] } as unknown as typeof session.value;
  negotiated.value = session.value;
  t.after(() => { negotiated.value = null; rpc.status.value = status; });
  rpc.call = (async (method: string, params: Record<string, unknown>) => { sent.push([method, params]); return method === 'calls.videos' ? { device: 'pc' } : { taken: true }; }) as typeof rpc.call;
  rpc.on = ((event: string, handler: (data: unknown) => void) => { if (event === 'calls.look') onLook = handler; return () => undefined; }) as typeof rpc.on;
  rpc.onOpen = ((handler: () => void) => { onOpen = handler; return () => undefined; }) as typeof rpc.onOpen;
  conversations.value = [{ id: CHAT, chatRef, settings: { room: true }, members: [] }] as unknown as typeof conversations.value;
  const calls = signal<readonly LiveCall[]>([{ callId: CALL, conversationId: CHAT, state: 'running' }] as unknown as LiveCall[]);
  const seen = new PeopleSeen();
  const shows = (from: string, name: string, kind: 'camera' | 'screen' | null, source?: Stream, camera?: Stream) =>
    seen.media(`${CALL} ${from}`, CALL, CHAT, `leg:${name}`, kind ? { video: { kind, stream: source! }, ...(camera ? { extraCamera: { kind: 'camera' as const, stream: camera } } : {}), voiced: false } : null, { from, name });
  const stop = watchSeen(calls, () => true);
  t.after(() => { stop(); for (const from of ['mia', 'sam', 'guest:7']) shows(from, '', null); callShare.value = null; lastLook.value = null; conversations.value = []; session.value = null; Object.assign(rpc, { call, on, onOpen: before }); });
  const ask = async (tiles: Array<{ from?: string; name: string; kind?: 'screen' | 'camera' }>, extra: Record<string, unknown> = {}) => {
    onLook({ callId: CALL, requestId: 7, device: 'pc', frames: 1, by: 'Ava', tiles, ...extra });
    await flush();
    return sent.filter(([method]) => method === 'calls.lookFrame').at(-1)?.[1]['frames'] as Array<{ width: number; height: number; drawn?: number[] }> | undefined;
  };
  const told = () => sent.filter(([method]) => method === 'calls.videos').map(([, params]) => params['videos']);
  return { ask, told, shows, calls, sent, reopen: () => onOpen() };
}

test('the PC hears whose videos arrive here: at the start, on every change, again after a lost link', async (t) => {
  const p = page(t);
  assert.deepEqual(p.told(), [], 'not before the PC holds the call\'s live state');
  pcSays();
  assert.deepEqual(p.told(), [[]]);
  p.shows('mia', 'Mia', 'camera', stream(640, 360));
  p.shows('guest:7', 'Kim', 'screen', stream(1280, 720));
  const all = [{ from: 'mia', kind: 'camera', name: 'Mia' }, { from: 'guest:7', kind: 'screen', name: 'Kim' }];
  assert.deepEqual(p.told().at(-1), all);
  const count = p.told().length;
  pcSays();
  assert.equal(p.told().length, count, 'nothing new, nothing said');
  p.reopen();
  assert.deepEqual(p.told().slice(count), [all]);
  p.shows('mia', 'Mia', null);
  assert.deepEqual(p.told().at(-1), all.slice(1));
  assert.deepEqual([made.length, canvases], [0, 0], 'no stream is read and nothing drawn before an agent looks');
});

test('a look draws the chosen videos and the own share into one picture, each with its name; others are not in it', async (t) => {
  const p = page(t);
  const [mia, sam] = [stream(640, 360), stream(720, 1280)];
  p.shows('mia', 'Mia', 'camera', mia);
  p.shows('sam', 'Sam', 'screen', sam);
  p.shows('guest:7', 'Kim', 'camera', stream(640, 360));
  callShare.value = { kind: 'screen', conversationId: CHAT, callId: CALL, chatRef, author: recordKey(CHAT), scope: 'owner', stream: stream(1920, 1080) };
  pcSays(['mia', 'sam'].map((name) => ({ device: name, name, kind: 'camera', person: name, via: ['pc'], seenBy: ['Ava'] })));
  await flush();
  const frames = await p.ask([{ from: 'mia', name: 'Mia · camera' }, { name: 'Stan · office · screen' }, { from: 'sam', name: 'Sam · screen' }]);
  assert.deepEqual(frames?.map((one) => one.drawn), [[0, 1, 2]]);
  assert.deepEqual(words, ['Mia · camera', 'Stan · office · screen', 'Sam · screen']);
  assert.deepEqual(made.filter((video) => video.srcObject === mia || video.srcObject === sam).length, 2);
  assert.ok(!made.some((video) => (video.srcObject as Stream | null)?.size.join() === '640,360' && video.srcObject !== mia), 'the guest was not chosen: their stream is not even read');
  assert.equal(lastLook.value?.by, 'Ava', 'this device\'s own screen was in it');
});

test('two sources from one device: read only the chosen one and tell the peer all who see it', async (t) => {
  const p = page(t);
  const camera = stream(640, 360), screen = stream(1280, 720);
  const mia = { from: 'mia', name: 'Mia' };
  const leg = { device: 'mia', name: 'Mia', person: 'Mia', via: ['pc'] };
  pcSays([{ ...leg, kind: 'camera', seenBy: ['Ava'] }, { ...leg, kind: 'screen', seenBy: ['Ben', 'Ava'] }]);
  p.shows('mia', 'Mia', 'screen', screen, camera);
  await flush();
  assert.deepEqual(p.told().at(-1), [{ ...mia, kind: 'screen' }, { ...mia, kind: 'camera' }]);
  assert.deepEqual([...seenPeers.value], [[CALL + ' mia', ['Ava', 'Ben']]]);
  assert.deepEqual(await p.ask([mia]), [], 'there is no unambiguous default');
  assert.equal(made.length, 0);
  assert.deepEqual((await p.ask([{ ...mia, kind: 'camera' }]))?.map((one) => one.drawn), [[0]]);
  assert.deepEqual(made.map((one) => one.srcObject), [camera]);
  assert.equal((drawn[0] as Video).srcObject, camera);
  p.shows('mia', 'Mia', 'screen', screen);
  assert.deepEqual(await p.ask([{ ...mia, kind: 'camera' }]), [], 'do not switch to the screen');
  assert.equal(drawn.length, 1);
  assert.equal(made[0].srcObject, null);
  assert.deepEqual((await p.ask([{ ...mia, kind: 'screen' }]))?.map((one) => one.drawn), [[0]]);
  assert.equal((drawn[1] as Video).srcObject, screen);
});

test('a composed look cannot send an earlier picture after the chat number changes hands', async (t) => {
  const p = page(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  pcSays();
  p.shows('mia', 'Mia', 'camera', stream(640, 360));
  callShare.value = { kind: 'screen', conversationId: CHAT, callId: CALL, chatRef, author: recordKey(CHAT), scope: 'owner', stream: stream(1920, 1080) };
  await flush();
  await p.ask([{ from: 'mia', name: 'Mia' }, { name: 'Screen' }], { frames: 2 });
  assert.deepEqual(words, ['Mia', 'Screen']);
  conversations.value = [{ ...conversations.peek()[0], chatRef: 'ref:another' }];
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(p.sent.some(([method]) => method === 'calls.lookFrame'), false);
  assert.equal(lastLook.peek(), null);
});

test('only the named device answers; a video that does not come is left out, and none at all is an empty answer', async (t) => {
  const p = page(t);
  p.shows('mia', 'Mia', 'camera', stream(640, 360));
  p.shows('sam', 'Sam', 'screen', stream(1280, 720, true));
  pcSays();
  await flush();
  assert.equal(await p.ask([{ from: 'mia', name: 'Mia' }], { device: 'dev_phone' }), undefined);
  assert.equal(await p.ask([{ from: 'mia', name: 'Mia' }], { callId: 'call_other' }), undefined);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const waiting = p.ask([{ from: 'sam', name: 'Sam' }, { from: 'mia', name: 'Mia' }, { from: 'gone', name: 'Gone' }]);
  await flush();
  t.mock.timers.tick(4_000);
  await waiting;
  await flush();
  const answers = () => p.sent.filter(([method]) => method === 'calls.lookFrame').map(([, params]) => params['frames'] as Array<{ drawn?: number[] }>);
  assert.deepEqual(answers().at(-1)?.map((one) => one.drawn), [[1]]);
  await p.ask([{ from: 'gone', name: 'Gone' }]);
  assert.deepEqual(answers().at(-1), []);
  assert.equal(lastLook.value, null, 'nothing of this device was in it');
});

test('a stream stays open only while an agent sees someone; whom it sees goes to their connection', async (t) => {
  const p = page(t);
  p.shows('mia', 'Mia', 'camera', stream(640, 360));
  const share = (seenBy?: string[]): CallShare => ({ device: 'mia', name: 'Mia', kind: 'camera', person: 'Mia', via: ['pc'], ...(seenBy ? { seenBy } : {}) });
  pcSays([share(['Ava'])]);
  await flush();
  assert.deepEqual([...seenPeers.value], [[`${CALL} mia`, ['Ava']]]);
  await p.ask([{ from: 'mia', name: 'Mia' }]);
  await p.ask([{ from: 'mia', name: 'Mia' }]);
  assert.equal(made.length, 1, 'the second look reads the same element: no wait for a first picture');
  assert.ok(made[0].srcObject);
  pcSays([share()]);
  assert.equal(made[0].srcObject, null, 'deselected: the stream is let go');
  assert.deepEqual([...seenPeers.value], []);
  const before = canvases;
  await flush();
  assert.equal(canvases, before, 'and nothing is drawn');
});

test('the strip names the agents that see it now, before who looked last', () => {
  const look = { by: 'Ben', at: Date.UTC(2026, 11, 8, 12, 0) };
  assert.deepEqual(shareStrip('screen', look, ['Ava']), { what: 'Sharing your screen', looked: 'Ava sees your screen' });
  assert.equal(shareStrip('camera', null, ['Ava', 'Ben']).looked, 'Ava and Ben see your camera');
  assert.match(shareStrip('screen', look, []).looked ?? '', /^Ben looked · /);
});
