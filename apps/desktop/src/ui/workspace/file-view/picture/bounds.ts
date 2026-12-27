// Pixel and byte limits apply before the page asks for a canvas, a decoder or a large array.
// Owns: picture dimensions and bounds. Never: reads a format.
import { CannotShow } from '../view-file.ts';

export type Bytes = Uint8Array<ArrayBuffer>;
export interface Size { width: number; height: number }

export function check(ok: unknown, why = 'Some of the picture is missing or damaged.'): asserts ok {
  if (!ok) throw new CannotShow(why);
}

export function part(bytes: Bytes, at: number, length: number): Bytes {
  check(at >= 0 && length >= 0 && at + length <= bytes.length);
  return bytes.subarray(at, at + length);
}

export function size(width: number, height: number): Size {
  check(width > 0 && height > 0);
  check(width <= 65536 && height <= 65536 && width * height <= 160_000_000, 'The picture is too large to show here.');
  return { width, height };
}

// A scaled page takes at most 16 MB. The long edge also stays inside mobile canvas limits.
export function fit({ width, height }: Size, pixels = 4_000_000): Size {
  const scale = Math.min(1, 4096 / Math.max(width, height), Math.sqrt(pixels / (width * height)));
  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}

// Keep the page interruptible even in a strip with thousands of rows.
export function checkpoint(signal: AbortSignal) {
  let last = performance.now();
  return () => {
    signal.throwIfAborted();
    if (performance.now() - last >= 16) return new Promise<void>((resolve) => setTimeout(() => {
      last = performance.now();
      resolve();
    }, 0));
    return undefined;
  };
}
