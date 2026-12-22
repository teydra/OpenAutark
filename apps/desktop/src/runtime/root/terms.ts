// The accepted terms of this PC's own person (shared/model/terms.ts): one small file beside its companies, so a second
// company does not ask again; without AppInfo.companies (headless) in the data folder. What other persons of a company
// accepted, and how an acceptance travels to a person's other devices: people/terms.ts, which reads and writes this file.
// A test profile (WORKFORCE_TEST_DATA) counts as accepted unless its test wants the card (WORKFORCE_TEST_TERMS).
// Owns: that file. Never: who may accept (rpc/handlers/terms.ts).

import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { TERMS_VERSION, type TermsRecord, type TermsState } from '../../shared/model/terms.ts';
import { writeAtomic } from './text-doc.ts';

export const TERMS_FILE = 'terms-accepted.json';

export type TermsApp = Pick<AppInfo, 'dataDir' | 'companies'>;
const fileOf = (app: TermsApp): string => path.join(app.companies?.dir ?? app.dataDir, TERMS_FILE);

/** A stored or arriving acceptance as it is used, or undefined when it is none (`at` 0: the time is not known). */
export function termsRecord(value: unknown): TermsRecord | undefined {
  const { version, at } = (value ?? {}) as { version?: unknown; at?: unknown };
  if (!Number.isSafeInteger(version) || (version as number) < 1) return undefined;
  return { version: version as number, at: typeof at === 'number' && Number.isFinite(at) && at > 0 ? at : 0 };
}

/** A test profile nobody is asked in. */
export function termsWaived(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.WORKFORCE_TEST_DATA && !env.WORKFORCE_TEST_TERMS);
}

/** What the file holds, also of an older version of the terms. */
export function storedTerms(app: TermsApp): TermsRecord | undefined {
  try {
    return termsRecord(JSON.parse(readFileSync(fileOf(app), 'utf8')));
  } catch { return undefined; } // none yet, or unreadable: ask
}

export function storeTerms(app: TermsApp, record: TermsRecord): void {
  writeAtomic(fileOf(app), `${JSON.stringify({ version: record.version, at: record.at })}\n`);
}

/** Whether `record` (none: never accepted) covers the terms in force. */
export function stateOf(record: TermsRecord | undefined): TermsState {
  if (!record || record.version < TERMS_VERSION) return { accepted: false };
  return { accepted: true, ...(record.at ? { at: record.at } : {}) };
}

export function termsState(app: TermsApp, env: NodeJS.ProcessEnv = process.env): TermsState {
  return termsWaived(env) ? { accepted: true } : stateOf(storedTerms(app));
}
