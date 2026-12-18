// Each opted-in company has a Windows task (launcher-windows.ts). If one is missing, another
// company's launcher can still recover it at sign-in. Children run the same launch decision but do
// not fan out again; Electron's per-company lock arbitrates simultaneous launcher starts.
// Owns: election of opted-in sibling profiles after a Windows reboot. Never: runs their runtimes directly.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { stripJsonc } from '../shared/jsonc.ts';
import { sharedValueFile } from '../shared/model/settings-files.ts';
import { companyArgs, remainingCompanies, spawnApp } from './companies.ts';
import { BACKGROUND_FLAG, LAUNCHER_FLAG, readRunState } from './launcher.ts';

export const LAUNCHER_PEER_FLAG = '--launcher-peer';

/** One value for all companies of this PC (shared/model/settings-scope.ts); until a version that shares it has run, the company's own file says it. */
function optedInToLogin(companiesDir: string, dataDir: string): boolean {
  const shared = read(sharedValueFile(companiesDir, 'preferences.openAtLogin'))?.value;
  if (typeof shared === 'boolean') return shared;
  return (read(path.join(dataDir, 'settings.json'))?.preferences as { openAtLogin?: unknown } | undefined)?.openAtLogin === true;
}

function read(file: string): Record<string, unknown> | undefined {
  try { return JSON.parse(stripJsonc(readFileSync(file, 'utf8')).trim()) as Record<string, unknown>; }
  catch { return undefined; }
}

/** Whether the task's own profile may start, after attempting sibling recovery once. */
export function launchWindowsCompanies(input: {
  companies: { first: string; dir: string } | null; // null for WORKFORCE_TEST_DATA
  current: string | null | undefined;
  dataDir: string;
  bootAt: number;
  peer?: boolean;
  start?: (args: string[]) => void;
}): boolean {
  const { companies, current, bootAt, start = spawnApp } = input;
  if (!companies) return false;
  if (!input.peer) launchOptedInSiblings(companies, current, bootAt, start);
  return current !== undefined && optedInToLogin(companies.dir, input.dataDir);
}

function launchOptedInSiblings(
  companies: { first: string; dir: string },
  current: string | null | undefined,
  bootAt: number,
  start: (args: string[]) => void,
): void {
  for (const id of remainingCompanies(companies)) {
    if (id === current) continue;
    const dir = id === null ? companies.first : path.join(companies.dir, id);
    const previous = readRunState(dir);
    // Do not turn another company's same-boot crash or deliberate quit into a restart.
    if ((previous && previous.at >= bootAt) || !optedInToLogin(companies.dir, dir)) continue;
    try { start([BACKGROUND_FLAG, LAUNCHER_FLAG, LAUNCHER_PEER_FLAG, ...companyArgs(id)]); }
    catch { /* a failed spawn does not stop the other companies */ }
  }
}
