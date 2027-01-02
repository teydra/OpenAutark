// Einfach-Runde 29.11.2026: one recording path (lib/microphone.ts → shared/voice/wav.ts), WAV only, silence checked once.
// The floating button's page records through the shared capture (shared/voice/capture.ts, carried into its script) and the
// shared WAV writer – run here in a vm with a fake audio graph; the record widget's audio take (blocks/ui/pcm-recorder.ts) is
// the app's capture's blocks as one 16 kHz WAV; and a scan of the sources says where audio may be opened and which files are
// written by hand: nowhere but the shared capture, the shared writer, the video branch of recorder.ts and the mix of a
// recorded meeting (C38, meeting/recorder.ts: hours of sound as small Opus; its microphone is the shared capture too).
// Owns: these assertions only. Never: a real microphone, window or recorder.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { floatPage } from '../../../src/main/float-bar-page.ts';
import { PcmRecorder } from '../../../src/ui/blocks/ui/pcm-recorder.ts';
import { openCapture } from '../../../src/shared/voice/capture.ts';
import { parseWav } from '../../../src/shared/voice/wav.ts';

const SRC = fileURLToPath(new URL('../../../src', import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? sources(full) : /\.(?:ts|tsx)$/.test(name) ? [full] : [];
  });
}
const code = (file: string) => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/[^\r\n]*/gm, '');
const rel = (file: string) => path.relative(SRC, file).split(path.sep).join('/');

// ------------------------------------------------------------------ the floating button's page

/** A fake audio graph: the contexts made, and the script processors whose blocks a test plays. */
function fakeAudio(deviceRate: number | null) {
  const contexts: Array<{ sampleRate: number; closed: boolean; processor: { onaudioprocess: ((event: unknown) => void) | null } | null }> = [];
  class FakeContext {
    sampleRate: number;
    destination = {};
    closed = false;
    processor: { onaudioprocess: ((event: unknown) => void) | null } | null = null;
    constructor(options?: { sampleRate?: number }) { this.sampleRate = deviceRate ?? options?.sampleRate ?? 48_000; contexts.push(this); }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; }
    createScriptProcessor() { const node = { onaudioprocess: null, connect() {}, disconnect() {} }; this.processor = node; return node; }
    async resume() {}
    async close() { this.closed = true; }
  }
  const tracks = [{ stopped: false, stop() { this.stopped = true; } }];
  const constraints: unknown[] = [];
  const navigator = { mediaDevices: { getUserMedia: async (wanted: unknown) => { constraints.push(wanted); return { getTracks: () => tracks }; } } };
  const play = (samples: Float32Array) => contexts[0].processor!.onaudioprocess!({ inputBuffer: { getChannelData: () => samples } });
  return { FakeContext, navigator, contexts, tracks, constraints, play };
}

function pageScope(audio: ReturnType<typeof fakeAudio>) {
  const page = floatPage();
  const script = /<script>([\s\S]*)<\/script>/.exec(page)![1];
  const element = new Proxy({}, { get: () => () => undefined });
  const scope = vm.createContext({
    window: {}, document: { addEventListener() {}, getElementById: () => element, querySelectorAll: () => [] },
    navigator: audio.navigator, AudioContext: audio.FakeContext, btoa, console, setTimeout, fetch: async () => { throw new Error('no network'); },
  });
  vm.runInContext(script, scope);
  return { page, script, scope, run: <T>(text: string) => vm.runInContext(text, scope) as T };
}

test('the floating button\'s take goes through the shared capture and the shared WAV writer: 16 kHz mono PCM16', async () => {
  const audio = fakeAudio(null);
  const { run } = pageScope(audio);
  const rec = await run<Promise<{ stop(): Promise<string> }>>('record()');
  assert.equal(audio.contexts.length, 1);
  assert.equal(audio.contexts[0].sampleRate, 16_000, 'the shared capture asked for 16 kHz');
  assert.deepEqual(JSON.parse(JSON.stringify(audio.constraints)), [{ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false }], 'the shared constraints, plain as dictation');
  const block = new Float32Array(4096).fill(0.5);
  audio.play(block);
  block.fill(0); // the capture's buffer is reused by the browser: the page must have copied it
  audio.play(new Float32Array(4096).fill(-0.5));
  const wav = Uint8Array.from(Buffer.from(await rec.stop(), 'base64'));
  assert.equal(String.fromCharCode(...wav.subarray(0, 4)), 'RIFF');
  const read = parseWav(wav);
  assert.equal(read.sampleRate, 16_000);
  assert.equal(read.samples.length, 8192);
  assert.ok(Math.abs(read.samples[0] - 0.5) < 0.001 && Math.abs(read.samples[8191] + 0.5) < 0.001, 'the samples of both blocks');
  assert.equal(audio.contexts[0].closed, true, 'the graph is closed');
  assert.equal(audio.tracks[0].stopped, true, 'the microphone is released');
});

// ------------------------------------------------------------------ the record widget's audio take

test('an audio take of the record widget is one 16 kHz WAV of the app\'s capture blocks (no MediaRecorder)', async () => {
  const feeds: Array<(samples: Float32Array, rate: number) => void> = [];
  const closed: string[] = [];
  const stream = { id: 'recorder stream' } as unknown as MediaStream;
  const recorder = new PcmRecorder(stream, async (onSamples, options) => {
    assert.equal(options.stream, stream, 'listens to the recorder\'s open stream');
    assert.equal(options.sampleRate, 16_000);
    feeds.push(onSamples);
    return { stream, close: () => closed.push('mic') };
  });
  const events: string[] = [];
  const chunks: Blob[] = [];
  recorder.onstart = () => events.push('start');
  recorder.ondataavailable = (event) => chunks.push(event.data);
  recorder.onstop = () => events.push('stop');
  recorder.start(1000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ['start']);
  assert.equal(recorder.state, 'recording');
  feeds[0](new Float32Array(1600).fill(0.5), 16_000);
  feeds[0](new Float32Array(1600).fill(0.5), 16_000);
  recorder.stop();
  assert.deepEqual(events, ['start', 'stop']);
  assert.deepEqual(closed, ['mic']);
  assert.equal(recorder.state, 'inactive');
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].type, 'audio/wav');
  const read = parseWav(new Uint8Array(await chunks[0].arrayBuffer()));
  assert.equal(read.sampleRate, 16_000);
  assert.equal(read.samples.length, 3200);
});

test('a take stopped before the graph opened closes it; a graph that cannot open ends the take empty', async () => {
  const closed: string[] = [];
  const early = new PcmRecorder({} as MediaStream, async () => { await new Promise((resolve) => setImmediate(resolve)); return { stream: {} as MediaStream, close: () => closed.push('late') }; });
  early.start();
  early.stop();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(closed, ['late']);
  const broken = new PcmRecorder({} as MediaStream, async () => { throw new Error('no audio'); });
  const sizes: number[] = [];
  let stopped = false;
  broken.ondataavailable = (event) => sizes.push(event.data.size);
  broken.onstop = () => { stopped = true; };
  broken.start();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(stopped, true);
  assert.deepEqual(sizes, [0]);
  assert.equal(broken.state, 'inactive');
});

// ------------------------------------------------------------------ where audio is opened and files are written
