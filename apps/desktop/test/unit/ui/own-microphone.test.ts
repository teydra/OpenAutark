// 22.12.2026 (owner: a meeting recorded on the phone had the microphone in pieces): the recording listens to the microphone the
// call already has open, through a copy, and opens none beside it; without a call's microphone it opens its own and gives it back
// once the call has one; a microphone changed in the call is followed; the call's own tracks are never stopped; muted is silent.
// Owns: these assertions only. Never: a real device, audio graph or meeting.

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';

class FakeTrack {
  kind = 'audio'; enabled = true; stopped = false; copies: FakeTrack[] = [];
  stop() { this.stopped = true; }
  clone() { const copy = new FakeTrack(); copy.enabled = this.enabled; this.copies.push(copy); return copy; }
}
class FakeStream {
  private readonly tracks: FakeTrack[];
  constructor(tracks: FakeTrack[] = [new FakeTrack()]) { this.tracks = tracks; }
  getAudioTracks() { return this.tracks; }
  getTracks() { return this.tracks; }
}
type Block = { inputBuffer: { getChannelData(): Float32Array } };
interface Node { stream?: FakeStream; gain: { value: number }; onaudioprocess: ((event: Block) => void) | null; on: boolean; connect(to: unknown): unknown; disconnect(): void }
const contexts: FakeContext[] = [];
class FakeContext {
  readonly sampleRate: number; readonly sink: unknown; readonly destination = {}; closed = false; nodes: Node[] = [];
  constructor(options?: { sampleRate?: number; sinkId?: unknown }) { this.sampleRate = options?.sampleRate ?? 48_000; this.sink = options?.sinkId; contexts.push(this); }
  private node(stream?: FakeStream): Node { const node: Node = { stream, gain: { value: 1 }, onaudioprocess: null, on: false, connect(to) { node.on = true; return to; }, disconnect() { node.on = false; } }; this.nodes.push(node); return node; }
  createMediaStreamSource(stream: FakeStream) { return this.node(stream); }
  createGain() { return this.node(); }
  createScriptProcessor() { return this.node(); }
  async resume() {}
  async close() { this.closed = true; }
}
const opened: FakeStream[] = [];
Object.assign(globalThis, { AudioContext: FakeContext, MediaStream: FakeStream });
Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => { const stream = new FakeStream(); opened.push(stream); return stream; } } });

const { openOwnMicrophone } = await import('../../../src/ui/meeting/own-microphone.ts');
const { callMicrophone, microphoneIn } = await import('../../../src/ui/chat/call/call-sound.ts');
const { callMuted } = await import('../../../src/ui/chat/call/mute.ts');

const settle = async () => { for (let i = 0; i < 10; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };
const real = (stream: FakeStream) => stream as unknown as MediaStream;
const mix = () => { const context = new FakeContext(); return { context, sounding: () => context.nodes.filter((node) => node.stream && node.on).map((node) => node.stream!.getAudioTracks()[0]), gain: () => context.nodes[0].gain.value }; };
/** One block of sound comes in on every tap that still runs. */
const speak = () => { for (const context of contexts) if (!context.closed) for (const node of context.nodes) node.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(4).fill(0.2) } }); };
const start = async (to: ReturnType<typeof mix>) => {
  const heard: number[] = [];
  const own = await openOwnMicrophone(to.context as unknown as AudioContext, {} as AudioNode, (samples) => { heard.push(samples.length); }, { sampleRate: 16_000, blockMs: 100 });
  return { own, heard };
};

afterEach(() => { for (const stream of [...opened]) microphoneIn(real(stream), false); while (callMicrophone.peek()) microphoneIn(callMicrophone.peek(), false); callMuted.value = false; contexts.length = 0; opened.length = 0; });

test('the recording listens along with the call\'s microphone and opens none of its own', async () => {
  const call = new FakeStream();
  call.getAudioTracks()[0].enabled = false; // the call was muted when the recording started
  microphoneIn(real(call), true);
  const to = mix();
  const { own, heard } = await start(to);
  assert.equal(opened.length, 0);
  const [copy] = call.getAudioTracks()[0].copies;
  assert.deepEqual(to.sounding(), [copy]);
  assert.equal(copy.enabled, true, 'the mute is the gain\'s, so the copy hears on');
  assert.deepEqual(contexts[1].sink, { type: 'none' }, 'the blocks do not wait for the loudspeaker');
  speak();
  assert.equal(heard.length, 1);
  own.close();
  assert.equal(copy.stopped, true);
  assert.equal(call.getAudioTracks()[0].stopped, false, 'the call keeps its microphone');
  assert.deepEqual(to.sounding(), []);
  assert.ok(contexts.slice(1).every((context) => context.closed));
});

test('without a call\'s microphone it opens its own and gives it back once the call has one', async () => {
  const to = mix();
  const { own, heard } = await start(to);
  assert.equal(opened.length, 1);
  assert.deepEqual(to.sounding(), opened[0].getAudioTracks());
  const call = new FakeStream();
  microphoneIn(real(call), true);
  await settle();
  assert.equal(opened.length, 1);
  assert.equal(opened[0].getAudioTracks()[0].stopped, true);
  assert.deepEqual(to.sounding(), call.getAudioTracks()[0].copies);
  speak();
  assert.equal(heard.length, 1, 'heard once, not from both');
  own.close();
});

test('a microphone chosen in the call is followed; one the call lets go is heard on', async () => {
  const first = new FakeStream();
  const second = new FakeStream();
  microphoneIn(real(first), true);
  const to = mix();
  const { own, heard } = await start(to);
  microphoneIn(real(second), true);
  microphoneIn(real(first), false);
  await settle();
  assert.equal(first.getAudioTracks()[0].copies[0].stopped, true);
  assert.deepEqual(to.sounding(), second.getAudioTracks()[0].copies);
  microphoneIn(real(second), false);
  await settle();
  const [copy] = second.getAudioTracks()[0].copies;
  assert.equal(copy.stopped, false);
  assert.deepEqual(to.sounding(), [copy]);
  speak();
  assert.equal(heard.length, 1);
  own.close();
  assert.equal(copy.stopped, true);
});

test('muted: silent in the sound and nothing for the transcript', async () => {
  microphoneIn(real(new FakeStream()), true);
  const to = mix();
  const { own, heard } = await start(to);
  callMuted.value = true;
  speak();
  assert.equal(to.gain(), 0);
  assert.equal(heard.length, 0);
  callMuted.value = false;
  speak();
  assert.equal(to.gain(), 1);
  assert.equal(heard.length, 1);
  own.close();
});
