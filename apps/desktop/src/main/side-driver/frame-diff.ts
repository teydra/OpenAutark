// What changed between two pictures of a watched side tab (0.3.29, task_ks3th4t1): a screencast frame is a whole JPEG, and
// a page that only blinks a caret or ticks a clock still costs 4 KB on a white page and ~90 KB on a page of text for every
// picture. The caster (caster.ts) compares each picture it passes on with the one before and sends the one rectangle that
// changed as a small JPEG next to the whole picture; the runtime (runtime/browser/side-view.ts) hands it to a viewer that
// has the picture before (shared/model/side-view.ts SideFramePatch).
// `changedRect` and `patchOf` are pure and tested on plain pixels; `nativeFrames` is the Electron side (nativeImage: decode a
// JPEG to pixels, crop, encode) and is given the nativeImage object, so this file imports nothing from Electron.
// Owns: the comparison, the rectangle's alignment and worth, the nativeImage adapter. Never: sends or keeps anything.

import type { SideCastPatch } from '../../shared/model/side-view.ts';

/** A rectangle is cut on this grid (a JPEG's 16 x 16 pixel blocks), so its edges meet the picture's own blocks. */
export const PATCH_GRID = 16;
/** A changed rectangle over this share of the picture is not worth cutting out: the whole picture goes. */
export const PATCH_MAX_AREA = 0.5;
/** A patch must also be under this share of the whole picture's characters (its JPEG header costs ~1 KB). */
export const PATCH_MAX_SHARE = 0.6;
/** The patch's JPEG quality: it is a second generation of an already lossy picture, so it is a little better than the screencast's 45. */
export const PATCH_QUALITY = 60;

export interface Rect { x: number; y: number; width: number; height: number }

/** A decoded picture: rows of 4-byte pixels packed one after the other, and the JPEG of any rectangle of it. */
export interface DecodedFrame {
  width: number;
  height: number;
  pixels: Uint8Array;
  jpeg(rect: Rect, quality: number): string;
}

/** The two things the caster asks of the codec. */
export interface FrameCodec {
  /** The pixels of a JPEG (base64); undefined when it cannot be read. */
  decode(data: string): DecodedFrame | undefined;
}

/**
 * The smallest rectangle holding every changed pixel; null when the two are pixel for pixel the same. Undefined when
 * they differ in size (nothing to compare).
 */
export function changedRect(prev: Pick<DecodedFrame, 'width' | 'height' | 'pixels'>, next: Pick<DecodedFrame, 'width' | 'height' | 'pixels'>): Rect | null | undefined {
  const { width, height } = next;
  if (prev.width !== width || prev.height !== height || prev.pixels.length !== next.pixels.length || next.pixels.length < width * height * 4) return undefined;
  const stride = width * 4;
  const a = Buffer.from(prev.pixels.buffer, prev.pixels.byteOffset, prev.pixels.byteLength);
  const b = Buffer.from(next.pixels.buffer, next.pixels.byteOffset, next.pixels.byteLength);
  const same = (row: number) => a.compare(b, row * stride, (row + 1) * stride, row * stride, (row + 1) * stride) === 0;
  let top = 0;
  while (top < height && same(top)) top++;
  if (top === height) return null;
  let bottom = height - 1;
  while (bottom > top && same(bottom)) bottom--;
  const words = (buf: Buffer) => (buf.byteOffset % 4 === 0 ? new Uint32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4)) : new Uint32Array(Uint8Array.from(buf).buffer));
  const pa = words(a), pb = words(b);
  let left = width, right = -1;
  for (let y = top; y <= bottom; y++) {
    const row = y * width;
    for (let x = 0; x < left && x < width; x++) if (pa[row + x] !== pb[row + x]) { left = x; break; }
    for (let x = width - 1; x > right; x--) if (pa[row + x] !== pb[row + x]) { right = x; break; }
  }
  if (right < left) return { x: 0, y: top, width, height: bottom - top + 1 }; // misaligned input: the rows' whole width
  return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/** `rect` cut outward onto the grid and kept inside the picture. */
export function aligned(rect: Rect, width: number, height: number, grid = PATCH_GRID): Rect {
  const x = Math.floor(rect.x / grid) * grid, y = Math.floor(rect.y / grid) * grid;
  const right = Math.min(width, Math.ceil((rect.x + rect.width) / grid) * grid), bottom = Math.min(height, Math.ceil((rect.y + rect.height) / grid) * grid);
  return { x, y, width: right - x, height: bottom - y };
}

/** What `patchOf` found: the whole picture is the news (`rect` undefined), nothing changed (same), or a patch. */
export type PatchResult = { kind: 'same' } | { kind: 'whole' } | { kind: 'patch'; patch: Omit<SideCastPatch, 'base'> };

/**
 * The patch that turns `prev` into `next`: `fullChars` is the characters of the whole new picture (base64), the patch must
 * be clearly smaller, else the whole picture goes ('whole').
 */
export function patchOf(prev: DecodedFrame, next: DecodedFrame, fullChars: number): PatchResult {
  const found = changedRect(prev, next);
  if (found === undefined) return { kind: 'whole' };
  if (found === null) return { kind: 'same' };
  const rect = aligned(found, next.width, next.height);
  if (rect.width * rect.height > next.width * next.height * PATCH_MAX_AREA) return { kind: 'whole' };
  let data: string;
  try { data = next.jpeg(rect, PATCH_QUALITY); } catch { return { kind: 'whole' }; }
  if (!data || data.length > fullChars * PATCH_MAX_SHARE) return { kind: 'whole' };
  return { kind: 'patch', patch: { ...rect, data } };
}

// ------------------------------------------------------------------ Electron

/** The part of Electron's NativeImage the codec uses. */
export interface NativeImageLike {
  getSize(): { width: number; height: number };
  toBitmap(): Uint8Array;
  crop(rect: Rect): { toJPEG(quality: number): Uint8Array };
}
/** The part of Electron's `nativeImage` module the codec uses. */
export interface NativeImageApi { createFromBuffer(buffer: Buffer): NativeImageLike }

/** The codec on Electron's nativeImage: Skia decodes the JPEG, `toBitmap` gives its pixels (BGRA, rows packed), `crop` + `toJPEG` cut a rectangle out. */
export function nativeFrames(api: NativeImageApi): FrameCodec {
  return {
    decode(data) {
      try {
        const image = api.createFromBuffer(Buffer.from(data, 'base64'));
        const { width, height } = image.getSize();
        if (!(width > 0 && height > 0)) return undefined;
        const pixels = image.toBitmap();
        if (pixels.length !== width * height * 4) return undefined;
        return { width, height, pixels, jpeg: (rect, quality) => Buffer.from(image.crop(rect).toJPEG(quality)).toString('base64') };
      } catch { return undefined; }
    },
  };
}
