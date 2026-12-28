// The chosen videos on the live voice's line (ui/chat/call/voice-sight.ts): nothing leaves before an agent sees someone, an
// empty choice ends it, a renewed connection goes on, and paid video needs explicit selection.
// Owns: these assertions only. Never: a real connection, canvas or voice.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { CallLiveState, VoiceEngineId } from '../../../src/shared/model/call-live.ts';
import type { CallShare } from '../../../src/shared/model/call-share.ts';
import { putLive } from '../../../src/ui/calls/call-live-store.ts';
import type { LegPeer } from '../../../src/ui/chat/call/leg-peer.ts';
import { PeopleSeen } from '../../../src/ui/chat/call/people-call.ts';
import { takesVideo, VoiceSight } from '../../../src/ui/chat/call/voice-sight.ts';
import type { rpc } from '../../../src/ui/lib/rpc.ts';

const CHAT = 'ch_sight000001';
const CALL = 'call_sight_1';
const ANSWER = 'v=0\r\nm=audio 9 X 111\r\na=sendrecv\r\nm=video 9 X 102\r\na=recvonly\r\n';

let words: string[] = [];
let tracks: Array<{ contentHint: string; live: boolean; stop(): void }> = [];
Object.assign(globalThis, {
  RTCRtpSender: { getCapabilities: () => ({ codecs: [{ mimeType: 'video/VP8' }, { mimeType: 'video/H264' }, { mimeType: 'video/rtx' }] }) },
  document: {
    createElement: (tag: string) => tag === 'video'
      ? { srcObject: null, videoWidth: 640, videoHeight: 360, readyState: 2, play: async () => undefined, addEventListener: () => undefined }
      : {
        width: 0, height: 0,
        getContext: () => ({ scale: () => undefined, fillRect: () => undefined, drawImage: () => undefined, fillText: (text: string) => { words.push(text); } }),
        captureStream: () => ({ getVideoTracks: () => { const track = { contentHint: '', live: true, stop() { this.live = false; } }; tracks.push(track); return [track]; } }),
      },
  },
});

let seq = 0;
const pcSays = (shares: Array<Partial<CallShare>>, engine: VoiceEngineId = 'codex-live', apiVideo = false, voiceFocus?: CallLiveState['voiceFocus']) =>
  putLive({ callId: CALL, conversationId: CHAT, state: 'running', startedAt: 0, scope: 'chat', agents: [], people: [], caption: [], seq: ++seq, shares, voiceFocus, voice: { engine, model: 'gpt-live-1.2', apiVideo } } as unknown as CallLiveState);
const mia = (...seenBy: string[]) => ({ device: 'mia', name: 'Mia', kind: 'screen' as const, person: 'per_mia', ...(seenBy.length ? { seenBy } : {}) });
const flush = async () => { for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve)); };

function line() {
  const sent: unknown[] = [];
  let codecs: string[] = [];
  const sender = {
    replaceTrack: async (track: unknown) => { sent.push(track); },
    getParameters: () => ({ encodings: [{}] }), setParameters: async () => undefined,
    getStats: async () => new Map([['c', { id: 'c', type: 'codec', mimeType: 'video/H264' }], ['o', { id: 'o', type: 'outbound-rtp', codecId: 'c', framesSent: 9, keyFramesEncoded: 2, bytesSent: 20480 }]]),
  };
  const pc = { addTransceiver: () => ({ sender, setCodecPreferences: (list: Array<{ mimeType: string }>) => { codecs = list.map((one) => one.mimeType); } }) } as unknown as LegPeer;
  return { pc, sent, codecs: () => codecs };
}

function start(t: TestContext) {
  t.mock.timers.enable({ apis: ['setInterval'] });
  words = [];
  tracks = [];
  const told: Array<Record<string, unknown>> = [];
  const sight = new VoiceSight(CALL, (async (_: string, params: Record<string, unknown>) => { told.push(params); return { taken: true }; }) as unknown as typeof rpc.call);
  const people = new PeopleSeen();
  const shows = (on: boolean) => people.media(`${CALL} mia`, CALL, CHAT, 'leg:Mia', on ? { video: { kind: 'screen', stream: { getVideoTracks: () => [] } as unknown as MediaStream }, voiced: false } : null, { from: 'mia', name: 'Mia' });
  shows(true);
  t.after(() => { sight.close(); shows(false); });
  return { sight, told };
}

test('nothing goes out until an agent sees someone; then their picture with two words, and an empty choice ends it', async (t) => {
  const { sight, told } = start(t);
  const l = line();
  pcSays([mia()]);
  sight.use(sight.line(l.pc), ANSWER);
  await flush();
  assert.deepEqual([l.codecs(), l.sent, told], [['video/H264', 'video/rtx'], [], []]);

  pcSays([mia('Ava')]);
  await flush();
  assert.equal(l.sent.length, 1);
  assert.equal(tracks[0].contentHint, 'detail');
  assert.equal(told[0]['videos'], 1);
  assert.match(String(told[0]['check']), /^[a-z]+ [a-z]+$/);
  assert.ok(words.includes(String(told[0]['check'])) && words.includes('Mia · screen'));

  pcSays([mia()]);
  await flush();
  assert.equal(l.sent.at(-1), null);
  assert.equal(tracks[0].live, false);
  assert.deepEqual(told[1], { callId: CALL, revision: undefined, check: told[0]['check'], videos: 0, sent: { frames: 9, keyframes: 2, kB: 20, codec: 'video/H264' } });
});

test('a renewed connection goes on with the same picture; a line the provider refused gets none', async (t) => {
  const { sight } = start(t);
  const [first, second, third] = [line(), line(), line()];
  pcSays([mia('Ava')]);
  sight.use(sight.line(first.pc), ANSWER);
  await flush();
  sight.use(sight.line(second.pc), ANSWER);
  await flush();
  assert.deepEqual([first.sent, second.sent], [[tracks[0], null], [tracks[1]]]);
  assert.deepEqual(tracks.map((t) => t.live), [false, true]);
  sight.use(sight.line(third.pc), 'v=0\r\nm=audio 9 X 111\r\nm=video 0 X 0\r\na=inactive\r\n');
  await flush();
  assert.deepEqual([third.sent, tracks[1].live], [[], false]);
});

test('a call that ran without a line for a while sends again once a connection has one', async (t) => {
  const { sight } = start(t);
  const [first, second] = [line(), line()];
  pcSays([mia('Ava')]);
  sight.use(sight.line(first.pc), 'v=0\r\nm=audio 9 X 111\r\n');
  await flush();
  assert.deepEqual(first.sent, []);
  sight.use(sight.line(second.pc), ANSWER);
  await flush();
  assert.equal(second.sent.length, 1);
});

test("OpenAI's own API gets no video without explicit opt-in even on a negotiated line", async (t) => {
  const { sight, told } = start(t);
  const l = line();
  pcSays([mia('Ava')], 'gpt-live');
  sight.use(sight.line(l.pc), ANSWER);
  await flush();
  assert.deepEqual([l.sent, told], [[], []]);
});

test('explicit API video follows the selected feed; stopping does not substitute another agent’s choice', async (t) => {
  const { sight, told } = start(t);
  const l = line();
  pcSays([mia()], 'gpt-live', true, { revision: 'one', tile: { kind: 'screen', name: 'Mia', from: 'mia' } });
  sight.use(sight.line(l.pc), ANSWER);
  await flush();
  assert.equal(l.sent.length, 1);
  assert.equal(told[0]['revision'], 'one');
  pcSays([mia('Ava')], 'gpt-live', true, { revision: 'two' });
  await flush();
  assert.deepEqual(l.sent, [tracks[0], null]);
  assert.equal(told[1]['revision'], 'one');
  assert.equal(told[1]['check'], told[0]['check']);
  assert.equal(tracks[0].live, false);
});

test('takesVideo reads the answer\'s video line only', () => {
  assert.equal(takesVideo(ANSWER), true);
  assert.equal(takesVideo('v=0\r\nm=audio 9 X 111\r\na=sendrecv\r\n'), false);
  assert.equal(takesVideo('v=0\r\nm=audio 9 X 111\r\na=sendrecv\r\nm=video 9 X 102\r\na=inactive\r\n'), false);
});
