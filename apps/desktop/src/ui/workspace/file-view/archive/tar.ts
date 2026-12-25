// A tar is a sequence of whole blocks. Metadata applies to the next entry, not to the folder or link it names.
// Owns: tar headers, long names and the byte limits for gzip. Never: follows links, creates files or trusts the gzip trailer for size.

import { ZIP_VIEW_LIMITS } from '../unzip.ts';
import { CannotShow } from '../view-file.ts';
import type { Archive, ArchiveItem } from './rows.ts';

const damaged = () => new CannotShow('The file is damaged.');
const large = () => new CannotShow('It is too large to unpack here.');
const utf8 = new TextDecoder();

/** Stop counting at the first excess chunk, even when the size recorded at the end is small. */
export async function gunzip(bytes: Uint8Array<ArrayBuffer>, max: number): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await stream.read();
      if (done) break;
      size += value.length;
      if (size > max) { void stream.cancel().catch(() => undefined); throw large(); }
      parts.push(value);
    }
  } catch (error) {
    throw error instanceof CannotShow ? error : damaged();
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

function field(bytes: Uint8Array, from: number, length: number): string {
  const data = bytes.subarray(from, from + length);
  const end = data.indexOf(0);
  return utf8.decode(end < 0 ? data : data.subarray(0, end));
}

function numberOf(bytes: Uint8Array, start: number, width: number): number {
  const text = field(bytes, start, width).trim();
  if (!/^[0-7]+$/.test(text)) throw damaged();
  return parseInt(text, 8);
}

interface Override { name?: string; size?: number }

/** A pax length counts bytes, including its own digits and the final newline. */
function pax(data: Uint8Array, next: Override): void {
  for (let at = 0; at < data.length;) {
    const space = data.indexOf(32, at);
    if (space <= at || space - at > 9) throw damaged();
    const length = utf8.decode(data.subarray(at, space));
    const end = at + Number(length);
    if (!/^\d+$/.test(length) || end <= space + 2 || end > data.length || data[end - 1] !== 10) throw damaged();
    const line = utf8.decode(data.subarray(space + 1, end - 1));
    if (line.startsWith('path=')) next.name = line.slice(5);
    if (line.startsWith('size=')) {
      if (!/^\d+$/.test(line.slice(5))) throw damaged();
      next.size = Number(line.slice(5));
    }
    at = end;
  }
}

export function isTar(bytes: Uint8Array): boolean {
  return bytes.length >= 512 && field(bytes, 257, 5) === 'ustar';
}

export function parseTar(bytes: Uint8Array<ArrayBuffer>): Archive {
  if (bytes.length > ZIP_VIEW_LIMITS.totalBytes) throw large();
  const items = new Map<string, ArchiveItem & { start: number }>();
  let next: Override = {};
  let count = 0;
  let skipped = 0;
  if (bytes.length < 512) throw damaged();
  for (let at = 0; at < bytes.length;) {
    const header = bytes.subarray(at, at + 512);
    if (header.length !== 512) throw damaged();
    if (header.every((n) => !n)) break;
    if (++count > ZIP_VIEW_LIMITS.files) throw new CannotShow('It holds too many files to list here.');
    let check = 0;
    for (let i = 0; i < 512; i++) check += i >= 148 && i < 156 ? 32 : header[i];
    if (check !== numberOf(header, 148, 8)) throw damaged();

    const type = field(header, 156, 1);
    const meta = ['x', 'g', 'L', 'K'].includes(type);
    const size = (!meta ? next.size : undefined) ?? numberOf(header, 124, 12);
    if (size > ZIP_VIEW_LIMITS.entryBytes) throw large();
    const start = at + 512;
    at = start + Math.ceil(size / 512) * 512;
    if (at > bytes.length) throw damaged();
    if (meta) {
      if (size > 64 * 1024) throw large();
      if (type === 'x') pax(bytes.subarray(start, start + size), next);
      if (type === 'L') next.name = field(bytes, start, size);
      continue;
    }

    // GNU's old header puts timestamps here instead of a ustar prefix.
    const prefix = field(header, 257, 6) === 'ustar' ? field(header, 345, 155) : '';
    const raw = next.name ?? ((prefix ? prefix + '/' : '') + field(header, 0, 100));
    next = {};
    if (!['', '0', '5', '7'].includes(type)) { skipped++; continue; }
    const parts = raw.split('/').filter((p) => p && p !== '.');
    if (!parts.length) continue;
    if (parts.length > 128 || raw.length > 4096) throw large();
    const folder = type === '5' || raw.endsWith('/');
    const name = parts.join('/') + (folder ? '/' : '');
    if (items.has(name)) skipped++;
    items.set(name, { name, folder, size, start });
  }
  return {
    items, skipped,
    async read(path) {
      const item = items.get(path);
      return item && !item.folder ? bytes.subarray(item.start, item.start + item.size) : undefined;
    },
  };
}
