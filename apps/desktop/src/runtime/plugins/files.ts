// The files of one plugin's folder, as its page names them (an address in HTML, CSS, a script or plugin.json): where an
// address points, and the bytes behind it. Two locks stand between an address and the disk: the path is counted out in
// names first, so `..`, a drive, `file:` and their encoded forms never leave the folder on paper, and then the real path
// of what is there (links and junctions followed) has to lie in the folder's real path, so a link in it leads nowhere else.
// Everything built into one page shares one allowance (MAX_DOCUMENT_BYTES).
// Owns: this resolving, reading, the text and data: forms of a file and that allowance. Never: writes, or reads anything
// outside the folder it was made for.

import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { mimeForPath, sniffMime } from '../../shared/files/mime.ts';

/** What one built page may weigh in total. */
export const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;
/** What may be read for it, as a multiple of that: a file that turns out not to fit was read too, and so was one named in two ways. */
const READ_TIMES = 3;
/** No disk holds a longer path. */
const MAX_NAME = 4096;

export type Target =
  | { kind: 'keep' } // nothing to load from the folder: data:, #part, mailto: …
  | { kind: 'web'; url: string }
  | { kind: 'outside' }
  | { kind: 'file'; name: string; part: string };

export type FileRead = { bytes: Buffer } | { why: 'missing' | 'outside' | 'too-big' | 'unreadable' };

const OTHER_TYPES: Record<string, string> = {
  '.otf': 'font/otf', '.eot': 'application/vnd.ms-fontobject', '.avif': 'image/avif', '.bmp': 'image/bmp', '.jfif': 'image/jpeg',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.flac': 'audio/flac',
};

/** True when `file` is `folder` itself or lies in it (both real paths). */
export function within(folder: string, file: string): boolean {
  const relative = path.relative(folder, file);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

/** A path in the folder from its parts, `/` between the names; undefined when it leaves the folder. */
function count(parts: readonly string[]): string | undefined {
  const names: string[] = [];
  for (const part of parts) {
    if (part === '' || part === '.') continue;
    if (part !== '..') names.push(part);
    else if (names.pop() === undefined) return undefined;
  }
  return names.join('/');
}

/** The folder part of a path in the plugin ('' = the plugin's folder). */
export const folderOf = (name: string): string => (name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : '');

/**
 * Where the address `ref` points when it stands in a file of the folder `from`. `root` is what an address starting with `/`
 * counts from: the page's own folder, since a build writes `/assets/x.js` for the place it will be served at.
 */
export function targetOf(ref: string, from: string, root: string): Target {
  const address = ref.trim().replace(/[\t\r\n]/g, '');
  if (address === '' || address.startsWith('#') || address.startsWith('?')) return { kind: 'keep' };
  if (/^[\\/]{2}/.test(address)) return { kind: 'web', url: `https:${address.replace(/\\/g, '/')}` };
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(address)?.[1].toLowerCase();
  if (scheme === 'http' || scheme === 'https') return { kind: 'web', url: address };
  if (scheme === 'file' || scheme?.length === 1) return { kind: 'outside' }; // file:… and C:\…
  if (scheme) return { kind: 'keep' };
  const [, bare, part] = /^([^?#]*)(?:\?[^#]*)?(#.*)?$/s.exec(address) ?? [];
  let plain = bare ?? '';
  try { plain = decodeURIComponent(plain); } catch { /* a name with a bare % in it: as it is written */ }
  if (plain.includes('\0')) return { kind: 'outside' };
  const parts = plain.split(/[\\/]/);
  const name = count([...(/^[\\/]/.test(plain) ? root : from).split('/'), ...parts]);
  if (name === undefined) return { kind: 'outside' };
  return { kind: 'file', name, part: part ?? '' };
}

/** A file's text: UTF-8, UTF-16 with its mark (what a Windows shell writes), else the old Western encoding. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}

/** What a file weighs as a data: address, known before it is made. */
export const dataSize = (bytes: Uint8Array): number => Math.ceil(bytes.length / 3) * 4 + 40;

/** A file as a data: address. */
export function dataAddress(name: string, bytes: Uint8Array): string {
  const ending = path.posix.extname(name).toLowerCase();
  const named = OTHER_TYPES[ending] ?? mimeForPath(name).split(';')[0];
  const type = named === 'application/octet-stream' ? sniffMime(bytes) : named;
  return `data:${type};base64,${Buffer.from(bytes).toString('base64')}`;
}

export class PluginFiles {
  private readonly real: string;
  private readonly read = new Map<string, FileRead>();
  private left: number;
  private readable: number;

  /** `folder` exists. `allowance`: what may be built in altogether. */
  constructor(folder: string, allowance = MAX_DOCUMENT_BYTES) {
    this.real = realpathSync(folder);
    this.left = allowance;
    this.readable = allowance * READ_TIMES;
  }

  /** The bytes of a file of the folder, by its path in it. */
  bytes(name: string): FileRead {
    if (name.length > MAX_NAME) return { why: 'missing' };
    let read = this.read.get(name);
    if (!read) this.read.set(name, (read = this.load(name)));
    return read;
  }

  /** Counts `size` against what one page may weigh; false: it no longer fits and is left out. */
  take(size: number): boolean {
    if (size > this.left) return false;
    this.left -= size;
    return true;
  }

  private load(name: string): FileRead {
    try {
      const file = this.find(name);
      if (file === undefined) return { why: 'missing' };
      const real = realpathSync(file);
      if (!within(this.real, real)) return { why: 'outside' };
      const info = statSync(real);
      if (!info.isFile()) return { why: 'missing' };
      if (info.size > MAX_DOCUMENT_BYTES || info.size > this.readable) return { why: 'too-big' };
      this.readable -= info.size;
      return { bytes: readFileSync(real) };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      return { why: code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'unreadable' };
    }
  }

  /** Its path on the disk. An umlaut can be written in two ways; a folder from a Mac has the other one. */
  private find(name: string): string | undefined {
    let folder = this.real;
    for (const part of name.split('/')) {
      const direct = path.join(folder, part);
      if (/^[\x20-\x7e]*$/.test(part) || statSync(direct, { throwIfNoEntry: false })) { folder = direct; continue; }
      if (!within(this.real, realpathSync(folder))) return folder; // a link: load() refuses it by its real path
      const same = readdirSync(folder).find((item) => item.normalize('NFC') === part.normalize('NFC'));
      if (same === undefined) return undefined;
      folder = path.join(folder, same);
    }
    return folder;
  }
}
