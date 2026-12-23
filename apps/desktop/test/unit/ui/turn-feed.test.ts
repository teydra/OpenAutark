// 2.1.114: the window's side of "who spoke at one microphone" (src/ui/chat/call/turn-feed.ts): a copy of the call's own
// microphone cut into turns at the short gap, a long turn sent only with its first and last seconds, nothing while muted,
// nothing while the PC needs none, the copy closed when it needs no more – and the call's own track never touched.
// Owns: these assertions only. Never: a real microphone, a runtime.

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { callMicrophone } from '../../../src/ui/chat/call/call-sound.ts';
import { setCallMuted } from '../../../src/ui/chat/call/mute.ts';
import { feedTurns, shortTurn, type TurnFeedDeps } from '../../../src/ui/chat/call/turn-feed.ts';

const RATE = 16_000;
const BLOCK_MS = 100;

class Track {
  kind = 'audio'; enabled = true; stopped = false;
  readonly copies: Track[] = [];
  stop() { this.stopped = true; }
  clone() { const copy = new Track(); copy.enabled = this.enabled; this.copies.push(copy); return copy; }
}
class Stream {
  readonly tracks: Track[];
  constructor(tracks: Track[] = [new Track()]) { this.tracks = tracks; }
  getAudioTracks() { return this.tracks; }
}
(globalThis as { MediaStream?: unknown }).MediaStream = Stream;

afterEach(() => { callMicrophone.value = null; setCallMuted(false); });

interface Sent { callId: string; beganMs: number; endedMs: number; whole: boolean; dataBase64: string }

/** The feed with a clock, a microphone that plays what the test says, and a PC that answers as told. */
async function feed(answer: (sent: Sent, n: number) => { more: boolean; holdMs?: number } = () => ({ more: true })) {
  let now = 5_000;
  let wait: { at: number; fn: () => void } | undefined;
  const sent: Sent[] = [];
  const open: Array<{ stream: Stream; samples: (block: Float32Array, rate: number) => void; closed: boolean }> = [];
  const state = { fails: false };
  const deps = {
    call: async (method: string, params: Sent) => { assert.equal(method, 'calls.micTurn'); sent.push(params); return answer(params, sent.length); },
    listen: async (stream: Stream, samples: (block: Float32Array, rate: number) => void) => { if (state.fails) throw new Error('no such microphone'); const one = { stream, samples, closed: false }; open.push(one); return { close: () => { one.closed = true; } }; },
    now: () => now,
    later: (ms: number, fn: () => void) => { wait = { at: now + ms, fn }; return () => { wait = undefined; }; },
  } as unknown as TurnFeedDeps;
  const mic = new Stream();
  callMicrophone.value = mic as unknown as MediaStream;
  const end = feedTurns('call_1', deps);
  await settle();
  /** Every open copy hears a voice, or a quiet room, for so long. */
  const play = async (loud: boolean, ms: number) => {
    for (let gone = 0; gone < ms; gone += BLOCK_MS) {
      now += BLOCK_MS;
      const block = Float32Array.from({ length: (RATE * BLOCK_MS) / 1_000 }, (_, i) => Math.sin(i / 8) * (loud ? 0.25 : 0.0005));
      for (const one of open) if (!one.closed) one.samples(block, RATE);
      if (wait && wait.at <= now) { const { fn } = wait; wait = undefined; fn(); }
      await settle();
    }
  };
  return { end, sent, open, mic, state, play, waits: () => wait !== undefined };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));
const ms = (one: Sent) => Buffer.from(one.dataBase64, 'base64').byteLength / 32;

test('two people at one microphone: a short gap ends the turn, and it goes to the PC at once with its times', async () => {
  const f = await feed();
  await f.play(false, 500);
  await f.play(true, 2_000);
  await f.play(false, 800);
  assert.equal(f.sent.length, 1, 'not after the long pause of one speaker');
  await f.play(true, 1_000);
  await f.play(false, 800);
  assert.equal(f.sent.length, 2);
  const [first] = f.sent as [Sent];
  assert.equal(first.callId, 'call_1');
  assert.equal(first.whole, true);
  assert.ok(ms(first) >= 2_000 && ms(first) <= 2_700, `${ms(first)} ms`);
  assert.ok(Math.abs(first.beganMs - first.endedMs - ms(first)) <= BLOCK_MS);
  assert.ok(first.endedMs <= 800);
  f.end();
});

test('a long turn goes with its first three and last two seconds only', async () => {
  const f = await feed();
  await f.play(true, 40_000);
  await f.play(false, 1_000);
  f.end();
  await settle();
  assert.ok(f.sent.length >= 1);
  assert.ok(f.sent.every((one) => ms(one) <= 5_200), String(f.sent.map(ms)));
  assert.equal(f.sent[0]!.whole, false);
  const pcm = Uint8Array.from({ length: 6_000 * 32 }, (_, i) => (i < 3_000 * 32 ? 1 : i < 4_000 * 32 ? 9 : 2));
  const short = shortTurn(pcm);
  assert.equal(short.whole, false);
  assert.deepEqual([...new Set(short.pcm)], [1, 0, 2], 'the first, a short silence, the last – nothing of the middle');
  assert.equal(shortTurn(pcm.subarray(0, 5_000 * 32)).whole, true);
});

test('a muted microphone gives no turn; what was said before is one', async () => {
  const f = await feed();
  await f.play(true, 1_500);
  setCallMuted(true);
  await settle();
  assert.equal(f.sent.length, 1);
  await f.play(true, 3_000);
  await f.play(false, 1_000);
  assert.equal(f.sent.length, 1);
  setCallMuted(false);
  await f.play(true, 1_500);
  await f.play(false, 1_000);
  assert.equal(f.sent.length, 2);
  f.end();
});

test('the first block after mute is left out: it began while the microphone was still muted', async () => {
  const f = await feed();
  await f.play(true, 1_500);
  await f.play(false, 1_000);
  setCallMuted(true);
  setCallMuted(false); // nothing was heard in between
  await f.play(true, 1_500);
  await f.play(false, 1_000);
  assert.equal(f.sent.length, 2);
  assert.equal(ms(f.sent[1]!), ms(f.sent[0]!) - BLOCK_MS);
  f.end();
});

test('the PC needs none for a while: nothing is sent, then only the newest; it needs no more: the copy closes', async () => {
  const f = await feed((_sent, n) => (n === 1 ? { more: true, holdMs: 60_000 } : n < 4 ? { more: true } : { more: false }));
  for (let i = 0; i < 10; i++) { await f.play(true, 1_000); await f.play(false, 1_000); }
  assert.equal(f.sent.length, 1, 'one voice alone costs nothing in between');
  for (let i = 0; i < 45 && f.waits(); i++) await f.play(false, 1_000);
  await settle();
  assert.equal(f.sent.length, 4, 'the first, then the waiting ones until the PC has enough');
  assert.equal(f.open[0]!.closed, true);
  assert.ok(f.mic.tracks[0]!.copies.every((copy) => copy.stopped));
  await f.play(true, 1_000);
  assert.equal(f.sent.length, 4);
  f.end();
});

test('an older PC that does not know the call: after three failures it stays silent', async () => {
  const f = await feed(() => { throw new Error('unknown method'); });
  for (let i = 0; i < 6; i++) { await f.play(true, 1_000); await f.play(false, 1_000); }
  assert.equal(f.sent.length, 3);
  assert.equal(f.open[0]!.closed, true);
});

test('only a copy is read: the call\'s own track is never stopped, switched or opened again, and a new microphone is followed', async () => {
  const f = await feed();
  const own = f.mic.tracks[0]!;
  assert.equal(own.copies.length, 1);
  assert.notEqual(f.open[0]!.stream, f.mic);
  await f.play(true, 1_000);
  const next = new Stream();
  callMicrophone.value = next as unknown as MediaStream;
  await settle();
  assert.equal(f.open.length, 2);
  assert.deepEqual([f.open[0]!.closed, own.copies[0]!.stopped, f.open[1]!.closed], [true, true, false]);
  assert.equal(f.sent.length, 1, 'what the old one heard is a turn');
  f.end();
  await settle();
  assert.deepEqual([own.stopped, own.enabled, next.tracks[0]!.stopped, next.tracks[0]!.enabled], [false, true, false, true]);
  assert.ok(next.tracks[0]!.copies.every((copy) => copy.stopped));
  await f.play(true, 1_000);
  assert.equal(f.sent.length, 1);
});

test('a new microphone that cannot be read: the old one is let go all the same, and what it heard is a turn', async () => {
  const f = await feed();
  await f.play(true, 1_000);
  f.state.fails = true;
  const next = new Stream();
  callMicrophone.value = next as unknown as MediaStream;
  await settle();
  assert.deepEqual([f.open.length, f.open[0]!.closed, f.sent.length], [1, true, 1]);
  assert.ok([...f.mic.tracks[0]!.copies, ...next.tracks[0]!.copies].every((copy) => copy.stopped));
  f.state.fails = false;
  callMicrophone.value = f.mic as unknown as MediaStream;
  await settle();
  assert.equal(f.open.length, 2, 'the next change is followed again');
  f.end();
});

test('the call ends while somebody speaks: that turn still goes', async () => {
  const f = await feed();
  await f.play(true, 1_500);
  f.end();
  f.end();
  await settle();
  assert.equal(f.sent.length, 1);
  assert.equal(f.open[0]!.closed, true);
});
