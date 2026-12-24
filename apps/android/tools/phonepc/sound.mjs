// What a recording holds, in numbers: read without a tool from outside, so the same on the build server and on a Windows PC.
// Owns: finding the sound files a company got, reading a WAV, and measuring a stretch of it. Never: says whether that is good enough.

import { closeSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import path from 'node:path';

export const RATE = 16_000;

/** 16-bit mono WAV of any rate (chunks before "data" are walked over): its samples at 16 kHz (nearest one, enough to measure). */
export function wavSamples(bytes) {
  if (bytes.toString('latin1', 0, 4) !== 'RIFF' || bytes.toString('latin1', 8, 12) !== 'WAVE') throw new Error('no WAV file');
  let rate = RATE, channels = 1, bits = 16;
  for (let at = 12; at + 8 <= bytes.length;) {
    const name = bytes.toString('latin1', at, at + 4), size = bytes.readUInt32LE(at + 4), from = at + 8;
    if (name === 'fmt ') { channels = bytes.readUInt16LE(from + 2); rate = bytes.readUInt32LE(from + 4); bits = bytes.readUInt16LE(from + 14); }
    if (name === 'data') {
      if (bits !== 16) throw new Error(`a WAV with ${bits} bits`);
      const frames = Math.floor(Math.min(size, bytes.length - from) / 2 / channels), out = new Int16Array(Math.floor(frames * RATE / rate));
      for (let k = 0; k < out.length; k += 1) out[k] = bytes.readInt16LE(from + Math.min(frames - 1, Math.round(k * rate / RATE)) * 2 * channels);
      return out;
    }
    at = from + size + (size & 1);
  }
  throw new Error('a WAV without sound');
}

/** The part between two seconds: how long, the share of exact zeros and their longest run, and how loud its louder tenth is (0 to 1). */
export function measure(samples, from = 0, to = samples.length / RATE) {
  const part = samples.subarray(Math.max(0, Math.round(from * RATE)), Math.max(0, Math.round(to * RATE)));
  let zeros = 0, run = 0, longest = 0;
  for (const one of part) { if (one === 0) { zeros += 1; run += 1; if (run > longest) longest = run; } else run = 0; }
  const levels = [];
  for (let at = 0; at + RATE / 10 <= part.length; at += RATE / 10) { let sum = 0; for (let k = at; k < at + RATE / 10; k += 1) sum += (part[k] / 32768) ** 2; levels.push(Math.sqrt(sum / (RATE / 10))); }
  levels.sort((a, b) => b - a);
  const loud = levels.slice(0, Math.max(1, Math.ceil(levels.length / 10)));
  return { seconds: part.length / RATE, zeros: part.length ? zeros / part.length : 1, hole: longest / RATE, loud: levels.length ? loud.reduce((sum, one) => sum + one, 0) / loud.length : 0, sounding: levels.filter((one) => one > 0.003).length / 10 };
}
export const said = (one) => `${one.seconds.toFixed(1)} s, ${(one.zeros * 100).toFixed(1)} % exact zeros (longest run ${one.hole.toFixed(1)} s), loud part ${one.loud.toFixed(4)}`;

/** The takes among them, by the name the app gave each: during a call the person's sentences come to the PC as WAV files too ("Utterance.wav"). A file lies there under its id. */
export async function takesSince(folder, since, call, log) {
  const all = [];
  for (const one of soundsSince(folder, since, 'wav')) all.push({ ...one, name: await call('files.get', { id: path.basename(one.file) }).then((file) => file?.name, (error) => `no name (${error.message})`) });
  if (all.length) log(`WAV files at the PC since then: ${all.map((one) => `${one.name}, ${one.size} bytes`).join(' | ')}`);
  return all.filter((one) => one.name?.startsWith('Recording '));
}

/** Every sound file under a folder written since then, the largest first: `wav` as the page makes it, `m4a` as the bubble does. */
export function soundsSince(folder, since, kind) {
  const found = [];
  for (const entry of readdirSync(folder, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    try {
      const { mtimeMs, size } = statSync(file);
      if (mtimeMs < since || size < 4000) continue;
      const head = Buffer.alloc(12), at = openSync(file, 'r');
      readSync(at, head, 0, 12, 0); closeSync(at);
      const is = head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WAVE' ? 'wav' : head.toString('latin1', 4, 8) === 'ftyp' ? 'm4a' : undefined;
      if (is === kind) found.push({ file, size });
    } catch { /* a file that went while it was looked at */ }
  }
  return found.sort((a, b) => b.size - a.size);
}
