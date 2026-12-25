// A still picture is either one coded item or a grid of such items. A burst and a motion photo still have a primary item.
// Owns: HEIF primary image, tile placement, codec configuration, display transforms and optional JPEG preview.
// Never: assumes the device can decode HEVC or follows a reference to another file.
import { check, size, type Bytes, type Size } from './bounds.ts';
import { Cursor, directory, type Box } from './boxes.ts';
import { crop, layout, orient, type Layout } from './geometry.ts';
import { jpeg } from './jpeg.ts';
import { exifPreview } from './tiff.ts';

interface Tile extends Size { data: Bytes; description: Bytes }
export interface Photo extends Size {
  display: Layout; columns: number; tiles: Tile[]; still?: Blob;
}
type Directory = ReturnType<typeof directory>;

function transforms(dimensions: Size, props: Box[]) {
  let display = layout(dimensions);
  for (const { type, data } of props) {
    const c = new Cursor(data);
    if (type === 'irot') display = orient(display, [1, 8, 3, 6][c.read(1) & 3]);
    if (type === 'imir') display = orient(display, c.read(1) & 1 ? 2 : 4);
    if (type === 'clap') {
      const fraction = () => (c.read(4) | 0) / c.read(4);
      display = crop(display, fraction(), fraction(), fraction(), fraction());
    }
  }
  return display;
}

export function codec(description: Bytes) {
  check(description.length >= 23 && description[0] === 1);
  const flags = description[1];
  let compatible = 0;
  for (let i = 0; i < 32; i++) compatible += ((description[2 + (i >> 3)] >> (7 - (i & 7))) & 1) * 2 ** i;
  const constraints = Array.from(description.subarray(6, 12));
  while (constraints.at(-1) === 0) constraints.pop();
  return ['hvc1', ['', 'A', 'B', 'C'][flags >> 6] + (flags & 31), compatible.toString(16),
    (flags & 32 ? 'H' : 'L') + description[12], ...constraints.map((n) => n.toString(16).padStart(2, '0'))].join('.');
}

function tile(dir: Directory, id: number): Tile {
  check(['hvc1', 'hev1'].includes(dir.types.get(id) ?? ''), 'This device cannot open this kind of photo.');
  const props = dir.props(id);
  const extent = props.find((b) => b.type === 'ispe');
  const description = props.find((b) => b.type === 'hvcC')?.data;
  check(extent && description && description.length <= 65536);
  const c = new Cursor(extent.data);
  c.full();
  const dimensions = size(c.read(4), c.read(4));
  check(dimensions.width * dimensions.height <= 36_000_000, 'The picture is too large to show here.');
  return { ...dimensions, description, data: dir.bytes(id) };
}

function primary(dir: Directory): Photo {
  const { main, types, props } = dir;
  let dimensions: Size, columns = 1, still: Blob | undefined;
  let tiles: Tile[] = [];
  if (types.get(main) === 'grid') {
    const c = new Cursor(dir.bytes(main));
    check(c.read(1) === 0);
    const step = c.read(1) & 1 ? 4 : 2;
    const rows = c.read(1) + 1;
    columns = c.read(1) + 1;
    dimensions = size(c.read(step), c.read(step));
    const refs = dir.refs(main, 'dimg');
    check(refs.length === rows * columns && refs.length <= 1024);
    tiles = refs.map((id) => tile(dir, id));
    const { width, height } = tiles[0];
    check(tiles.every((t) => t.width === width && t.height === height)
      && Math.ceil(dimensions.width / width) === columns && Math.ceil(dimensions.height / height) === rows
      && width * height * tiles.length <= 180_000_000);
  } else if (types.get(main) === 'jpeg') {
    const frame = jpeg(dir.bytes(main));
    dimensions = size(frame.width, frame.height);
    still = frame.blob;
  } else {
    const t = tile(dir, main);
    tiles = [t];
    dimensions = size(t.width, t.height);
  }
  return { ...dimensions, columns, tiles, still, display: transforms(dimensions, props(main)) };
}

function preview(dir: Directory): Photo | undefined {
  for (const [id, type] of dir.types) {
    const isExif = type === 'Exif';
    if (isExif ? !dir.refs(id, 'cdsc').includes(dir.main) && dir.refs(id, 'cdsc').length
      : type !== 'jpeg' || !dir.refs(id, 'thmb').includes(dir.main)) continue;
    try {
      let bytes: Bytes | undefined = dir.bytes(id);
      if (isExif) {
        const c = new Cursor(bytes);
        c.take(c.read(4));
        bytes = exifPreview(bytes.subarray(c.at));
      }
      if (!bytes) continue;
      const frame = jpeg(bytes);
      const dimensions = size(frame.width, frame.height);
      return { ...dimensions, columns: 1, tiles: [], still: frame.blob, display: transforms(dimensions, dir.props(id)) };
    } catch { /* A missing preview does not spoil a full photo. */ }
  }
}

export function photo(bytes: Bytes) {
  const dir = directory(bytes);
  let full: Photo | undefined;
  try { full = primary(dir); }
  catch (error) {
    const small = preview(dir);
    if (!small) throw error;
    return { full, small };
  }
  return { full, small: preview(dir) };
}
