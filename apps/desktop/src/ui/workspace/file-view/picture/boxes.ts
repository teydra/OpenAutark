// HEIF is a directory of numbered items. An item's extents are local to the file or to the metadata's idat.
// Owns: bounded ISO BMFF box traversal, item locations, references and property associations.
// Never: follows external data references or treats protected items as plain bytes.
import { check, part, type Bytes } from './bounds.ts';

export class Cursor {
  data: Bytes;
  at = 0;
  constructor(bytes: Bytes) { this.data = bytes; }
  take(n: number) {
    const bytes = part(this.data, this.at, n);
    this.at += n;
    return bytes;
  }
  read(n: number) {
    check(n <= 8 && this.at + n <= this.data.length);
    let value = 0;
    while (n--) value = value * 256 + this.data[this.at++];
    check(Number.isSafeInteger(value));
    return value;
  }
  name() { return String.fromCharCode(...this.take(4)); }
  full() { const v = this.read(1); this.read(3); return v; }
}

export interface Box { type: string; data: Bytes }
function boxes(c: Cursor) {
  const list: Box[] = [];
  while (c.at < c.data.length) {
    const start = c.at;
    let length = c.read(4);
    const type = c.name();
    if (length === 1) length = c.read(8);
    if (!length) length = c.data.length - start;
    check(list.length < 8192);
    list.push({ type, data: c.take(start + length - c.at) });
  }
  return list;
}

function child(items: Box[], type: string) {
  const box = items.find((b) => b.type === type);
  check(box);
  return new Cursor(box.data);
}

function locations(c: Cursor, file: Bytes, idat?: Bytes) {
  const v = c.full();
  const offset = c.read(1), base = c.read(1);
  const items = new Map<number, Bytes[]>();
  let extents = 0;
  const count = c.read(v < 2 ? 2 : 4);
  check(v <= 2 && count <= 8192);
  for (let i = 0; i < count; i++) {
    const id = c.read(v < 2 ? 2 : 4);
    const method = v ? c.read(2) & 15 : 0;
    const external = c.read(2);
    const start = c.read(base >> 4);
    const data = method === 0 ? file : method === 1 ? idat : undefined;
    const pieces: Bytes[] = [];
    const n = c.read(2);
    check((extents += n) <= 32768);
    for (let j = 0; j < n; j++) {
      if (v) c.read(base & 15);
      const at = start + c.read(offset >> 4);
      const length = c.read(offset & 15);
      if (data && !external) pieces.push(part(data, at, length || data.length - at));
    }
    items.set(id, pieces);
  }
  return items;
}

export function directory(file: Bytes) {
  const meta = child(boxes(new Cursor(file)), 'meta');
  meta.full();
  const fields = boxes(meta);
  const pitm = child(fields, 'pitm');
  const main = pitm.read(pitm.full() ? 4 : 2);
  const info = child(fields, 'iinf');
  info.read(info.full() ? 4 : 2);
  const types = new Map<number, string>();
  for (const entry of boxes(info)) {
    if (entry.type !== 'infe') continue;
    const c = new Cursor(entry.data);
    const version = c.full();
    const id = c.read(version === 3 ? 4 : 2);
    if (c.read(2)) {
      check(id !== main, 'The picture is protected.');
      continue;
    }
    if (version >= 2) types.set(id, c.name());
  }
  const locationsById = locations(child(fields, 'iloc'), file, fields.find((b) => b.type === 'idat')?.data);
  let budget = 96_000_000;
  function bytes(id: number) {
    const chunks = locationsById.get(id);
    check(types.has(id) && chunks?.length);
    const length = chunks.reduce((sum, item) => sum + item.length, 0);
    check((budget -= length) >= 0, 'The picture is too large to show here.');
    if (chunks.length === 1) return chunks[0];
    const out = new Uint8Array(length);
    let at = 0;
    for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
    return out;
  }

  const references = new Map<string, number[]>();
  const ref = fields.find((b) => b.type === 'iref');
  let limit = 65536;
  if (ref) {
    const c = new Cursor(ref.data);
    const step = c.full() ? 4 : 2;
    for (const b of boxes(c)) {
      const cursor = new Cursor(b.data);
      const from = cursor.read(step);
      const n = cursor.read(2);
      check((limit -= n) >= 0);
      references.set(b.type + from, Array.from({ length: n }, () => cursor.read(step)));
    }
  }
  const properties = new Map<number, Box[]>();
  const iprp = fields.find((b) => b.type === 'iprp');
  if (iprp) {
    const list = boxes(new Cursor(iprp.data));
    const library = boxes(child(list, 'ipco'));
    for (const item of list) {
      if (item.type !== 'ipma') continue;
      const c = new Cursor(item.data);
      const step = c.read(1) ? 4 : 2, wide = c.read(3) & 1;
      const entries = c.read(4);
      check((limit -= entries) >= 0);
      for (let i = 0; i < entries; i++) {
        const id = c.read(step);
        const props = properties.get(id) ?? [];
        const n = c.read(1);
        check((limit -= n) >= 0 && props.length + n <= 256);
        for (let j = 0; j < n; j++) {
          const index = c.read(wide ? 2 : 1) & (wide ? 32767 : 127);
          if (index && library[index - 1]) props.push(library[index - 1]);
        }
        properties.set(id, props);
      }
    }
  }
  return { main, types, bytes, refs: (id: number, kind: string) => references.get(kind + id) ?? [],
    props: (id: number) => properties.get(id) ?? [] };
}
