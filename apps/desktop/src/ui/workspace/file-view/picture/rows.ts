// The reader borrows one row from a strip at a time, also for a single very large strip.
// Owns: TIFF's early-change LZW dictionary, PackBits, Deflate and row buffering.
// Never: expands more than requested by the dimensions.
import { check, type Bytes } from './bounds.ts';
import { faxRows } from './fax.ts';
import type { Scan } from './tiff.ts';

function lzw(raw: Bytes) {
  let bits = 9, pos = 0, next = 258, last = -1, first = 0, top = 0;
  const prefix = new Uint16Array(4096);
  const suffix = new Uint8Array(4096);
  const stack = new Uint8Array(4097);
  return (row: Bytes) => {
    let clears = 0;
    for (let i = 0; i < row.length;) {
      if (top) { row[i++] = stack[--top]; continue; }
      check(pos + bits <= raw.length * 8);
      const at = pos >> 3;
      const word = (raw[at] << 16) | (raw[at + 1] << 8) | raw[at + 2];
      const code = (word >>> (24 - (pos & 7) - bits)) & ((1 << bits) - 1);
      pos += bits;
      if (code === 256) {
        check(++clears <= row.length + 32);
        bits = 9; next = 258; last = -1; continue;
      }
      check(code !== 257 && code <= next && (last !== -1 || code < 256));
      let k = code;
      if (k === next) { stack[top++] = first; k = last; }
      while (k >= 258) { stack[top++] = suffix[k]; k = prefix[k]; }
      stack[top++] = first = k;
      if (last !== -1 && next < 4096) {
        prefix[next] = last; suffix[next++] = first;
        if (next === (1 << bits) - 1 && bits < 12) bits++;
      }
      last = code;
    }
  };
}

function pack(raw: Bytes) {
  let pos = 0, left = 0, repeat = false, byte = 0;
  return (row: Bytes) => {
    let skips = 0;
    for (let at = 0; at < row.length;) {
      if (!left) {
        check(pos < raw.length);
        const n = raw[pos++];
        if (n === 128) { check(++skips < 1024); continue; }
        repeat = n > 128;
        left = repeat ? 257 - n : n + 1;
        if (repeat) { check(pos < raw.length); byte = raw[pos++]; }
      }
      const take = Math.min(row.length - at, left);
      if (repeat) row.fill(byte, at, at + take);
      else {
        check(pos + take <= raw.length);
        row.set(raw.subarray(pos, pos + take), at); pos += take;
      }
      at += take;
      left -= take;
    }
  };
}

function deflate(raw: Bytes) {
  let offset = 0, pos = 0;
  let chunk: Uint8Array = new Uint8Array();
  const stream = new ReadableStream<Bytes>({
    pull(controller) {
      if (offset >= raw.length) controller.close();
      else {
        controller.enqueue(raw.subarray(offset, offset + 8192));
        offset += 8192;
      }
    },
  });
  const reader = stream.pipeThrough(new DecompressionStream('deflate')).getReader();
  return {
    async read(row: Bytes) {
      for (let at = 0; at < row.length;) {
        if (pos === chunk.length) {
          const result = await reader.read();
          check(!result.done);
          chunk = result.value; pos = 0;
        }
        const take = Math.min(row.length - at, chunk.length - pos);
        row.set(chunk.subarray(pos, pos + take), at);
        pos += take;
        at += take;
      }
    },
    close() { void reader.cancel().catch(() => undefined); },
  };
}

const reversed = Uint8Array.from({ length: 256 }, (_, n) => {
  let v = 0;
  for (let i = 0; i < 8; i++) v = (v << 1) | ((n >> i) & 1);
  return v;
});

export function rowReader(scan: Scan, block: Bytes) {
  const { compression, tile, bits, planes, samples } = scan;
  const row = new Uint8Array(Math.ceil(tile.width * (samples / planes) * bits / 8));
  check(!scan.reverse || block.length <= 16_000_000, 'The picture is too large to show here.');
  const raw = scan.reverse ? block.map((v) => reversed[v]) : block;
  let at = 0;
  const plain = (r: Bytes) => {
    check(at + r.length <= raw.length);
    r.set(raw.subarray(at, at + r.length)); at += r.length;
  };
  if (compression === 8 || compression === 32946) return { ...deflate(raw), row };
  const read = compression === 1 ? plain : compression === 32773 ? pack(raw) : compression === 5 ? lzw(raw)
    : faxRows(raw, tile.width, compression, scan.fax2d);
  return { read, row, close() {} };
}
