// What every company of this person on this PC says about the PCs beside this one (My ID, 23.12.2026), so that one process can
// answer "does this PC begin?" for all of them (alone.ts), and every window can say what it waits for. A company writes its own word
// into its own data folder while it runs. One that nobody has opened since the update has none: then its database is read, as it
// lies there. Where neither can be read it does not say, and the person is asked.
// Owns: that small file and that read. Never: what follows from it, a write into another company.

import fs from 'node:fs';
import path from 'node:path';
import { Db } from '../db/database.ts';
import { deviceRows, OWNER_REF, selfNumbers, userRows } from '../numbers/store.ts';
import { deviceEntries } from '../numbers/entries.ts';
import { DB_FILE } from '../portability/backup.ts';
import { bindingFile, LEGACY, readJson } from '../root/person.ts';
import { beforeIn, type Before } from './alone.ts';
import { plain } from './notes.ts';

const file = (folder: string) => path.join(folder, 'my-id-beside.json');

/** So long a word that others are being asked holds: whoever wrote it may have been closed over it. */
const ASKS_MS = 60_000;

/** This company's own word; undefined takes an older one away. */
export function sayBeside(folder: string, before: Before | undefined): void {
  try {
    if (before === undefined) { fs.rmSync(file(folder), { force: true }); return; }
    const text = JSON.stringify({ v: 1, ...before });
    if (fs.existsSync(file(folder)) && fs.readFileSync(file(folder), 'utf8') === text) return;
    fs.writeFileSync(`${file(folder)}.part`, text);
    fs.renameSync(`${file(folder)}.part`, file(folder));
  } catch { try { fs.rmSync(file(folder), { force: true }); } catch { /* it says the older word then, until the next change */ } }
}

export function besideIn(folder: string): Before | undefined {
  try {
    const { v, others, from, there, after, leads, unsure, asks, twin } = readJson(file(folder)) as Record<string, unknown>;
    if (v !== 1 || !Number.isSafeInteger(others) || (others as number) < 0) return undefined;
    const [first, other] = [plain(from), plain(twin)];
    return {
      others: others as number, ...(first ? { from: first } : {}), ...(there === true ? { there } : {}), ...(after === true ? { after } : {}),
      ...(leads === true ? { leads } : {}), ...(unsure === true ? { unsure } : {}),
      ...(asks === true && Math.abs(Date.now() - fs.statSync(file(folder)).mtimeMs) < ASKS_MS ? { asks } : {}), ...(other ? { twin: other } : {}),
    };
  } catch { return fs.existsSync(file(folder)) ? undefined : storedIn(folder); }
}

/** The same from the database of a company that has not said it yet. */
function storedIn(folder: string): Before | undefined {
  const at = path.join(folder, DB_FILE);
  if (!fs.existsSync(at)) return undefined;
  let db: Db | undefined;
  try {
    db = new Db(at, { readonly: true });
    const self = selfNumbers(db);
    const owner = userRows(db).find(({ ref }) => ref === OWNER_REF)?.n;
    if (!self || owner === undefined) return undefined;
    if (deviceRows(db).some(({ n, kind, removedAt }) => n === undefined && kind === 'pc' && removedAt === undefined)) return undefined; // it may be one of the person's own
    const read = db;
    return beforeIn({ self: () => self, devices: ({ withRemoved = false } = {}) => deviceEntries(read, owner, withRemoved) });
  } catch { return undefined; } finally { db?.close(); }
}

/** Whose company the folder is, as its own binding says (root/person.ts): another person's on this PC does not count.
 * Undefined: it does not say – nothing is written, or only what 0.3.61–0.3.66 wrote whoever the person was. */
export function personIn(folder: string): string | undefined {
  try {
    const { id, shown, storeId, company } = readJson(bindingFile(folder)) as Record<string, unknown>;
    if (id === LEGACY && !shown && !storeId && company === undefined) return undefined;
    const person = shown ?? id;
    return typeof person === 'string' ? person : undefined;
  } catch { return undefined; }
}