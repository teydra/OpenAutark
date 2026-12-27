// The phone's "Hey Autark" net and test clips (apps/android), read for the PC's tests.
// Owns: reading them. Never: a microphone.

import { readFileSync } from 'node:fs';

const android = new URL('../../../../android/', import.meta.url);
const folder = new URL('test/phoneuse/hotword/', android);

export const net = (): Uint8Array => new Uint8Array(readFileSync(new URL('app/src/main/res/raw/hey_autark.bin', android)));

/** 16 kHz mono PCM16 behind a plain 44-byte header, as the clips are. */
export function pcm(file: string): Int16Array {
  const bytes = readFileSync(new URL(file, folder));
  return new Int16Array(bytes.buffer.slice(bytes.byteOffset + 44, bytes.byteOffset + bytes.byteLength));
}

/** `end`: the sample where the words end, or - (not in it) or ~ (nor in this one, but the ear takes it). */
export const clips = readFileSync(new URL('clips.txt', folder), 'utf8').split(/\r?\n/)
  .filter((line) => line && !line.startsWith('#'))
  .map((line) => { const [file, end, said] = line.split('\t'); return { file: file!, end: end!, said: said! }; });
