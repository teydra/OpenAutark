// C38: a browser's MediaRecorder writes its WebM as a stream, so the file does not say how long it is and a player shows no
// length and cannot jump. The recorder knows the length: this puts it into the file's head (Segment › Info › Duration) and
// leaves every other byte as it is. A head it does not understand stays untouched – the recording plays either way.
// Owns: that one element. Never: the sound.

import { createReadStream, createWriteStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';

const EBML = 0x1a45dfa3;
const SEGMENT = 0x18538067;
const INFO = 0x1549a966;
const SCALE = 0x2ad7b1;
const DURATION = 0x4489;
const HEAD_BYTES = 64 * 1024;

interface Element { id: number; body: number; size: number; unknown: boolean }

/** The element at `at`: its id, where its body starts and how long that is (`unknown`: a stream that never said). */
function element(bytes: Uint8Array, at: number): Element | undefined {
  const idLength = Math.clz32(bytes[at] ?? 0) - 23;
  if (idLength < 1 || idLength > 4) return undefined;
  let id = 0;
  for (let index = 0; index < idLength; index++) id = id * 256 + (bytes[at + index] ?? 0);
  const sizeAt = at + idLength;
  const sizeLength = Math.clz32(bytes[sizeAt] ?? 0) - 23;
  if (sizeLength < 1 || sizeLength > 8 || sizeAt + sizeLength > bytes.byteLength) return undefined;
  let size = bytes[sizeAt] & (0xff >> sizeLength);
  let unknown = size === 0xff >> sizeLength;
  for (let index = 1; index < sizeLength; index++) { size = size * 256 + bytes[sizeAt + index]; unknown &&= bytes[sizeAt + index] === 0xff; }
  return { id, body: sizeAt + sizeLength, size, unknown };
}

/** `head` (a WebM's first bytes) with its length in it, or undefined when it has one or is no streamed WebM. */
export function headWithDuration(head: Uint8Array, ms: number): Uint8Array | undefined {
  const ebml = element(head, 0);
  if (ebml?.id !== EBML || ebml.unknown) return undefined;
  const segment = element(head, ebml.body + ebml.size);
  if (segment?.id !== SEGMENT || !segment.unknown) return undefined; // a segment with a size would have to grow, too
  for (let at = segment.body; at < head.byteLength;) {
    const one = element(head, at);
    if (!one || one.unknown || one.body + one.size > head.byteLength) return undefined;
    const end = one.body + one.size;
    if (one.id !== INFO) { at = end; continue; }
    let scale = 1_000_000;
    for (let inner = one.body; inner < end;) {
      const field = element(head, inner);
      if (!field || field.id === DURATION) return undefined;
      if (field.id === SCALE) { scale = 0; for (let index = 0; index < field.size; index++) scale = scale * 256 + head[field.body + index]; }
      inner = field.body + field.size;
    }
    if (!scale) return undefined;
    const added = new Uint8Array(11);
    const view = new DataView(added.buffer);
    view.setUint16(0, DURATION);
    added[2] = 0x88; // eight bytes follow
    view.setFloat64(3, (ms * 1_000_000) / scale);
    const size = new Uint8Array(8);
    new DataView(size.buffer).setUint32(4, one.size + added.byteLength);
    size[0] = 0x01; // a size of eight bytes
    return Buffer.concat([head.subarray(0, at), Uint8Array.from([0x15, 0x49, 0xa9, 0x66]), size, head.subarray(one.body, end), added, head.subarray(end)]);
  }
  return undefined;
}

/** Writes `from` to `to` with its length in the head. False when the head stays as it is (then nothing is written). */
export async function writeWithDuration(from: string, to: string, ms: number): Promise<boolean> {
  const file = await open(from, 'r');
  let head: Uint8Array;
  try {
    const buffer = Buffer.alloc(HEAD_BYTES);
    head = buffer.subarray(0, (await file.read(buffer, 0, HEAD_BYTES, 0)).bytesRead);
  } finally { await file.close(); }
  const patched = headWithDuration(head, ms);
  if (!patched) return false;
  const out = createWriteStream(to);
  out.write(patched);
  await pipeline(createReadStream(from, { start: head.byteLength }), out);
  return true;
}
