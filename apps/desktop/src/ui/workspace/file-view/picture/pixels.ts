// Sample the page as it is expanded, not after allocating the whole page. Predictor values start again on each row.
// Owns: packed and planar samples, the horizontal predictor and conversion to a bounded RGBA bitmap.
// Never: holds the whole expanded strip in memory.
import { checkpoint, type Bytes, type Size } from './bounds.ts';
import { rowReader } from './rows.ts';
import type { Scan } from './tiff.ts';

function sampler(scan: Scan, rows: Bytes[], image: Uint8ClampedArray) {
  const { bits, photo, samples, palette, little, predictor, associated } = scan;
  const max = (1 << bits) - 1;
  const values = new Uint16Array(samples);
  const alphaIndex = photo === 2 ? 3 : photo === 5 ? 4 : 1;
  const channels = samples / rows.length;
  const factor = 255 / max;
  let previous = -1;
  return (x: number, at: number) => {
    if (x <= previous) { values.fill(0); previous = -1; }
    for (let col = predictor ? previous + 1 : x; col <= x; col++) {
      for (let c = 0; c < samples; c++) {
        const row = rows.length === 1 ? rows[0] : rows[c];
        const bit = (col * channels + c % channels) * bits;
        const i = bit >> 3;
        const n = bits === 16 ? little ? row[i] | row[i + 1] << 8 : row[i] << 8 | row[i + 1]
          : row[i] >> (8 - bits - (bit & 7));
        values[c] = (n + (predictor ? values[c] : 0)) & max;
      }
    }
    previous = x;
    const alpha = samples > alphaIndex ? values[alphaIndex] * factor : 255;
    const boost = associated && alpha ? 255 / alpha : 1;
    if (photo === 3) {
      const i = values[0], n = max + 1;
      image[at] = palette[i] / 257;
      image[at + 1] = palette[n + i] / 257;
      image[at + 2] = palette[2 * n + i] / 257;
    } else if (photo === 5) {
      const k = (max - values[3]) * factor;
      for (let c = 0; c < 3; c++) image[at + c] = (1 - values[c] / max) * k;
    } else if (photo === 2) {
      for (let c = 0; c < 3; c++) image[at + c] = values[c] * factor * boost;
    } else {
      image[at] = image[at + 1] = image[at + 2] = (photo === 0 ? max - values[0] : values[0]) * factor * boost;
    }
    image[at + 3] = alpha;
  };
}

export async function pixels(scan: Scan, target: Size, signal: AbortSignal) {
  const { tile, across, down, width, height, planes } = scan;
  const image = new Uint8ClampedArray(target.width * target.height * 4);
  const pause = checkpoint(signal);
  const xs = Array.from({ length: target.width }, (_, x) => Math.floor((x + 0.5) * width / target.width));
  const ys = Array.from({ length: target.height }, (_, y) => Math.floor((y + 0.5) * height / target.height));
  for (let index = 0; index < across * down; index++) {
    await pause();
    const x0 = (index % across) * tile.width, y0 = Math.floor(index / across) * tile.height;
    const left = Math.max(0, Math.ceil(x0 * target.width / width - 0.5));
    let y = Math.max(0, Math.ceil(y0 * target.height / height - 0.5));
    if (!(xs[left] < x0 + tile.width && ys[y] < y0 + tile.height)) continue;
    const readers = Array.from({ length: planes }, (_, p) => rowReader(scan, scan.blocks[index + p * across * down]));
    const sample = sampler(scan, readers.map((r) => r.row), image);
    try {
      for (let line = y0; line < Math.min(y0 + tile.height, height); line++) {
        await pause();
        for (const r of readers) await r.read(r.row);
        if (line !== ys[y]) continue;
        for (let x = left; xs[x] < x0 + tile.width; x++) sample(xs[x] - x0, 4 * (y * target.width + x));
        y++;
      }
    } finally { for (const r of readers) r.close(); }
  }
  return image;
}
