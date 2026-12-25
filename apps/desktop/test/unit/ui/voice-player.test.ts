// Wish 20.12.2026: a voice message's player has a waveform and seeking (chat/VoicePlayer.tsx, chat/voice-peaks.ts). The levels
// and the seek arithmetic run plain; the player runs as Preact virtual nodes over a hook-state array (no DOM), its <audio>
// stood in. Owns: these assertions only. Never: decodes real audio or renders a DOM.

import { test } from '../../helpers/esbuild-gate.ts';
import { test as plain } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { transformSync } from '../../helpers/esbuild-gate.ts';
import { h, Fragment } from 'preact';
import * as peaks from '../../../src/ui/chat/voice-peaks.ts';
import { oggPages, opusHead } from '../../../src/ui/lib/ogg-opus.ts';

const { clock, keySeek, loadPeaks, PACKED_MAX_BYTES, PEAK_BARS, PEAKS_MAX_BYTES, peaksOf, seekShare } = peaks;

const src = resolve(import.meta.dirname, '../../../src');

plain('the bars: the loudest stretch is full height, a silent one keeps a floor, every stretch is counted once', () => {
  const samples = new Float32Array(480);
  samples.fill(0.5, 0, 10);   // bar 0: loud
  samples.fill(-0.125, 10, 20); // bar 1: a quarter of it (negative counts as loud)
  const bars = peaksOf(samples, PEAK_BARS);
  assert.equal(bars.length, PEAK_BARS);
  assert.equal(bars[0], 1);
  assert.equal(bars[1], 0.5, 'square root: quiet speech still shows');
  assert.equal(bars[2], 0.08, 'silence keeps its floor');
  assert.deepEqual(peaksOf([], 4), [0, 0, 0, 0]);
  assert.equal(peaksOf(new Float32Array(3).fill(0.2), 6).length, 6, 'fewer samples than bars');
});

plain('seeking: a tap maps to its share, clamped; keys move 5 s (a tenth of a short one), Home and End go to the ends', () => {
  assert.equal(seekShare(150, 100, 200), 0.25);
  assert.equal(seekShare(50, 100, 200), 0);
  assert.equal(seekShare(400, 100, 200), 1);
  assert.equal(seekShare(150, 100, 0), 0, 'no box, no seek');
  assert.equal(keySeek('ArrowRight', 10, 600), 15);
  assert.equal(keySeek('ArrowLeft', 2, 600), 0);
  assert.equal(keySeek('ArrowRight', 0, 12), 1.2);
  assert.equal(keySeek('End', 3, 600), 600);
  assert.equal(keySeek('Home', 30, 600), 0);
  assert.equal(keySeek('a', 30, 600), undefined, 'other keys stay with the page');
  assert.equal(keySeek('ArrowRight', 0, 0), undefined, 'no length yet');
  assert.deepEqual([clock(0), clock(7.9), clock(65), clock(3725), clock(Number.NaN)], ['0:00', '0:07', '1:05', '1:02:05', '0:00']);
});

plain('a recording too big to decode in the page gets no levels (even bars), once per file', async () => {
  const bytes = new Blob(['x']);
  const first = loadPeaks('f_big', bytes, PEAKS_MAX_BYTES + 1);
  assert.equal(await first, null);
  assert.equal(loadPeaks('f_big', bytes, 1), first, 'kept per file');
});

plain('a long voice message brings its bar heights along; a packed recording without them is unpacked only while it is small', async () => {
  const globals = globalThis as { OfflineAudioContext?: unknown };
  let decoded = 0;
  const own = (levels: number[]) => new Blob(oggPages([new Uint8Array(40)], opusHead(312, 16_000), 320, 16_000, levels) as BlobPart[]);
  try {
    delete globals.OfflineAudioContext;
    const bars = await loadPeaks('f_own', own([...new Array(47).fill(1000), 250]), 60_000);
    assert.equal(bars?.length, PEAK_BARS);
    assert.deepEqual([bars?.[0], bars?.[47].toFixed(2)], [1, '0.50'], 'without a decoder, drawn like any other');
    globals.OfflineAudioContext = class { async decodeAudioData() { decoded += 1; return { getChannelData: () => new Float32Array(480).fill(0.5) }; } };
    assert.ok(await loadPeaks('f_own_again', own([1, 2]), 60_000));
    assert.equal(decoded, 0, 'never decoded');
    const packed = (size: number) => new Blob(['OggS', new Uint8Array(size - 4)]);
    assert.equal(await loadPeaks('f_packed', packed(PACKED_MAX_BYTES + 1), PACKED_MAX_BYTES + 1), null, 'a large packed one: even bars');
    assert.equal(decoded, 0);
    assert.ok(await loadPeaks('f_packed_small', packed(1000), 1000));
    assert.ok(await loadPeaks('f_wav', new Blob(['RIFF', new Uint8Array(PACKED_MAX_BYTES)]), PACKED_MAX_BYTES + 4), 'a WAV of that size');
    assert.equal(decoded, 2);
  } finally { delete globals.OfflineAudioContext; }
});

plain('a voice message too large to load shows the bars it carries from its first bytes; a start without them is never decoded', async () => {
  const globals = globalThis as { OfflineAudioContext?: unknown };
  let decoded = 0;
  const start = (levels?: number[]) => new Blob(oggPages([new Uint8Array(40)], opusHead(312, 16_000), 320, 16_000, levels) as BlobPart[]).slice(0, 512);
  globals.OfflineAudioContext = class { async decodeAudioData() { decoded += 1; return { getChannelData: () => new Float32Array(480).fill(0.5) }; } };
  try {
    const bars = await loadPeaks('f_hours', start([...new Array(47).fill(1000), 250]), PEAKS_MAX_BYTES + 1);
    assert.deepEqual([bars?.length, bars?.[0], bars?.[47].toFixed(2)], [PEAK_BARS, 1, '0.50']);
    assert.equal(await loadPeaks('f_wav_start', new Blob(['RIFF', new Uint8Array(508)]), 9_600_000), null, 'half a second would pass for five minutes');
    assert.equal(decoded, 0);
  } finally { delete globals.OfflineAudioContext; }
});

plain('CI 20.12.2026: the bars come from the loaded bytes, never a fetch of the blob: URL (the desktop CSP refuses it)', async () => {
  const later = loadPeaks('f_later', undefined, 1000);
  assert.equal(await later, null, 'not loaded yet: even bars');
  assert.notEqual(loadPeaks('f_later', new Blob(['x']), 1000), later, 'not kept: the draw with the bytes decodes');
  const source = readFileSync(resolve(src, 'ui/chat/voice-peaks.ts'), 'utf8');
  assert.doesNotMatch(source, /\bfetch\(/);
  assert.match(readFileSync(resolve(src, 'ui/lib/files.ts'), 'utf8'), /export function fileBlob\(fileId: string\): Blob \| undefined/);
});

// The player as virtual nodes
let state: unknown[] = [];
let index = 0;
const hooks = {
  useState(value: unknown) {
    const [own, i] = [state, index++];
    if (!(i in own)) own[i] = typeof value === 'function' ? (value as () => unknown)() : value;
    return [own[i], (v: unknown) => { own[i] = typeof v === 'function' ? (v as (old: unknown) => unknown)(own[i]) : v; }];
  },
  useRef(v: unknown) { return (hooks.useState({ current: v }) as [unknown])[0]; },
  useEffect() {},
  useLayoutEffect() {},
};
const IconButton = (props: Record<string, unknown>) => h('button', props);
function load(): Record<string, any> {
  const path = resolve(src, 'ui/chat/VoicePlayer.tsx');
  const req = createRequire(path);
  const stub: Record<string, unknown> = { 'preact/hooks': hooks, '../lib/ui.tsx': { IconButton }, '../lib/media-stream.ts': { playerGuard: () => ({}) }, './voice-peaks.ts': peaks };
  const out = { exports: {} as Record<string, unknown> };
  const code = transformSync(readFileSync(path, 'utf8'), { loader: 'tsx', format: 'cjs', target: 'es2022', jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment' }).code;
  Function('module', 'exports', 'require', 'h', 'Fragment', code)(out, out.exports, (id: string) => stub[id] ?? req(id), h, Fragment);
  return out.exports;
}
interface Node { type?: unknown; ref?: { current: unknown }; props: Record<string, any> }
const nodes = (n: any): Node[] => (Array.isArray(n) ? n.flatMap(nodes) : n?.props ? [n, ...nodes(n.props.children)] : []);
function fakeAudio(duration: number) {
  return {
    paused: true, currentTime: 0, duration, plays: 0,
    play() { this.paused = false; this.plays += 1; return Promise.resolve(); },
    pause() { this.paused = true; },
  };
}
function player(VoicePlayer: (props: unknown) => unknown, fileId: string, duration: number) {
  const own: unknown[] = [];
  const draw = () => { state = own; index = 0; return nodes(VoicePlayer({ attachment: { fileId, name: 'Dictation.wav', mime: 'audio/wav', size: 1000 }, url: 'blob:x' })); };
  const audio = fakeAudio(duration);
  const tag = (list: Node[]) => list.find((n) => n.type === 'audio')!;
  tag(draw()).ref!.current = audio; // Preact keeps a ref beside the props
  const find = (list: Node[], role: string) => list.find((n) => n.props.role === role || n.props.class === role)!;
  return { audio, draw, tag, find };
}

test('a length known from the message shows and seeks before the sound is there', () => {
  const { VoicePlayer } = load();
  state = []; index = 0;
  const view = nodes(VoicePlayer({ attachment: { fileId: 'f0', name: 'speech.mp3', mime: 'audio/mpeg', size: 1000, durationMs: 65_000 }, url: undefined }));
  assert.equal(view.find((node) => node.props.role === 'slider')!.props['aria-valuemax'], 65);
});

test('the player learns its length, seeks by tap and by key, and darkens the bars played', () => {
  const { VoicePlayer } = load();
  const one = player(VoicePlayer, 'f1', 12);
  one.tag(one.draw()).props.onLoadedMetadata({ currentTarget: one.audio });
  let view = one.draw();
  const slider = one.find(view, 'slider');
  assert.equal(slider.props['aria-valuemax'], 12);
  assert.equal(slider.props['aria-valuetext'], '0:00 of 0:12');
  let prevented = false;
  slider.props.onKeyDown({ key: 'ArrowRight', preventDefault: () => { prevented = true; } });
  assert.equal(one.audio.currentTime, 1.2);
  assert.ok(prevented);
  view = one.draw();
  one.find(view, 'slider').props.onPointerDown({ pointerId: 1, clientX: 200, currentTarget: { getBoundingClientRect: () => ({ left: 100, width: 200 }), setPointerCapture() {} } });
  assert.equal(one.audio.currentTime, 6, 'a tap halfway seeks halfway');
  view = one.draw();
  assert.equal(view.filter((n) => n.type === 'rect' && n.props.class === 'played').length, 24, 'half the bars played');
  assert.equal(view.filter((n) => n.type === 'rect').length, 48, 'even bars while the levels load');
  assert.equal(one.find(view, 'voice-player-time tabular').props.children, '0:06');
});

test('one voice message plays at a time; a recording without its length in the header learns it', () => {
  const { VoicePlayer } = load();
  const [a, b] = [player(VoicePlayer, 'fa', 10), player(VoicePlayer, 'fb', Number.POSITIVE_INFINITY)];
  const toggle = (p: typeof a) => p.draw().find((n) => n.props.class === 'voice-player-toggle')!.props.onClick();
  toggle(a);
  assert.equal(a.audio.paused, false);
  toggle(b);
  assert.equal(a.audio.paused, true, 'the other one paused');
  assert.equal(b.audio.paused, false);
  b.tag(b.draw()).props.onLoadedMetadata({ currentTarget: b.audio });
  assert.equal(b.audio.currentTime, 1e9, 'a seek to the end makes it read its length');
  b.audio.duration = 30;
  b.tag(b.draw()).props.onDurationChange({ currentTarget: b.audio });
  assert.equal(b.audio.currentTime, 0, 'and back to the start');
  assert.equal(b.find(b.draw(), 'slider').props['aria-valuemax'], 30);
});

plain('a voice message gets this player; other recordings keep the plain one', () => {
  const read = (file: string) => readFileSync(resolve(src, file), 'utf8');
  assert.match(read('ui/chat/Attachments.tsx'), /if \(props\.voice\) return <VoicePlayer attachment=\{props\.attachment\} url=\{url\} bytes=\{start \?\? fileBlob\(props\.attachment\.fileId\)\} onError=\{failed\} \/>;/);
  assert.match(read('ui/chat/Attachments.tsx'), /voice=\{attachment\.fileId === props\.spoken\}/);
  assert.match(read('ui/chat/MessageItem.tsx'), /spoken=\{recording\?\.fileId\}/);
});
