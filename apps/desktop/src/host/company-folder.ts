// 21.12.2026 (teydra-server, 01:32): wake helpers that outlived "Remove company" made the removed folder again to write
// one log line (logs/sleeper.log), and the list showed it as "Unnamed company". A company folder holds a company when it
// holds anything besides `logs` – a run state, a database, settings, a profile binding (runtime/root/profiles.ts) or a
// staged import (portability/company.ts) – or while "+" (main/companies.ts openCompany) is making one: it writes the
// creation mark (CREATING_FILE) into the new folder before the new app starts, and the app's first files follow within
// seconds, so a folder with that mark counts for CREATING_MS after the mark was written (the file's mtime; its `at` is
// only for a reader). Anything else is a leftover: not
// listed, never started, moved to the recycle bin at the next app start (main/wake-cleanup.ts). The first company's
// folder (the app's own) is never judged by this.
// 21.12.2026 (11:03, 0.3.72): company-2 and company-7 came back again – a 0.3.71 launcher start took their logs-only
// folders for companies and built two full ones in them. A folder's own age no longer makes it a company in creation:
// whatever writes into a removed company's folder (a helper's log line) made it young for ten minutes, and any start in
// those minutes – a launcher, a wake, work that came due – built a new company there. Only the mark that "+" alone
// writes does.
// Owns: that rule and reading it from a folder. Never: writes, deletes or starts anything.

import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';

/** How long a company folder holding no more than the creation mark (and logs) counts as a company in creation. */
export const CREATING_MS = 10 * 60_000;

/** "+" writes it into a new company's folder (main/companies.ts openCompany); nothing else does. */
export const CREATING_FILE = 'creating.json';

const LOGS = 'logs';
const CREATING = CREATING_FILE.toLowerCase();

/** The rule: `names` are a company folder's entries, `markAgeMs` how long ago its creation mark was written (none: Infinity). */
export function holdsCompany(names: readonly string[], markAgeMs: number): boolean {
  const lower = names.map((name) => name.toLowerCase()); // Windows: the same name in any case
  return lower.some((name) => name !== LOGS && name !== CREATING) || (lower.includes(CREATING) && markAgeMs < CREATING_MS);
}

/** Does the company folder `dir` hold a company (holdsCompany)? False when it is missing; true when it cannot be read – only a sure leftover is one. */
export function holdsCompanyAt(dir: string, now: number = Date.now()): boolean {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code !== 'ENOENT' && code !== 'ENOTDIR';
  }
  if (holdsCompany(names, Number.POSITIVE_INFINITY)) return true;
  const mark = names.find((name) => name.toLowerCase() === CREATING);
  if (mark === undefined) return false; // nothing, or only logs: whatever made it, no company was ever made here
  try {
    return holdsCompany(names, now - statSync(path.join(dir, mark)).mtimeMs);
  } catch {
    return true;
  }
}
