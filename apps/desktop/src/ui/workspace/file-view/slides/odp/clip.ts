// What an OpenDocument file cuts off a picture (24.12.2026). It says so in centimetres of the picture's own size, which stands
// nowhere but in the picture itself, so the first bytes of a PNG or JPEG are asked for it.
// Owns: fo:clip to shares of the picture. Never: decodes a picture.

import { NO_CROP } from '../model.ts';
import type { Crop } from '../model.ts';
import { points } from './styles.ts';

interface Size { w: number; h: number }
const HEAD = 256 * 1024; // a JPEG may carry a small preview of itself in front of its size

/** A picture's own size in points; undefined when its bytes do not say. */
export async function sizeOf(blob: Blob | null): Promise<Size | undefined> {
  if (!blob) return undefined;
  const bytes = new Uint8Array(await blob.slice(0, HEAD).arrayBuffer());
  const view = new DataView(bytes.buffer);
  const size = (width: number, height: number, across = 96, down = across): Size | undefined => (width && height && across && down ? { w: (width * 72) / across, h: (height * 72) / down } : undefined);
  try {
    if (blob.type === 'image/png') {
      const [w, h] = [view.getUint32(16), view.getUint32(20)];
      for (let at = 33; at + 21 <= bytes.length;) {
        const [length, kind] = [view.getUint32(at), String.fromCharCode(...bytes.subarray(at + 4, at + 8))];
        if (kind === 'pHYs' && bytes[at + 16] === 1) return size(w, h, view.getUint32(at + 8) * 0.0254, view.getUint32(at + 12) * 0.0254) ?? size(w, h);
        if (kind === 'IDAT') break;
        at += 12 + length;
      }
      return size(w, h);
    }
    if (blob.type === 'image/jpeg') {
      let dense: [number, number] = [96, 96];
      for (let at = 2; at + 18 <= bytes.length && bytes[at] === 0xff;) {
        const kind = bytes[at + 1]!;
        if (kind === 0xe0 && bytes[at + 4] === 0x4a && bytes[at + 11]) {
          const unit = bytes[at + 11] === 2 ? 2.54 : 1;
          dense = [view.getUint16(at + 12) * unit || 96, view.getUint16(at + 14) * unit || 96];
        }
        // The frame's header: C0 to CF, without the three that are tables.
        if (kind >= 0xc0 && kind <= 0xcf && kind !== 0xc4 && kind !== 0xc8 && kind !== 0xcc) return size(view.getUint16(at + 7), view.getUint16(at + 5), ...dense);
        at += 2 + view.getUint16(at + 2);
      }
    }
  } catch { /* cut off: no size */ }
  return undefined;
}

/** "rect(top, right, bottom, left)" as lengths; undefined when nothing is cut. */
export function clipOf(value: string | undefined): [number, number, number, number] | undefined {
  const inner = /^rect\(([^()]{1,200})\)$/.exec(value?.trim() ?? '')?.[1];
  const sides = inner?.trim().split(/[\s,]+/).map((one) => points(one) ?? 0);
  return sides?.length === 4 && sides.some((one) => Math.abs(one) > 0.05) ? sides as [number, number, number, number] : undefined;
}

export function cropOf(sides: [number, number, number, number], size: Size | undefined): Crop {
  if (!size) return NO_CROP;
  const [top, right, bottom, left] = [sides[0] / size.h, sides[1] / size.w, sides[2] / size.h, sides[3] / size.w];
  // Nothing of it would be left: the picture was changed after it was cut.
  return left + right > 0.99 || top + bottom > 0.99 ? NO_CROP : { left, top, right, bottom };
}
