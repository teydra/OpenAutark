// Word, Excel, PowerPoint and saved Outlook messages used the same little disk in a file (MS-CFB).
// Walk only linked entries, never leftovers of a deleted stream. Each sector belongs to at most one chain.
// Owns: the directory tree and the two sizes of sector, including FATs spanning multiple DIFAT sectors.
// Never: follows a repeated link, or allocates on the strength of a size in a directory entry alone.

import { check, large, part, u16, u32, wide, type Bytes } from './binary.ts';

const END = 0xfffffffe;
const NONE = 0xffffffff;
const LIMIT = 96 * 1024 * 1024;

export interface Storage {
  folders: Map<string, Storage>;
  streams: Map<string, Bytes>;
}

export const signature = [208, 207, 17, 224, 161, 177, 26, 225];
export const emptyStorage = (): Storage => ({ folders: new Map(), streams: new Map() });

/** Names compare without case. Keep their spelling for an attached message saved on its own. */
export function stream(folder: Storage, name: string): Bytes | undefined {
  const match = folder.streams.get(name);
  if (match) return match;
  const key = name.toUpperCase();
  for (const [other, value] of folder.streams) if (other.toUpperCase() === key) return value;
  return undefined;
}

function disk(file: Bytes, size: number) {
  const count = Math.floor(file.length / size) - 1;
  const used = new Uint8Array(count);
  const sector = (id: number) => {
    check(id < count && !used[id]);
    used[id] = 1;
    return part(file, (id + 1) * size, size);
  };
  const per = size / 4;
  const number = u32(file, 44);
  const extra = u32(file, 72);
  check(number > 0 && number + extra <= count);
  const fat: Bytes[] = [];
  let list = part(file, 76, 109 * 4);
  let link = u32(file, 68);
  for (let i = 0; i <= extra; i++) {
    if (i) {
      const next = sector(link);
      list = next.subarray(0, size - 4);
      link = u32(next, size - 4);
    }
    for (let p = 0; p < list.length && fat.length < number; p += 4) {
      const id = u32(list, p);
      if (id !== NONE) fat.push(sector(id));
    }
  }
  check(fat.length === number);

  return (first: number, length?: number): Bytes => {
    if (length === 0) return new Uint8Array();
    const pieces: Bytes[] = [];
    let id = first;
    while (id !== END) {
      pieces.push(sector(id));
      if (length === undefined && pieces.length * size > 128 * 65536) large();
      check(id < fat.length * per);
      id = u32(fat[Math.floor(id / per)], (id % per) * 4);
    }
    const bytes = length ?? pieces.length * size;
    check(Math.ceil(bytes / size) === pieces.length);
    const out = new Uint8Array(bytes);
    for (let i = 0; i < pieces.length; i++) out.set(pieces[i].subarray(0, bytes - i * size), i * size);
    return out;
  };
}

export function compound(file: Bytes): Storage {
  if (file.length > LIMIT) large();
  check(signature.every((value, i) => file[i] === value));
  const size = 2 ** u16(file, 30);
  check((size === 512 || size === 4096) && file.length >= size * 2 && u16(file, 32) === 6 && u32(file, 56) === 4096);
  const chain = disk(file, size);
  const directory = chain(u32(file, 48));
  check(directory[66] === 5);
  const sizeOf = (entry: Bytes) => {
    if (size === 4096 && u32(entry, 124) !== 0) large();
    return u32(entry, 120);
  };
  const small = chain(u32(directory, 116), sizeOf(directory));
  const links = chain(u32(file, 60), u32(file, 64) * size);
  const used = new Uint8Array(Math.ceil(small.length / 64));
  const read = (entry: Bytes) => {
    const bytes = sizeOf(entry);
    let id = u32(entry, 116);
    if (bytes >= 4096) return chain(id, bytes);
    const out = new Uint8Array(bytes);
    for (let p = 0; p < bytes; p += 64) {
      check(id < used.length && !used[id]);
      used[id] = 1;
      out.set(part(small, id * 64, Math.min(64, bytes - p)), p);
      id = u32(links, id * 4);
    }
    check(!bytes || id === END);
    return out;
  };

  const root = emptyStorage();
  const seen = new Set([0]);
  const todo = [{ parent: root, id: u32(directory, 76), depth: 0 }];
  while (todo.length) {
    const { parent, id, depth } = todo.pop()!;
    if (id === NONE) continue;
    check(!seen.has(id));
    seen.add(id);
    if (depth > 32) large();
    const entry = part(directory, id * 128, 128);
    const len = u16(entry, 64);
    check(len >= 4 && len <= 64 && !(len % 2));
    const name = wide(entry.subarray(0, len - 2));
    if (entry[66] === 1) {
      const child = emptyStorage();
      parent.folders.set(name, child);
      todo.push({ parent: child, id: u32(entry, 76), depth: depth + 1 });
    } else {
      check(entry[66] === 2);
      parent.streams.set(name, read(entry));
    }
    for (const p of [68, 72]) todo.push({ parent, id: u32(entry, p), depth });
  }
  return root;
}
