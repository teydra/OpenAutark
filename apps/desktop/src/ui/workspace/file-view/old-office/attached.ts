// An attached message is a directory inside the enclosing message, not bytes the file viewer can open
// or save. Give just that directory a disk of its own. Never copy sectors (or neighbouring mail) from
// the parent. The embedded property header gains the eight reserved bytes of a top-level header.
// Owns: standalone bytes for opening or saving an embedded message. Never: writes to the original.

import { check, large, type Bytes } from './binary.ts';
import { signature, type Storage } from './cfb.ts';

const END = 0xfffffffe;
const NONE = 0xffffffff;
const sectors = (n: number) => Math.ceil(n / 512);

interface Entry {
  name: string;
  type: number;
  content?: Bytes;
  left: number;
  right: number;
  child: number;
  red: boolean;
}

export function attached(folder: Storage): Bytes {
  const streams = new Map(folder.streams);
  const head = streams.get('__properties_version1.0');
  check(head && head.length >= 24);
  const padded = new Uint8Array(head.length + 8);
  padded.set(head.subarray(0, 24));
  padded.set(head.subarray(24), 32);
  streams.set('__properties_version1.0', padded);
  return packed({ streams, folders: folder.folders });
}

export function packed(folder: Storage): Bytes {
  const entries: Entry[] = [];
  let big = 0;
  let tiny = 0;
  function add(name: string, type: number, content?: Bytes): number {
    check(name.length <= 31);
    entries.push({ name, type, content, left: NONE, right: NONE, child: NONE, red: false });
    if (content) {
      if (content.length >= 4096) big += sectors(content.length);
      else tiny += Math.ceil(content.length / 64);
    }
    return entries.length - 1;
  }
  function visit(parent: number, source: Storage) {
    const ids: number[] = [];
    for (const [name, next] of source.folders) {
      const id = add(name, 1);
      ids.push(id);
      visit(id, next);
    }
    for (const [name, data] of source.streams) ids.push(add(name, 2, data));
    ids.sort((a, b) => {
      const one = entries[a].name;
      const two = entries[b].name;
      return one.length - two.length || (one.toUpperCase() < two.toUpperCase() ? -1 : 1);
    });
    function tree(start: number, end: number, depth: number): number {
      if (start === end) return NONE;
      const mid = (start + end) >> 1;
      const entry = entries[ids[mid]];
      entry.red = depth > 0 && depth === Math.floor(Math.log2(ids.length));
      entry.left = tree(start, mid, depth + 1);
      entry.right = tree(mid + 1, end, depth + 1);
      return ids[mid];
    }
    entries[parent].child = tree(0, ids.length, 0);
  }
  visit(add('Root Entry', 5), folder);
  const directory = sectors(entries.length * 128);
  const small = sectors(tiny * 64);
  const miniFat = sectors(tiny * 4);
  const base = directory + miniFat + small + big;
  let fat = 0;
  let extra = 0;
  while (fat * 128 < base + fat + extra) {
    fat = Math.ceil((base + fat + extra) / 128);
    extra = Math.max(0, Math.ceil((fat - 109) / 127));
  }
  if (base > 200_000) large();
  const bytes = new Uint8Array((1 + base + fat + extra) * 512);
  const view = new DataView(bytes.buffer);
  const word = (at: number, n: number) => view.setUint16(at, n, true);
  const put = (at: number, n: number) => view.setUint32(at, n, true);
  const pos = (id: number) => (id + 1) * 512;
  const links = pos(base);
  bytes.set(signature);
  word(24, 62); word(26, 3); word(28, 65534); word(30, 9); word(32, 6);
  put(44, fat); put(48, 0); put(56, 4096);
  put(60, miniFat ? directory : END); put(64, miniFat);
  put(68, extra ? base + fat : END); put(72, extra);
  bytes.fill(255, 76, 512);
  bytes.fill(255, links);
  bytes.fill(255, pos(directory), pos(directory + miniFat));
  for (let i = 0; i < fat; i++) {
    put(i < 109 ? 76 + i * 4 : pos(base + fat) + 4 * (i - 109 + Math.floor((i - 109) / 127)), base + i);
    put(links + (base + i) * 4, 0xfffffffd);
  }
  for (let i = 0; i < extra; i++) {
    const id = base + fat + i;
    put(pos(id) + 508, i + 1 === extra ? END : id + 1);
    put(links + id * 4, 0xfffffffc);
  }
  function chain(table: number, start: number, count: number) {
    for (let i = start; i < start + count; i++) put(table + i * 4, i === start + count - 1 ? END : i + 1);
  }
  chain(links, 0, directory);
  chain(links, directory, miniFat);
  const miniStart = directory + miniFat;
  chain(links, miniStart, small);
  let next = miniStart + small;
  let mini = 0;
  entries.forEach((entry, index) => {
    const at = 512 + index * 128;
    for (let i = 0; i < entry.name.length; i++) word(at + 2 * i, entry.name.charCodeAt(i));
    word(at + 64, (entry.name.length + 1) * 2);
    bytes[at + 66] = entry.type;
    bytes[at + 67] = entry.red ? 0 : 1;
    put(at + 68, entry.left); put(at + 72, entry.right); put(at + 76, entry.child);
    const data = entry.content;
    if (entry.type === 5) {
      bytes.set([11, 13, 2, 0, 0, 0, 0, 0, 192, 0, 0, 0, 0, 0, 0, 70], at + 80);
      put(at + 116, small ? miniStart : END);
      put(at + 120, tiny * 64);
    } else if (data) {
      put(at + 120, data.length);
      if (data.length < 4096) {
        const n = Math.ceil(data.length / 64);
        put(at + 116, n ? mini : END);
        chain(pos(directory), mini, n);
        bytes.set(data, pos(miniStart) + mini * 64);
        mini += n;
      } else {
        put(at + 116, next);
        chain(links, next, sectors(data.length));
        bytes.set(data, pos(next));
        next += sectors(data.length);
      }
    }
  });
  return bytes;
}
