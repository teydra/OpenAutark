// What every company of this person on this PC says about the devices beside this one (My ID, 23.12.2026), so that one process
// can answer "is this device alone?" for all of them (alone.ts). A company writes its own count into its own data folder while
// it runs, and only a running one can change it. No file, one that does not read, or a company nobody has opened since the
// update: it does not say, and then the person is asked.
// Owns: that small file. Never: what follows from it.

import fs from 'node:fs';
import path from 'node:path';
import { bindingFile, LEGACY, readJson } from '../root/person.ts';

const file = (folder: string) => path.join(folder, 'my-id-beside.json');

/** This company's own count; undefined takes an older one away. */
export function sayBeside(folder: string, others: number | undefined): void {
  try {
    if (others === undefined) { fs.rmSync(file(folder), { force: true }); return; }
    const text = JSON.stringify({ v: 1, others });
    if (fs.existsSync(file(folder)) && fs.readFileSync(file(folder), 'utf8') === text) return;
    fs.writeFileSync(`${file(folder)}.part`, text);
    fs.renameSync(`${file(folder)}.part`, file(folder));
  } catch { try { fs.rmSync(file(folder), { force: true }); } catch { /* it says the older count then, until the next change */ } }
}

export function besideIn(folder: string): number | undefined {
  try {
    const { v, others } = readJson(file(folder)) as { v?: unknown; others?: unknown };
    return v === 1 && Number.isSafeInteger(others) && (others as number) >= 0 ? others as number : undefined;
  } catch { return undefined; }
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
