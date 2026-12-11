// The person's "Import from browsers" (owner 09.12.2026): lists the browsers on this PC by folder name with the number of logins
// each holds (browser-count.ts, 11.12.2026: a row count in a private copy, no password read; only the person's own click asks for
// the list – the 09.12.2026 security review had it name-only), and reads the sources the person ticked into ParsedExports – one per source,
// each with its own format ("Chrome", "Chrome (Work)"), for the one import path (import.ts importParsed, once per source;
// the handler stores them and starts the review). A Login Data that cannot be unlocked is not skipped silently: its rows count
// as skipped and one entry names the source and says why. Only a call from the person's click gets here (the RPCs are no agent
// tool: runtime/rpc/handlers/browser-import.ts).
// Owns: listing and reading sources. Never: logs, returns or keeps a value – the ParsedExports go straight to the vault.

import os from 'node:os';
import type { BrowserSource } from '../../shared/model/browser-export.ts';
import { countLogins } from './browser-count.ts';
import { readChromium } from './browser-read.ts';
import { systemKeys, type KeyLookup } from './browser-keys.ts';
import { publicSource, scanBrowsers, type FoundSource, type ScanEnv } from './browser-scan.ts';
import type { ParsedExport } from './import-parse.ts';

/** What the reading needs from the PC; the defaults are this PC, tests (and the proof) pass a temp home. */
/** `tmp`: the app's folder for the Login Data copies (browser-copy.ts browserTmpDir(paths.temp)). */
export interface BrowserImportEnv extends ScanEnv { keys?: KeyLookup; tmp?: string }

export const thisPc = (): BrowserImportEnv => ({ home: os.homedir(), platform: process.platform, env: process.env });

/** Said when a Login Data exists but its logins would not open. */
export const LOCKED_REASON = (browser: string): string => `Found ${browser} logins but couldn't unlock them – the keyring on this PC may differ from where ${browser} saved them`;

/** The sources on this PC for the panel: name and login count (none: an export is needed to know); no password is read. */
export async function listBrowserSources(env: BrowserImportEnv): Promise<BrowserSource[]> {
  return Promise.all(scanBrowsers(env).map(async (source) => {
    const logins = env.tmp ? await countLogins(source, env.tmp) : undefined;
    return { ...publicSource(source), ...(logins === undefined ? {} : { logins }) };
  }));
}

/** The one source with this id (a direct one, or a guided one when `guided` says so); undefined when this PC has none. */
export function findSource(env: ScanEnv, id: string, method: 'direct' | 'guided'): FoundSource | undefined {
  return scanBrowsers(env).find((source) => source.id === id && source.method === method);
}

/** One direct source, read into the shape the import path takes; a failure to open it is the person-readable `reason`. */
export async function readSource(env: BrowserImportEnv & { tmp: string }, source: FoundSource): Promise<ParsedExport> {
  const parsed: ParsedExport = { format: source.label, items: [], skipped: 0, skippedEntries: [] };
  try {
    const read = await readChromium(source.loginData!, source.browser, env.keys ?? systemKeys(env.platform), env.tmp);
    parsed.items = read.logins;
    if (read.locked) { parsed.skipped = read.locked; parsed.skippedEntries.push({ name: source.label, reason: LOCKED_REASON(source.label.split(' (')[0]) }); }
  } catch {
    parsed.skippedEntries.push({ name: source.label, reason: `${source.label}'s saved logins could not be read` });
    parsed.skipped = 1;
  }
  return parsed;
}
