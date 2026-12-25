// All examples are made here: two landscape scans, small pattern blocks, a coded grid and a striped preview.
// Owns: picture fixtures shared by the reader tests and browser. Never: reads a camera roll.
type Bytes = Uint8Array<ArrayBuffer>;
export interface Sheet { tags: Record<number, number | number[]>; blocks: Bytes[] }

export function tiff(pages: Sheet[], little = true) {
  const capacity = pages.reduce((n, p) => n + p.blocks.reduce((sum, b) => sum + b.length, 0) + 4096, 8);
  const bytes = new Uint8Array(capacity);
  const view = new DataView(bytes.buffer);
  const word = (at: number, n: number) => view.setUint16(at, n, little);
  const long = (at: number, n: number) => view.setUint32(at, n, little);
  word(0, little ? 0x4949 : 0x4d4d);
  word(2, 42);
  let link = 4, end = 8;
  for (const { tags, blocks } of pages) {
    long(link, end);
    const tiled = 322 in tags;
    const offsets: number[] = [];
    let at = end + 2;
    word(end, Object.keys(tags).length + 2);
    link = at + (Object.keys(tags).length + 2) * 12;
    end = link + 4;
    for (const b of blocks) {
      offsets.push(end);
      bytes.set(b, end);
      end += b.length + (b.length & 1);
    }
    const all = { ...tags, [tiled ? 324 : 273]: offsets, [tiled ? 325 : 279]: blocks.map((b) => b.length) };
    for (const [key, numbers] of Object.entries(all)) {
      const values = typeof numbers === 'number' ? [numbers] : numbers;
      const small = ![256, 257, 273, 278, 279, 292, 324, 325].includes(+key);
      const step = small ? 2 : 4;
      word(at, +key); word(at + 2, small ? 3 : 4); long(at + 4, values.length);
      const outside = values.length * step > 4;
      const target = outside ? end : at + 8;
      if (outside) { long(at + 8, end); end += values.length * step; }
      values.forEach((v, i) => (small ? word : long)(target + i * step, v));
      at += 12;
    }
  }
  return bytes.slice(0, end);
}

function landscape(night: boolean): Sheet {
  const w = 480, h = 352;
  const data = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const t = y / h;
    let color = night ? [24 + 70 * t, 34 + 70 * t, 80 + 70 * t] : [246, 139 + 150 * t, 103 + 130 * t];
    if ((x - 314) ** 2 + (y - 115) ** 2 < 54 ** 2) color = [255, 246, 195];
    if (night && ((x * 83 + y * 31 + 1) % 941 === 0)) color = [234, 237, 255];
    if (y > 103 + 0.63 * Math.abs(x - 137) || y > 172 + 0.46 * Math.abs(x - 416)) color = night ? [41, 58, 95] : [188, 80, 78];
    if (y > 203 + 45 * Math.sin(x / 77)) color = night ? [24, 40, 66] : [113, 56, 76];
    if (y > 244) color = night ? [50, 75, 120] : [230, 129, 98];
    if (y > 244 && Math.abs(x - 314 + 12 * Math.sin(y)) < y / 3 - 63 && y % 7 < 2) color = [255, 221, 175];
    if (y > 262 + 0.63 * Math.min(x, w - x)) color = [24, 35, 54];
    data.set(color, (y * w + x) * 3);
  }
  return { tags: { 256: w, 257: h, 258: [8, 8, 8], 259: 1, 262: 2, 277: 3 }, blocks: [data] };
}

const u = (v: number) => [v >> 8 & 255, v & 255];
const long = (v: number) => [...u(v >> 16), ...u(v)];
const name = (s: string) => [...s].map((c) => c.charCodeAt(0));
const box = (type: string, ...data: number[]) => [...long(data.length + 8), ...name(type), ...data];

// Baseline JPEG, one component. Each constant 8x8 block uses a difference of +32 or -32, then end of block.
export function thumbnail() {
  const segment = (tag: number, ...data: number[]) => [255, tag, ...u(2 + data.length), ...data];
  const counts = [1, ...Array(15).fill(0)];
  return new Uint8Array([255, 216, ...segment(219, 0, ...Array(64).fill(16)),
    ...segment(192, 8, ...u(64), ...u(96), 1, 1, 17, 0),
    ...segment(196, 0, ...counts, 6, 16, ...counts, 0),
    ...segment(218, 1, 1, 0, 0, 63, 0),
    ...Array.from({ length: 96 }, (_, i) => (i + Math.floor(i / 12)) % 2 ? 62 : 64), 255, 217]);
}

export function heif(protectedItem = false) {
  const items = [[0, 0, 0, 1, ...u(60), ...u(22)], [0, 0, 0, 1, 38], [0, 0, 0, 1, 38], [...thumbnail()]];
  const full = long(0);
  let offset = 0;
  const locations = items.flatMap((data, i) => {
    const at = offset; offset += data.length;
    return [...u(i + 1), ...u(1), ...u(0), ...u(1), ...long(at), ...long(data.length)];
  });
  const types = ['grid', 'hvc1', 'hvc1', 'jpeg'];
  const info = types.flatMap((type, i) => box('infe', 2, 0, 0, 0, ...u(i + 1), ...u(!i && protectedItem ? 1 : 0), ...name(type), 0));
  const props = box('ipco', ...box('ispe', ...full, ...long(32), ...long(24)),
    ...box('hvcC', 1, 1, 96, 0, 0, 0, 176, 0, 0, 0, 0, 0, 93, ...Array(10).fill(0)),
    ...box('clap', ...[56, 1, 20, 1, 0, 1, 1, 1].flatMap(long)), ...box('irot', 1), ...box('imir', 1));
  const associations = box('ipma', ...full, ...long(3), ...u(1), 3, 3, 4, 5, ...u(2), 2, 1, 2, ...u(3), 2, 1, 2);
  return new Uint8Array([...box('ftyp', ...name('heic'), ...full, ...name('mif1')),
    ...box('meta', ...full, ...box('pitm', ...full, ...u(1)), ...box('iinf', ...full, ...u(4), ...info),
      ...box('iloc', 1, 0, 0, 0, 68, 0, ...u(4), ...locations), ...box('iprp', ...props, ...associations),
      ...box('iref', ...full, ...box('dimg', ...[1, 2, 2, 3].flatMap(u)), ...box('thmb', ...[4, 1, 1].flatMap(u))),
      ...box('idat', ...items.flat()))]);
}

export function files() {
  return [
    { name: 'Dusk and moonlight.tiff', mime: 'image/tiff', bytes: tiff([landscape(false), landscape(true)]) },
    { name: 'Small preview.heic', mime: 'image/heic', bytes: heif() },
    { name: 'Incomplete.tif', mime: 'image/tiff', bytes: new Uint8Array([73, 73, 42, 0, 8, 0, 0, 0]) },
    { name: 'Blocks.tif', mime: 'image/tiff', bytes: tiff([{ tags: { 256: 96, 257: 64, 258: 8, 259: 7, 262: 1, 274: 6 }, blocks: [thumbnail()] }]) },
    { name: 'A JPEG by another name.heic', mime: 'image/heic', bytes: thumbnail() },
  ];
}
