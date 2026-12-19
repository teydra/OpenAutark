// The accepted terms of this PC (shared/model/terms.ts): one small file beside its companies, so a second company does not
// ask again; without AppInfo.companies (headless) in the data folder. It never syncs: each PC is asked once.
// A test profile (WORKFORCE_TEST_DATA) counts as accepted unless its test wants the card (WORKFORCE_TEST_TERMS).
// Owns: that file. Never: who may accept (rpc/handlers/terms.ts).

import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { TERMS_VERSION, type TermsState } from '../../shared/model/terms.ts';
import { writeAtomic } from './text-doc.ts';

export const TERMS_FILE = 'terms-accepted.json';

type App = Pick<AppInfo, 'dataDir' | 'companies'>;
const fileOf = (app: App): string => path.join(app.companies?.dir ?? app.dataDir, TERMS_FILE);

export function termsState(app: App, env: NodeJS.ProcessEnv = process.env): TermsState {
  if (env.WORKFORCE_TEST_DATA && !env.WORKFORCE_TEST_TERMS) return { accepted: true };
  try {
    const stored = JSON.parse(readFileSync(fileOf(app), 'utf8')) as { version?: unknown; at?: unknown } | null;
    if (typeof stored?.version === 'number' && stored.version >= TERMS_VERSION) return { accepted: true, ...(typeof stored.at === 'number' ? { at: stored.at } : {}) };
  } catch { /* none yet, or unreadable: ask */ }
  return { accepted: false };
}

export function acceptTerms(app: App, at: number): TermsState {
  writeAtomic(fileOf(app), `${JSON.stringify({ version: TERMS_VERSION, at })}\n`);
  return { accepted: true, at };
}
