// A folder in a linked phone's shared storage as a source of the folder sync (source.ts), through the Autark app on it: no ADB.
// Each call is one step on the phone (apps/android …/phoneuse/FolderFiles.java), whose checks and moves keep the same promises
// as disk.ts; which names travel and where things are set aside is decided here, once for all systems (source.ts).
// A phone that is away, has not allowed synced folders or lost its storage permission makes the folder rest (mark); every other
// step throws then, and the engine looks again later. The phone does not tell of changes: the regular looks find them.
// One changed file means the whole list once more, some 70 bytes a file: with 10,000 pictures and an app that writes among
// them every minute that can be a gigabyte a day. So the way there (Way) counts it, and has a say before the next one.
// Owns: these steps. Never: asks for the permission again – the set-up does (service.ts), once.

import { WorkforceError } from '../../../shared/errors.ts';
import { MAX_FILES } from '../files/index.ts';
import { errorText } from '../basics.ts';
import { OWN, WHY, asidePath, overdue, sift, travels, type Entry, type Kind, type Listing, type Source } from './source.ts';

/** One step on the phone, with the time it may take. */
export type PhoneStep = (args: Record<string, unknown>, limitMs: number) => Promise<unknown>;

/** What a list costs on the way to the phone (allowance.ts). */
export interface Way { room(bytes: number): boolean; carried(bytes: number): void }

const STEP_MS = 60_000;
/** A step that reads a whole file. */
const LONG_MS = 10 * 60_000;
/** The most bytes of one append (FileTransfer.CHUNK). */
const CHUNK = 384 * 1024;
const FOLDERS = 200;
const KINDS: Readonly<Record<string, Kind>> = { d: 'dir', f: 'file', l: 'link', o: 'other' };

/** An entry on the wire: the folder's place in the question, its name, its kind, size, time of change, and of any change (0: not known). */
type Row = [folder: number, name: string, kind: string, size: number, at: number, changed: number];
type Answer = Record<string, unknown>;

const entryOf = (size: number, at: number, changed: number): Entry => ({ size, at, stamp: `${size}:${at}:${changed}` });
const read = (value: unknown): Entry => { const [size, at, changed] = value as number[]; return entryOf(size, at, changed); };

/** The phone is not connected now. */
export class PhoneAway extends WorkforceError { constructor(message: string) { super('unavailable', message); } }

/** Runs a step of a folder on the phone; an app from before synced folders says so in plain words. */
export async function phoneStep(step: PhoneStep, root: string, what: string, args: Answer = {}, limitMs = STEP_MS): Promise<Answer> {
  try {
    return await step({ action: 'folder', do: what, path: root, ...args }, limitMs) as Answer;
  } catch (error) {
    if (/invalid transfer id/i.test(errorText(error))) throw new Error('The Autark app on this phone does not know synced folders yet: update it first.');
    throw error;
  }
}

export function phoneSource(root: string, step: PhoneStep, way: Way): Source {
  const ask = (what: string, args?: Answer, limitMs?: number): Promise<Answer> => phoneStep(step, root, what, args, limitMs);

  /** The bytes of all lists so far. */
  let listed = 0;
  /** The entries of folders (their real paths below the root), page by page; a folder that could not be read is undefined. */
  async function entries(dirs: string[]): Promise<Array<Row[] | undefined>> {
    const out: Array<Row[] | undefined> = dirs.map(() => []);
    for (let from: Answer = { at: 0 }; from.at !== undefined;) {
      const page = await ask('list', { dirs, at: from.at, after: from.after });
      const bytes = Buffer.byteLength(JSON.stringify(page.rows));
      listed += bytes;
      way.carried(bytes);
      for (const row of page.rows as Row[]) out[row[0]]?.push(row);
      for (const index of page.unread as number[]) out[index] = undefined;
      from = { at: page.at, after: page.after };
    }
    return out;
  }
  /** The last listing with the state the phone's folder had then, and what it cost. */
  let last: { state: string; listing: Listing; bytes: number } | undefined;
  const names = async (folder: string): Promise<string[]> => ((await entries([`${OWN}/${folder}`]))[0] ?? []).map((row) => row[1]);

  return {
    async mark() {
      try {
        const { there, text } = await ask('mark');
        if (!there) return { missing: 'The folder is not there on the phone (moved or deleted).' };
        return typeof text === 'string' ? { text } : {};
      } catch (error) { return { missing: errorText(error), ...(error instanceof PhoneAway ? { away: true as const } : {}) }; }
    },
    async setMark(text) { await ask('setMark', { text }); },
    async list() {
      const { state } = await ask('state', {}, LONG_MS); // first, so what changes meanwhile shows at the next look
      if (last && last.state === state) return last.listing;
      if (!way.room(last?.bytes ?? 0)) return undefined; // the first one after a start costs an unknown amount: it goes as long as anything is left
      const before = listed;
      const out: Listing = { files: new Map(), unread: [], problems: new Map() };
      const queue = [{ rel: '', dir: '' }];
      while (queue.length) {
        const some = queue.splice(0, FOLDERS);
        const found = await entries(some.map(({ dir }) => dir));
        some.forEach(({ rel: above, dir }, index) => {
          const rows = found[index];
          if (!rows) { out.unread.push(above); return; }
          for (const { rel, name, kind, entry } of sift(above, rows.map(([, name, kind, size, at, changed]) => ({ name, kind: KINDS[kind], entry: entryOf(size, at, changed) })), out)) {
            if (kind === 'dir') queue.push({ rel, dir: dir ? `${dir}/${name}` : name }); else out.files.set(rel, entry);
          }
        });
        if (out.files.size > MAX_FILES) throw new Error(`The folder holds more than ${MAX_FILES.toLocaleString('en')} files.`);
      }
      last = typeof state === 'string' ? { state, listing: out, bytes: listed - before } : undefined;
      return out;
    },
    async hash(rel) {
      const { sha, entry, fresh } = await ask('hash', { rel }, LONG_MS);
      return typeof sha === 'string' ? { sha, entry: fresh ? { ...read(entry), stamp: '' } : read(entry) } : undefined;
    },
    async read(rel, offset) {
      const { data, size } = await ask('read', { rel, offset });
      return typeof data === 'string' ? { data, size: size as number } : undefined;
    },
    aside: (rel, why, sha) => asidePath(rel, why, sha, () => names('trash'),
      async (paths) => ((await ask('kinds', { paths })).kinds as string[]).map((kind) => KINDS[kind])),
    async put(rel, { expect, sha, at, aside, from }) {
      if (!travels(rel)) return { problem: WHY.name };
      const { done, entry, problem, later, gone } = await ask('put', { rel, expect, sha, at: Math.round(at), aside, ...(from ? { from } : {}) }, LONG_MS);
      if (done) return { done: true, ...(entry ? { entry: read(entry) } : {}) };
      if (problem) return { problem: WHY[problem as keyof typeof WHY] };
      return gone ? 'gone' : later ? 'later' : 'changed';
    },
    async back(rel, aside, sha) { await ask('back', { rel, aside, sha }, LONG_MS); },
    async held(sha, size) {
      const { held } = await ask('held', { sha, size });
      return typeof held === 'number' ? held : 'full';
    },
    async append(sha, offset, bytes) {
      for (let from = 0; from === 0 || from < bytes.length; from += CHUNK) {
        await ask('append', { sha, offset: offset + from, data: bytes.subarray(from, from + CHUNK).toString('base64') });
      }
    },
    async whole(sha) { return (await ask('whole', { sha }, LONG_MS)).whole === true; },
    async copy(rel, sha) { return (await ask('copy', { rel, sha }, LONG_MS)).whole === true; },
    async tidy(wanted) {
      const over = [...(await names('parts')).filter((sha) => !wanted.has(sha)).map((sha) => `parts/${sha}`), ...overdue(await names('trash')).map((day) => `trash/${day}`)];
      for (let from = 0; from < over.length; from += FOLDERS) await ask('drop', { paths: over.slice(from, from + FOLDERS) });
    },
    watch: () => () => {},
  };
}
