// The companies of this PC beside the one that starts. Each has a Windows task of its own (launcher-windows.ts), but one that has
// not run since that task exists, or whose task is gone, has none: the first launcher start of a session looks after the others too.
// - "Keep agents running" on ('login'): a peer start, which takes the same launch decision and does not fan out again;
// - only "Wake while closed" on ('wake'; 12.1.3, 23.12.2026: after a restart two of three companies stayed dark): needed now
//   (company-need.ts) – a background start; not needed – its wake helper waits. Both are decided here from the small files, so a
//   company nobody needs costs no Electron start. Electron's per-company lock and the helper's own check sort out double starts.
// A company with a mark from this session is left alone: it runs, or its own quit or crash trigger has decided.
// Beside a running company (helpClosedCompanies): an update install ends the wake helpers and the update wakes only what ran
// before, so once after its start it starts the helpers of the closed ones; the helper decides the rest. Never repeated: the
// person's quit starts a helper itself, and where the desktop broker is installed, it watches over them.
// Owns: which companies may start by themselves (the two switches) and that care. Never: runs their runtimes directly.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { stripJsonc } from '../shared/jsonc.ts';
import { sharedValueFile } from '../shared/model/settings-files.ts';
import { companyArgs, remainingCompanies, spawnApp } from './companies.ts';
import { BACKGROUND_FLAG, LAUNCHER_FLAG, REST_ONLY_FLAG, launchMode, readNeed, readRunState, readWorkState, sessionSince, type LaunchMode, type SessionStart } from './launcher.ts';
import { alive } from './wake-cleanup.ts';

export const LAUNCHER_PEER_FLAG = '--launcher-peer';

type Companies = { first: string; dir: string };
/** Starts the wake helper of a company (index.ts: sleeper.ts startSleeper – nothing without its wake.json). */
type StartHelper = (dataDir: string, args: string[]) => void;

/** One value for all companies of this PC (shared/model/settings-scope.ts); until a version that shares it has run, the company's own file says it. */
function optedInToLogin(companiesDir: string, dataDir: string): boolean {
  const shared = read(sharedValueFile(companiesDir, 'preferences.openAtLogin'))?.value;
  if (typeof shared === 'boolean') return shared;
  return (read(path.join(dataDir, 'settings.json'))?.preferences as { openAtLogin?: unknown } | undefined)?.openAtLogin === true;
}

/** "Wake while closed" (each company's own, absent = on). A settings file that cannot be read says no: it may hold the person's "off". */
function wakesWhileClosed(dataDir: string): boolean {
  const file = path.join(dataDir, 'settings.json'), settings = read(file);
  if (!settings) return !existsSync(file);
  return (settings.devices as { wakeHelper?: unknown } | undefined)?.wakeHelper !== false;
}

function read(file: string): Record<string, unknown> | undefined {
  try { return JSON.parse(stripJsonc(readFileSync(file, 'utf8')).trim()) as Record<string, unknown>; }
  catch { return undefined; }
}

/**
 * What may start this company without the person, as its files say it now. "Keep agents running" is one switch for all companies
 * of the PC, so it doesn't count for one this PC was taken out of (12.1.6): that one opens only by hand, until it is let in again.
 */
export function companyLaunchMode(companiesDir: string, dataDir: string): LaunchMode {
  const login = optedInToLogin(companiesDir, dataDir) && readWorkState(dataDir)?.removed !== true;
  return launchMode(login, wakesWhileClosed(dataDir));
}

/**
 * A start that is no launcher's goes on whatever the switches say. Only the Linux autostart entry's (`--sign-in`) does not open a
 * company this PC was taken out of either (12.1.13), as companyLaunchMode has it for the launchers. The macOS login item still
 * opens it: it carries no arguments, and Electron's wasOpenedAtLogin is set only just before 'ready' – this is decided earlier.
 */
export function ordinaryLaunchMode(dataDir: string, signIn: boolean): LaunchMode {
  return signIn && readWorkState(dataDir)?.removed === true ? 'off' : 'login';
}

/** How the task's own company may start, after looking after the others once. */
export function launchWindowsCompanies(input: {
  companies: Companies | null; // null for WORKFORCE_TEST_DATA
  current: string | null | undefined;
  dataDir: string;
  bootAt: SessionStart;
  peer?: boolean;
  now?: number;
  start?: (args: string[]) => void;
  helper?: StartHelper;
}): LaunchMode {
  const { companies, current, bootAt, now = Date.now(), start = spawnApp, helper = () => {} } = input;
  if (!companies) return 'off';
  if (!input.peer) launchSiblings(companies, current, bootAt, now, start, helper);
  return current === undefined ? 'off' : companyLaunchMode(companies.dir, input.dataDir);
}

function launchSiblings(companies: Companies, current: string | null | undefined, bootAt: SessionStart, now: number, start: (args: string[]) => void, helper: StartHelper): void {
  for (const [id, dir] of others(companies, current)) {
    const mode = companyLaunchMode(companies.dir, dir);
    if (mode === 'off') continue;
    const at = readRunState(dir)?.at, since = sessionSince(bootAt, at);
    // Do not turn another company's same-session crash or deliberate quit into a restart.
    if (at !== undefined && at >= since) continue;
    try {
      if (mode === 'login') { start([BACKGROUND_FLAG, LAUNCHER_FLAG, LAUNCHER_PEER_FLAG, ...companyArgs(id)]); continue; }
      const need = readNeed(dir, now, since);
      if (need && need.at <= now) start([BACKGROUND_FLAG, ...(need.why === 'files' ? [REST_ONLY_FLAG] : []), ...companyArgs(id)]);
      else helper(dir, companyArgs(id));
    } catch { /* a failed spawn does not stop the other companies */ }
  }
}

/** Beside a company that has just started: the wake helper of every closed one here with "Wake while closed" on. */
export function helpClosedCompanies(companies: Companies, current: string | null, bootAt: number, helper: StartHelper): void {
  for (const [id, dir] of others(companies, current)) {
    const previous = readRunState(dir);
    // a mark without its process: ended in the Task Manager, say, which starts no task
    if (!wakesWhileClosed(dir) || (previous?.state === 'running' && previous.at >= bootAt && (previous.pid === undefined || alive(previous.pid)))) continue;
    try { helper(dir, companyArgs(id)); } catch { /* the next one */ }
  }
}

function others(companies: Companies, current: string | null | undefined): Array<[string | null, string]> {
  return remainingCompanies(companies).filter(id => id !== current).map(id => [id, id === null ? companies.first : path.join(companies.dir, id)]);
}
