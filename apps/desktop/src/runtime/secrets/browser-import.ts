// The person's "Import from browsers" (owner 09.12.2026; simplified 15.12.2026 – CEO: a normal app feature, as simple
// as technically possible, no manual export step, no onboarding layer – it lives only in Settings > Secrets): lists the
// browsers on this PC with the number of logins each holds (browser-count.ts; the rule for the copies it makes:
// browser-copy.ts), and reads the sources the person ticked into ParsedExports – one per source, each with its own
// format ("Chrome", "Chrome (Work)"), for the one import path (import.ts importParsed, once per source; the handler
// stores them and starts the review). A Login Data that cannot be unlocked is not skipped silently: its rows count as
// skipped and one entry names the source and says why – app-bound ("v20") rows say so by name, any other locked row
// says the keyring here may differ from where it was saved. Only a call from the person's own window gets here (the
// RPCs are no agent tool: rpc/handlers/security.ts, agent: 'person').
// Owns: listing and reading sources. Never: logs, returns or keeps a value – the ParsedExports go straight to the vault.

import os from 'node:os';
import { countLogins } from './browser-count.ts';
import { readChromium } from './browser-read.ts';
import { systemKeys, type KeyLookup } from './browser-keys.ts';
import { publicSource, scanBrowsers, type FoundSource, type ScanEnv } from './browser-scan.ts';
import type { BrowserSource } from '../../shared/model/browser-export.ts';
import type { ParsedExport } from './import-parse.ts';

/** What the reading needs from the PC; the defaults are this PC, tests (and the proof) pass a temp home. */
/** `tmp`: the app's folder for the Login Data copies (browser-copy.ts browserTmpDir(paths.temp)). */
export interface BrowserImportEnv extends ScanEnv { keys?: KeyLookup; tmp?: string }

export const thisPc = (): BrowserImportEnv => ({ home: os.homedir(), platform: process.platform, env: process.env });

/** Said when a Login Data exists but its logins would not open (not app-bound: a keyring mismatch). */
export const LOCKED_REASON = (browser: string): string => `Found ${browser} logins but couldn't unlock them – the keyring on this PC may differ from where ${browser} saved them`;

/** Said when every unopened row is locked by Chrome's own app-bound encryption, which only Chrome itself can undo. */
export const APP_BOUND_REASON = (browser: string): string => `${browser} protects these logins with its own app-bound encryption – only ${browser} itself can unlock them, not Autark`;

/** The sources on this PC for the Secrets tab: name and login count (undefined: couldn't be counted); no password is read. */
export async function listBrowserSources(env: BrowserImportEnv): Promise<BrowserSource[]> {
  return Promise.all(scanBrowsers(env).map(async (source) => {
    const logins = env.tmp ? await countLogins(source, env.tmp) : undefined;
    return { ...publicSource(source), ...(logins === undefined ? {} : { logins }) };
  }));
}

/** The one source with this id on this PC; undefined when there is none. */
export function findSource(env: ScanEnv, id: string): FoundSource | undefined {
  return scanBrowsers(env).find((source) => source.id === id);
}

/** One source, read into the shape the import path takes; a failure to open it is the person-readable `reason`. */
export async function readSource(env: BrowserImportEnv & { tmp: string }, source: FoundSource): Promise<ParsedExport> {
  const parsed: ParsedExport = { format: source.label, items: [], skipped: 0, skippedEntries: [] };
  try {
    const read = await readChromium(source.loginData!, source.browser, env.keys ?? systemKeys(env.platform), env.tmp, source.dir, env.platform);
    parsed.items = read.logins;
    if (read.locked) { parsed.skipped += read.locked; parsed.skippedEntries.push({ name: source.label, reason: LOCKED_REASON(source.label.split(' (')[0]) }); }
    if (read.appBound) { parsed.skipped += read.appBound; parsed.skippedEntries.push({ name: source.label, reason: APP_BOUND_REASON(source.label.split(' (')[0]) }); }
  } catch {
    parsed.skippedEntries.push({ name: source.label, reason: `${source.label}'s saved logins could not be read` });
    parsed.skipped = 1;
  }
  return parsed;
}
