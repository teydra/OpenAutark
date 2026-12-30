// Whether the picture for the live voice has become another one (ui/chat/call/picture-change.ts), and that the window says so
// once per page (voice-sight.ts).
// Owns: these assertions only. Never: a real canvas, connection or voice.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CallLiveState } from '../../../src/shared/model/call-live.ts';
import { putLive } from '../../../src/ui/calls/call-live-store.ts';
import type { LegPeer } from '../../../src/ui/chat/call/leg-peer.ts';
import { PeopleSeen } from '../../../src/ui/chat/call/people-call.ts';
import { PictureChange } from '../../../src/ui/chat/call/picture-change.ts';
import { VoiceSight } from '../../../src/ui/chat/call/voice-sight.ts';
import type { rpc } from '../../../src/ui/lib/rpc.ts';

const SIZE = 64 * 36;
/** A page of one grey, `spots` of it in another. */
const page = (grey: number, spots = 0, other = 0) => Uint8Array.from({ length: SIZE }, (_, i) => (i < spots ? other : grey));
const run = (pages: Uint8Array[]) => { const change = new PictureChange(); return pages.map((one) => change.next(one)); };

test('another page counts once; a pointer, a clock and video noise do not', () => {
  assert.deepEqual(run([page(255), page(255), page(255, 200, 0), page(255, 200, 0), page(255, 200, 0)]), [false, false, true, false, false]);
  assert.deepEqual(run([page(255), page(255, 10, 0), page(255), page(247), page(255)]), [false, false, false, false, false]);
});

test('a film or a moving camera counts when it begins and when it rests, not with every picture', () => {
  const film = [0, 40, 80, 120, 160, 200].map((grey) => page(grey));
  assert.deepEqual(run([...film, page(200), page(200)]), [false, true, false, false, false, false, true, false]);
});

test('a picture that cannot be read is no change', () => {
  const change = new PictureChange();
  assert.deepEqual([page(0), undefined, page(255), page(0)].map((one) => change.next(one)), [false, false, false, true]);
});

test('the window tells the PC when the shared screen shows another page, with the words of the same videos', async (t) => {
  let grey = 255;
  Object.assign(globalThis, {
    RTCRtpSender: { getCapabilities: () => ({ codecs: [{ mimeType: 'video/H264' }] }) },
    document: { createElement: (tag: string) => tag === 'video'
      ? { srcObject: null, videoWidth: 640, videoHeight: 360, readyState: 2, play: async () => undefined, addEventListener: () => undefined }
      : {
        width: 0, height: 0,
        getContext: () => ({ scale: () => undefined, fillRect: () => undefined, drawImage: () => undefined, fillText: () => undefined, getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(grey) }) }),
        captureStream: () => ({ getVideoTracks: () => [{ contentHint: '', stop: () => undefined }] }),
      } },
  });
  t.mock.timers.enable({ apis: ['setInterval'] });
  const told: Array<Record<string, unknown>> = [];
  const sight = new VoiceSight('call_change', (async (_: string, params: Record<string, unknown>) => { told.push(params); return { taken: true }; }) as unknown as typeof rpc.call);
  const people = new PeopleSeen();
  people.media('call_change mia', 'call_change', 'ch_change00001', 'leg:Mia', { video: { kind: 'screen', stream: { getVideoTracks: () => [] } as unknown as MediaStream }, voiced: false }, { from: 'mia', name: 'Mia' });
  t.after(() => { sight.close(); people.media('call_change mia', 'call_change', 'ch_change00001', 'leg:Mia', null, { from: 'mia', name: 'Mia' }); });
  putLive({ callId: 'call_change', conversationId: 'ch_change00001', state: 'running', startedAt: 0, scope: 'chat', agents: [], people: [], caption: [], seq: 1, shares: [{ device: 'mia', name: 'Mia', kind: 'screen', person: 'per_mia', seenBy: ['Ava'] }], voice: { engine: 'codex-live', model: 'gpt-live-1.2' } } as unknown as CallLiveState);
  const sender = { replaceTrack: async () => undefined, getParameters: () => ({ encodings: [{}] }), setParameters: async () => undefined, getStats: async () => new Map() };
  const pc = { addTransceiver: () => ({ sender, setCodecPreferences: () => undefined }) } as unknown as LegPeer;
  const next = async () => { for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve)); t.mock.timers.tick(200); for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve)); };

  sight.use(sight.line(pc), 'v=0\r\nm=video 9 X 102\r\na=recvonly\r\n');
  await next();
  await next();
  assert.equal(told.length, 1);
  grey = 0;
  await next(); // drawn within 0.2 s, not half a second
  await next();
  assert.equal(told.length, 2);
  assert.deepEqual(told[1], { callId: 'call_change', revision: undefined, videos: 1, check: told[0]['check'], changed: true });
});
