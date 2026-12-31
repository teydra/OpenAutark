// A baseline JPEG read at one eighth: of each 8×8 block its average alone (the DC value), enough to tell the colour of an area.
// Owns: that reading. Never: the picture itself; a progressive, lossless or broken JPEG gives nothing.

import type { RawImage } from '../computer/png.ts';

interface Table { counts: Uint8Array; symbols: Uint8Array }
interface Part { id: number; h: number; v: number; q: number; dc: number; ac: number; across: number; blocks: Float32Array; last: number }
interface Frame { width: number; height: number; restart: number; parts: Part[]; quant: number[]; dc: Table[]; ac: Table[] }

const MAX_PIXELS = 40_000_000;

/** RGB, one pixel per 8×8 pixels of the JPEG. */
export function cellsOfJpeg(data: Uint8Array): RawImage | undefined {
  try { return read(data); } catch { return undefined; }
}

function read(data: Uint8Array): RawImage | undefined {
  if (data[0] !== 0xff || data[1] !== 0xd8) return undefined;
  const frame: Frame = { width: 0, height: 0, restart: 0, parts: [], quant: [], dc: [], ac: [] };
  const byte = (at: number): number => data[at] ?? 0;
  const word = (at: number): number => byte(at) * 256 + byte(at + 1);
  for (let at = 2, end = 0; at + 4 <= data.length; at = end) {
    if (byte(at) !== 0xff) return undefined;
    const marker = byte(at + 1);
    if (marker === 0xff) { end = at + 1; continue; }
    end = at + 2 + word(at + 2);
    let i = at + 4;
    if (marker === 0xdb) {
      for (; i < end; i += 1 + 64 * ((byte(i) >> 4) + 1)) frame.quant[byte(i) & 15] = byte(i) >> 4 ? word(i + 1) : byte(i + 1);
    } else if (marker === 0xc0 || marker === 0xc1) {
      frame.height = word(i + 1);
      frame.width = word(i + 3);
      for (let c = i + 6; c < end; c += 3) frame.parts.push({ id: byte(c), h: byte(c + 1) >> 4, v: byte(c + 1) & 15, q: byte(c + 2), dc: 0, ac: 0, across: 0, blocks: new Float32Array(0), last: 0 });
    } else if (marker === 0xc4) {
      while (i < end) {
        const counts = data.subarray(i + 1, i + 17);
        const total = counts.reduce((sum, count) => sum + count, 0);
        (byte(i) >> 4 ? frame.ac : frame.dc)[byte(i) & 15] = { counts, symbols: data.subarray(i + 17, i + 17 + total) };
        i += 17 + total;
      }
    } else if (marker === 0xdd) frame.restart = word(i);
    else if (marker >= 0xc2 && marker <= 0xcf) return undefined;
    else if (marker === 0xda) {
      if (byte(i) !== frame.parts.length) return undefined; // one scan with every component, as cameras and phones write it
      for (let c = i + 1; c < i + 1 + byte(i) * 2; c += 2) {
        const part = frame.parts.find((entry) => entry.id === byte(c));
        if (!part) return undefined;
        part.dc = byte(c + 1) >> 4;
        part.ac = byte(c + 1) & 15;
      }
      return scan(data, end, frame);
    }
  }
  return undefined;
}

function scan(data: Uint8Array, from: number, { width, height, restart, parts, quant, dc, ac }: Frame): RawImage | undefined {
  if (!width || !height || width * height > MAX_PIXELS || (parts.length !== 1 && parts.length !== 3)) return undefined;
  if (parts.length === 1) Object.assign(parts[0]!, { h: 1, v: 1 });
  const maxH = Math.max(...parts.map((part) => part.h));
  const maxV = Math.max(...parts.map((part) => part.v));
  const mcusX = Math.ceil(width / (8 * maxH));
  const mcusY = Math.ceil(height / (8 * maxV));
  for (const part of parts) {
    part.across = mcusX * part.h;
    part.blocks = new Float32Array(part.across * mcusY * part.v);
  }

  let at = from, held = 0, left = 0;
  const bit = (): number => {
    if (!left) {
      const stuffed = data[at] === 0xff && data[at + 1] === 0;
      const open = at < data.length && (data[at] !== 0xff || stuffed); // a marker is not read past
      held = open ? data[at]! : 0;
      if (open) at += stuffed ? 2 : 1;
      left = 8;
    }
    left -= 1;
    return (held >> left) & 1;
  };
  const bits = (count: number): number => { let value = 0; for (let n = 0; n < count; n++) value = value * 2 + bit(); return value; };
  const symbol = ({ counts, symbols }: Table): number => {
    for (let length = 0, code = 0, first = 0, index = 0; length < 16; length++) {
      code |= bit();
      const count = counts[length]!;
      if (code - first < count) return symbols[index + code - first]!;
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    throw new Error('bad code');
  };

  for (let mcu = 0; mcu < mcusX * mcusY; mcu++) {
    if (restart && mcu && mcu % restart === 0) { left = 0; at += 2; for (const part of parts) part.last = 0; }
    for (const part of parts) {
      for (let v = 0; v < part.v; v++) {
        for (let h = 0; h < part.h; h++) {
          const size = symbol(dc[part.dc]!);
          let step = bits(size);
          if (size && step < 1 << (size - 1)) step -= (1 << size) - 1;
          part.last += step;
          for (let k = 1; k < 64; k++) { // the other 63 values are only read past
            const code = symbol(ac[part.ac]!);
            if (!(code & 15)) { if (code !== 0xf0) break; k += 15; continue; }
            k += code >> 4;
            bits(code & 15);
          }
          part.blocks[(Math.floor(mcu / mcusX) * part.v + v) * part.across + (mcu % mcusX) * part.h + h] = (part.last * quant[part.q]!) / 8 + 128;
        }
      }
    }
  }

  const across = Math.ceil(width / 8);
  const down = Math.ceil(height / 8);
  const pixels = new Uint8ClampedArray(across * down * 3);
  for (let y = 0; y < down; y++) {
    for (let x = 0; x < across; x++) {
      const [light = 0, blue = 128, red = 128] = parts.map((part) => part.blocks[Math.floor((y * part.v) / maxV) * part.across + Math.floor((x * part.h) / maxH)]);
      pixels.set([light + 1.402 * (red - 128), light - 0.344 * (blue - 128) - 0.714 * (red - 128), light + 1.772 * (blue - 128)], (y * across + x) * 3);
    }
  }
  return { width: across, height: down, channels: 3, pixels: new Uint8Array(pixels.buffer) };
}
