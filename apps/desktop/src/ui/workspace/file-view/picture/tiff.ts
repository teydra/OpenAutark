// Classic TIFF: one directory per page, including the location of each independently compressed strip or tile.
// Owns: directory validation, page geometry and the optional JPEG thumbnail in an Exif directory.
// Never: expands pixel data, follows external pointers or trusts a count until it fits.
import { check, part, size, type Bytes, type Size } from './bounds.ts';

export interface Scan extends Size {
  little: boolean; bits: number; samples: number; planes: number; photo: number; orientation: number;
  compression: number; reverse: boolean; predictor: boolean; fax2d: boolean; associated: boolean;
  palette: number[]; across: number; down: number; tile: Size; tiled: boolean;
  blocks: Bytes[]; tables?: Bytes;
}

function directories(bytes: Bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const little = bytes[0] === 73;
  const word = (at: number) => view.getUint16(at, little);
  const long = (at: number) => view.getUint32(at, little);
  check(bytes.length >= 8 && word(0) === (little ? 0x4949 : 0x4d4d) && word(2) === 42);
  let next = long(4);
  const seen = new Set<number>();
  let left = 500_000;
  function read() {
    check(next && !seen.has(next));
    seen.add(next);
    check(next + 2 <= bytes.length);
    const count = word(next);
    const start = next + 2;
    check(count <= 2048 && start + 12 * count + 4 <= bytes.length);
    const entries = new Map<number, number>();
    for (let at = start; at < start + count * 12; at += 12) entries.set(word(at), at);
    next = long(start + count * 12);
    function values(tag: number, max = 1): number[] {
      const at = entries.get(tag);
      if (at === undefined) return [];
      const type = word(at + 2);
      const n = long(at + 4);
      const step = type === 3 ? 2 : type === 4 ? 4 : 1;
      check([1, 3, 4, 7].includes(type) && n <= max && (left -= n) >= 0);
      const offset = n * step <= 4 ? at + 8 : long(at + 8);
      check(offset + n * step <= bytes.length);
      const get = step === 1 ? (i: number) => bytes[i] : step === 2 ? word : long;
      return Array.from({ length: n }, (_, i) => get(offset + i * step));
    }
    const tag = (id: number, fallback = 0) => values(id)[0] ?? fallback;
    return { tag, values };
  }
  return { little, read, more: () => next !== 0 };
}

export function exifPreview(bytes: Bytes): Bytes | undefined {
  const dirs = directories(bytes);
  dirs.read();
  if (!dirs.more()) return;
  const { tag } = dirs.read();
  const length = tag(514);
  if (length && length <= 4_000_000) return part(bytes, tag(513), length);
}

export function scans(bytes: Bytes): Scan[] {
  const dirs = directories(bytes);
  const pages: Scan[] = [];
  let work = 0, blocksLeft = 100_000;
  do {
    check(pages.length < 200, 'There are too many pages to show here.');
    const { values, tag } = dirs.read();
    const { width, height } = size(tag(256), tag(257));
    const samples = tag(277, 1);
    const depths = values(258, 5);
    const bits = depths[0] ?? 1;
    const compression = tag(259, 1);
    const jpeg = compression === 7;
    const fax = [2, 3, 4].includes(compression);
    const photo = tag(262, samples >= 3 ? 2 : 0);
    const predictor = tag(317, 1);
    const planar = tag(284, 1);
    const planes = planar === 2 ? samples : 1;
    const orientation = tag(274, 1);
    const colors = photo === 2 || photo === 6 ? 3 : photo === 5 ? 4 : 1;
    const palette = photo === 3 ? values(320, 3 * 65536) : [];
    check(orientation >= 1 && orientation <= 8 && (planar === 1 || planar === 2));
    check([1, 2, 4, 8, 16].includes(bits) && depths.every((d) => d === bits)
      && samples >= colors && samples <= colors + 1 && values(339, 5).every((v) => v === 1)
      && ([0, 1, 2, 3, 5].includes(photo) || (jpeg && photo === 6))
      && (photo !== 3 || palette.length === 3 * (1 << bits))
      && (predictor === 1 || predictor === 2), 'This way of storing colours is not supported.');
    const faxOptions = tag(292);
    check((fax && bits === 1 && samples === 1 && !(faxOptions & 2) && !(tag(293) & 2))
      || (jpeg && planes === 1 && bits === 8)
      || [1, 5, 8, 32946, 32773].includes(compression), 'This way of storing the picture is not supported.');

    const tiled = tag(322) !== 0;
    const tile = tiled ? size(tag(322), tag(323)) : size(width, Math.min(height, tag(278, height)));
    const across = Math.ceil(width / tile.width), down = Math.ceil(height / tile.height);
    const count = across * down * planes;
    check((blocksLeft -= count) >= 0 && (work += across * down * tile.width * tile.height) <= 500_000_000,
      'The scans are too large to show here.');
    const offsets = values(tiled ? 324 : 273, count);
    const lengths = values(tiled ? 325 : 279, count);
    check(offsets.length === count && lengths.length === count);
    const blocks = offsets.map((start, i) => part(bytes, start, lengths[i]));
    const tables = jpeg ? values(347, 65536) : [];
    pages.push({ width, height, samples, bits, compression, photo, orientation, planes, palette,
      little: dirs.little, reverse: tag(266, 1) === 2, predictor: predictor === 2,
      fax2d: !!(faxOptions & 1), associated: values(338, 5)[0] === 1, across, down, tile, tiled,
      blocks, tables: tables.length ? new Uint8Array(tables) : undefined });
  } while (dirs.more());
  return pages;
}
