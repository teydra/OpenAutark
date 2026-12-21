// 21.12.2026 (teydra-server, 01:32): wake helpers that outlived "Remove company" made the removed folder again to write
// one log line (logs/sleeper.log), and the list showed it as "Unnamed company". A company folder holds a company when it
// holds anything besides `logs` – a run state, a database, settings, a profile binding (runtime/root/profiles.ts) or a
// staged import (portability/company.ts) – or while it is young: "+" (main/companies.ts openCompany) makes an empty
// folder and the new app's first files follow within seconds, so an empty or only-logs folder counts for CREATING_MS
// after its last change. Older, it is a leftover: not listed, never started, moved to the recycle bin at the next app
// start (main/wake-cleanup.ts). The first company's folder (the app's own) is never judged by this.
// Owns: that rule and reading it from a folder. Never: writes, deletes or starts anything.

import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';

/** How long an empty or only-logs company folder counts as a company in creation. */
export const CREATING_MS = 10 * 60_000;

const LOGS = 'logs';

/** The rule: `names` are a company folder's entries, `ageMs` how long ago it (or its logs folder) last changed. */
export function holdsCompany(names: readonly string[], ageMs: number): boolean {
  return names.some((name) => name.toLowerCase() !== LOGS) || ageMs < CREATING_MS;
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
  try {
    const changed = Math.max(statSync(dir).mtimeMs, ...names.map((name) => statSync(path.join(dir, name)).mtimeMs));
    return holdsCompany(names, now - changed);
  } catch {
    return true;
  }
}
