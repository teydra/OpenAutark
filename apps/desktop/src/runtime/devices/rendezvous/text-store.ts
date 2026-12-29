// Where texts wait for a device that no link reaches (29.12.2026, texts.ts), so that they outlive the app.
//   kvTexts(db, clock)     // a company: its database, kv 'text.out'
//   fileTexts(file)        // My ID: one file, since a person has no database; one Texts per file
// Owns: these two stores. Never: the order, or what a text says (texts.ts).

import fs from 'node:fs';
import type { Plain } from '../../../shared/link/find/messages.ts';
import type { Clock } from '../../contracts.ts';
import type { Db } from '../../db/database.ts';
import { KvRepo } from '../../store/kv.ts';

const OUT = 'text.out';

export interface Waiting { id: string; msg: Plain }
export interface TextStore {
  /** Those whose key begins with `prefix`, by key. */
  list(prefix: string): Array<{ key: string; value: Waiting }>;
  /** Throws if it could not be kept. */
  set(key: string, value: Waiting): void;
  /** False: it was not there. */
  delete(key: string): boolean;
}

export function kvTexts(db: Db, clock: Clock): TextStore {
  const kv = new KvRepo(db);
  return {
    list: (prefix) => kv.list<Waiting>(OUT, prefix),
    set: (key, value) => kv.set(OUT, key, value, clock.now()),
    delete: (key) => kv.delete(OUT, key),
  };
}

export function fileTexts(file: string): TextStore {
  let held: Map<string, Waiting> | undefined;
  const read = (): Map<string, Waiting> => {
    if (held) return held;
    let text: string;
    try { text = fs.readFileSync(file, 'utf8'); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return held = new Map();
      throw error; // a scanner may hold it: writing now would lose what waits in it
    }
    try { held = new Map(Object.entries(JSON.parse(text) as Record<string, Waiting>)); } catch {
      fs.renameSync(file, `${file}.unreadable`);
      held = new Map();
    }
    return held;
  };
  const write = (next: Map<string, Waiting>): void => {
    const part = `${file}.${process.pid}`;
    fs.writeFileSync(part, JSON.stringify(Object.fromEntries(next)), { mode: 0o600 });
    fs.renameSync(part, file);
    held = next;
  };
  return {
    list: (prefix) => [...read()].filter(([key]) => key.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, value]) => ({ key, value })),
    set: (key, value) => write(new Map(read()).set(key, value)),
    delete: (key) => {
      const next = new Map(read());
      if (!next.delete(key)) return false;
      write(next);
      return true;
    },
  };
}
