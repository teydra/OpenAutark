// What a plugin's code is at this moment, as two hashes over its folder.
// `mark` is over the name and the bytes of every file in it, whatever its kind and wherever it lies (node_modules and .git
// too): code can load or start any of them, so the person's yes in Secure mode is to all of them. Nothing outside the
// folder is in it: code that loads a file from elsewhere on the PC is as safe as that place. A link that leads out of the
// folder, a file with a second name on the disk (a hard link: written under the other name, it changes here and nothing in
// the folder tells), a file that cannot be read and a folder past the limits make it `unsure`, and an unsure folder gets no
// yes. A second name given later is met at the next look; one comes before every start.
// A folder that cannot be listed, or a PC with too many files open, says nothing about the code: that is an error, not "none".
// `run` is over what Node loads (scripts, programs, a JSON file that a script imports): a change of it needs a new
// process. Other files are left out of it, because a plugin that keeps a list or a log in its own folder would otherwise
// start itself anew with every line it writes.
// Owns: the walk, the two hashes, which file is the plugin's code and how a change is told. Never: keeps a hash or decides who may run.

import { createHash, type Hash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { isMissing } from './folder.ts';

export interface CodeFiles {
  /** Its code, by its name in the folder: plugin.ts, else plugin.js. */
  file: string;
  mark: string;
  run: string;
  /** Why `mark` does not stand for all that could run, for the person. */
  unsure?: string;
  /** Each file by its name, to say later which one changed; not kept for a folder with very many. It decides nothing. */
  each?: ReadonlyMap<string, { what: string; runs: boolean }>;
}

export interface CodeLimits { files: number; bytes: number }
const LIMITS: CodeLimits = { files: 20_000, bytes: 400 * 1024 * 1024 };
const AT_ONCE = 16;
const MAX_EACH = 5000;
/** A larger file is read in pieces. */
const WHOLE = 4 * 1024 * 1024;

const SCRIPT = /\.[cm]?[jt]sx?$/i;
const LOADED = /\.(?:[cm]?[jt]sx?|node|wasm)$/i;
const JSON_IMPORT = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*(['"`])([^'"`\n]{1,300}\.json)\1/gi;

/** Whether a change of the file at `parts` (below the plugin's folder) can change `run`. */
export const canRun = (parts: readonly string[]): boolean => {
  const name = parts.at(-1) ?? '';
  return LOADED.test(name) || /\.json$/i.test(name) || !path.extname(name); // no ending: maybe a folder with scripts in it
};

interface Found { rel: string; at: string; size: number; mtimeMs: number; link?: string }

/** Too many files are open in Autark: no fault of the one that was to be read. */
const isFull = (error: unknown): boolean => ['EMFILE', 'ENFILE'].includes((error as NodeJS.ErrnoException | undefined)?.code ?? '');

/** The folder's code as it is now; undefined: there is none, or the folder is gone. Throws when it cannot be read. */
export async function readCode(folder: string, limits: CodeLimits = LIMITS): Promise<CodeFiles | undefined> {
  const names = await readdir(folder, { withFileTypes: true }).catch((error: unknown) => {
    if (isMissing(error)) return [];
    throw error;
  });
  const named = (name: string): string | undefined => names.find((entry) => entry.isFile() && entry.name.toLowerCase() === name)?.name;
  const file = named('plugin.ts') ?? named('plugin.js');
  if (file === undefined) return undefined;

  let unsure: string | undefined;
  const doubt = (text: string): void => { unsure ??= text; };
  const found = await walk(folder, limits, doubt);
  const each: string[] = new Array(found.length);
  const imported = new Set<string>();
  let bytes = 0;
  let next = 0;
  const worker = async (): Promise<void> => {
    for (let index = next++; index < found.length; index = next++) {
      const one = found[index];
      let what: string;
      if (one.link !== undefined) what = `link ${one.link}`;
      else if ((bytes += one.size) > limits.bytes) {
        doubt('it holds too much to check every file. Keep large files outside of it.');
        what = `large ${one.size} ${one.mtimeMs}`;
      } else {
        try {
          what = await digest(one, imported);
        } catch (error) {
          if (isFull(error)) throw error;
          doubt(`${one.rel} cannot be read.`);
          what = `unread ${one.size} ${one.mtimeMs}`;
        }
      }
      each[index] = what;
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));

  const mark = createHash('sha256');
  const run = createHash('sha256').update(`${file}\n`);
  const known = new Map<string, { what: string; runs: boolean }>();
  found.forEach((one, index) => {
    const line = `${JSON.stringify(one.rel)} ${each[index]}\n`;
    const runs = loads(one, imported);
    mark.update(line);
    if (runs) run.update(line);
    if (found.length <= MAX_EACH) known.set(one.rel, { what: each[index], runs });
  });
  return { file, mark: short(mark), run: short(run), ...(unsure === undefined ? {} : { unsure }), ...(known.size ? { each: known } : {}) };
}

export interface ChangedFile { name: string; how: 'changed' | 'is new' | 'is gone'; runs: boolean }

/** One file that differs between two looks, one that Node loads before any other; undefined: none, or it is not known. */
export function changedFile(before: CodeFiles | undefined, now: CodeFiles): ChangedFile | undefined {
  if (!before?.each || !now.each) return undefined;
  let other: ChangedFile | undefined;
  for (const name of new Set([...now.each.keys(), ...before.each.keys()])) {
    const [then, here] = [before.each.get(name), now.each.get(name)];
    if (then?.what === here?.what) continue;
    const one: ChangedFile = { name, how: !then ? 'is new' : here ? 'changed' : 'is gone', runs: (here ?? then)!.runs };
    if (one.runs) return one;
    other ??= one;
  }
  return other;
}

const short = (hash: Hash): string => hash.digest('hex');

function loads({ rel, link }: Found, imported: ReadonlySet<string>): boolean {
  if (link !== undefined || LOADED.test(rel)) return true;
  if (!/\.json$/i.test(rel)) return false;
  const name = path.posix.basename(rel).toLowerCase();
  return name === 'package.json' || rel.startsWith('node_modules/') || imported.has(name);
}

async function digest({ rel, at, size }: Found, imported: Set<string>): Promise<string> {
  const hash = createHash('sha256');
  if (size > WHOLE) {
    for await (const chunk of createReadStream(at)) hash.update(chunk as Buffer);
  } else {
    const bytes = await readFile(at);
    hash.update(bytes);
    if (SCRIPT.test(rel) && !rel.startsWith('node_modules/')) {
      for (const match of bytes.toString('utf8').matchAll(JSON_IMPORT)) imported.add(path.posix.basename(match[2]).toLowerCase());
    }
  }
  return hash.digest('hex');
}

/** Every file and link in the folder, in one order on every computer. */
async function walk(folder: string, limits: CodeLimits, doubt: (text: string) => void): Promise<Found[]> {
  const found: Found[] = [];
  const root = await realpath(folder).catch(() => folder);
  const dirs = [''];
  for (let dir = dirs.pop(); dir !== undefined; dir = dirs.pop()) {
    const entries = await readdir(path.join(folder, dir), { withFileTypes: true }).catch((error: unknown) => {
      if (!dir || isFull(error)) throw error;
      doubt(`${dir} cannot be read.`);
      return [];
    });
    for (const entry of entries) {
      const rel = dir ? `${dir}/${entry.name}` : entry.name;
      const at = path.join(folder, rel);
      if (found.length >= limits.files) {
        doubt('it holds too many files to check every one. Keep fewer in its folder.');
        return ordered(found);
      }
      const info = await lstat(at).catch(() => undefined);
      if (!info) { if (entry.isFile()) doubt(`${rel} cannot be read.`); continue; }
      if (info.isSymbolicLink()) {
        const target = await realpath(at).catch(() => undefined);
        const inside = target === undefined ? undefined : path.relative(root, target);
        if (inside === undefined || inside.startsWith('..') || path.isAbsolute(inside)) doubt(`${rel} is a link to a place outside its folder. Copy the files in instead.`);
        found.push({ rel, at, size: 0, mtimeMs: 0, link: JSON.stringify((inside ?? 'nowhere').split(path.sep).join('/')) });
      } else if (info.isDirectory()) dirs.push(rel);
      else {
        if (info.nlink > 1) doubt(`${rel} has a second name on this disk (a hard link), so it can change without a sign here. ${single(rel)}`);
        found.push({ rel, at, size: info.size, mtimeMs: info.mtimeMs });
      }
    }
  }
  return ordered(found);
}

/** Why code that had a yes waits again. `allowed`: the files as the yes was to them, when they are known. */
export function sinceYes(allowed: CodeFiles | undefined, now: CodeFiles): string {
  const one = changedFile(allowed, now);
  if (!one) return 'Its files changed since the last yes, so it waits for a new one.';
  return `${one.name} ${one.how}, so it waits for a new yes.${one.runs ? '' : ' A plugin keeps its data in autark.state or in files under autark.data.'}`;
}

/** Why code that changed right after each of so many starts is off. */
export function afterStarts(starts: number, before: CodeFiles | undefined, now: CodeFiles): string {
  const one = changedFile(before, now);
  return `Right after each of its last ${starts} starts its code changed${one ? ` (${one.name} last)` : ''}, and every change starts it anew. So it is off now. If it writes that file itself: a plugin keeps its data in autark.state or in files under autark.data. A saved change of its code starts it again.`;
}

/** How a file gets a single name: pnpm and a git clone on the same disk give theirs a second one. */
function single(rel: string): string {
  const parts = rel.split('/');
  const upTo = (name: string): string => parts.slice(0, parts.indexOf(name) + 1).join('/');
  if (parts.includes('node_modules')) return `Delete ${upTo('node_modules')} and install with npm.`;
  return parts.includes('.git') ? `Delete ${upTo('.git')}, or clone with --no-hardlinks.` : 'Put a copy of the file in its place.';
}

const ordered = (found: Found[]): Found[] => found.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
