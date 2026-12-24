// 21.12.2026 (teydra-server, 01:32): company-2 and company-7 were removed and came back as "Unnamed company" – their wake
// helpers (main/sleeper.ts) still ran and made each folder again for one log line (logs\sleeper.log), and the desktop
// broker's registrations for them stayed in <Local AppData>\AutarkDesktopBroker\wakers. Two steps keep a removed company gone:
// - unwake (company-remove.ts sweepOne, once the company ended and before its folder goes to the bin): its registration
//   goes first, so the broker starts no new helper; then the helper <data>\sleeper.json names ends – only once that pid is
//   identified as this folder's helper: AutarkWakeHelper.exe, or Autark.exe running sleeper.mjs, whose command line names
//   <data>\wake.json. An unreadable command line leaves it running (the helper ends by itself once its company is gone).
// - leftovers (desktop.ts, after the start's sweep of removed companies): a company folder that holds no company
//   (host/company-folder.ts: nothing but logs\ and no fresh creation mark) and does not run goes to the recycle bin, and so does every
//   registration whose folder is missing, marked for removal or such a leftover.
// Processes and registrations: Windows only (registrations: the installed app), never in a test profile; folders everywhere.
// Owns: those steps and the identification. Never: imports electron (desktop.ts passes the bin), throws, ends a process it
// has not identified, deletes a folder itself, or touches a registration of a folder that holds a company or lies elsewhere.

import { execFile } from '../host/child-process.ts';
import { holdsCompanyAt } from '../host/company-folder.ts';
import { existsSync, readFileSync } from 'node:fs';
import { readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { isCompanyId, isReservedFolder } from '../shared/model/companies.ts';
import { SLEEPER_FILE, WAKER_DIR } from '../shared/model/launch.ts';
import { folders, isRemoved, runtimeOf } from './companies.ts';
import { WAKE_FILE, wakerFile } from './sleeper.ts';

type Companies = { first: string; dir: string };

/** What the PC says of a running process: its image name and, where it can be read, its command line. */
export interface ProcessInfo { name: string; commandLine?: string }

export interface WakeCleanupDeps {
  companies: Companies | null | undefined; // none: a test profile
  platform: string;
  packaged: boolean;
  testMode: boolean;
  localAppData: string | undefined; // process.env.LOCALAPPDATA
  trash(folder: string): Promise<void>; // shell.trashItem
  log(line: string): void;
  /** Tests: the process query, its end and the clock (defaults: Win32_Process, process.kill, Date.now). */
  inspect?(pid: number): Promise<ProcessInfo | undefined>;
  kill?(pid: number): void;
  now?(): number;
}

/** How long the process query may take; removal goes on without it. */
const INSPECT_MS = 15_000;

const message = (error: unknown): string => (error as Error)?.message ?? 'error';
const registrations = (deps: WakeCleanupDeps): deps is WakeCleanupDeps & { localAppData: string } =>
  deps.platform === 'win32' && deps.packaged && !deps.testMode && Boolean(deps.localAppData);

/** Does the command line name `wakeFile` as one whole argument (quoted or not), case-insensitively? */
function namesFile(commandLine: string, wakeFile: string): boolean {
  const line = commandLine.toLowerCase();
  const want = wakeFile.toLowerCase();
  for (let at = line.indexOf(want); at >= 0; at = line.indexOf(want, at + 1)) {
    const before = at === 0 ? ' ' : line[at - 1]!;
    const after = line[at + want.length] ?? ' ';
    if ((before === ' ' || before === '"') && (after === ' ' || after === '"')) return true;
  }
  return false;
}

/** Is `info` the wake helper of the data folder `dir`: the native helper or Autark.exe running sleeper.mjs, started for <dir>\wake.json? */
export function isHelperOf(info: ProcessInfo | undefined, dir: string): boolean {
  if (!info?.commandLine) return false;
  const name = info.name.toLowerCase();
  const helper = name === 'autarkwakehelper.exe' || (name === 'autark.exe' && /sleeper\.mjs/i.test(info.commandLine));
  return helper && namesFile(info.commandLine, path.win32.join(path.win32.resolve(dir), WAKE_FILE));
}

/** Win32_Process's answer for one pid (ConvertTo-Json of Name and CommandLine) – undefined when there is none. */
export function parseProcess(text: string): ProcessInfo | undefined {
  try {
    const value = JSON.parse(text) as { Name?: unknown; CommandLine?: unknown } | null;
    if (typeof value?.Name !== 'string') return undefined;
    return { name: value.Name, ...(typeof value.CommandLine === 'string' ? { commandLine: value.CommandLine } : {}) };
  } catch {
    return undefined;
  }
}

function inspectProcess(pid: number): Promise<ProcessInfo | undefined> {
  const query = `Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}' | Select-Object Name,CommandLine | ConvertTo-Json -Compress`;
  return new Promise((resolve) => {
    try {
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', query], { encoding: 'utf8', timeout: INSPECT_MS, windowsHide: true }, (error, stdout) => {
        resolve(error ? undefined : parseProcess(String(stdout)));
      });
    } catch {
      resolve(undefined);
    }
  });
}

/** The pid <dir>\sleeper.json names (a running helper's, or one a killed helper left behind). */
function markedPid(dir: string): number | undefined {
  try {
    const pid = (JSON.parse(readFileSync(path.join(dir, SLEEPER_FILE), 'utf8')) as { pid?: unknown }).pid;
    return typeof pid === 'number' && Number.isInteger(pid) && pid > 0 && pid !== process.pid ? pid : undefined;
  } catch {
    return undefined;
  }
}

export function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** The removed company in `dir` waits no more: its broker registration goes, then its identified helper ends. Never throws. */
export async function unwake(dir: string, deps: WakeCleanupDeps): Promise<void> {
  try {
    if (registrations(deps)) await rm(wakerFile(deps.localAppData, dir), { force: true }).catch((error: unknown) => deps.log(`wake registration of ${dir} not removed: ${message(error)}`));
    if (deps.platform !== 'win32' || deps.testMode) return;
    const pid = markedPid(dir);
    if (pid === undefined || !alive(pid)) return;
    const info = await (deps.inspect ?? inspectProcess)(pid).catch(() => undefined);
    if (!isHelperOf(info, dir)) {
      deps.log(`process ${pid} named in ${path.join(dir, SLEEPER_FILE)} left running: not identified as its wake helper (${info?.name ?? 'unknown'})`);
      return;
    }
    (deps.kill ?? ((target: number) => { process.kill(target); }))(pid);
    deps.log(`wake helper ${pid} of ${dir} ended`);
  } catch (error) {
    deps.log(`wake helper of ${dir} not ended: ${message(error)}`);
  }
}

/** Is a registration for the data folder `data` one to remove: the first company's or a company folder's that is missing, marked or a leftover? */
function staleFor(data: string, companies: Companies, now: number): boolean {
  const key = (folder: string) => path.win32.resolve(folder).toLowerCase();
  const target = key(data);
  if (target === key(companies.first)) return !existsSync(companies.first) || isRemoved(companies.first);
  const id = path.win32.basename(path.win32.resolve(data)).toLowerCase(); // Windows: the same folder in any case
  if (key(path.win32.dirname(path.win32.resolve(data))) !== key(companies.dir)) return false; // another profile's: not ours to judge
  if (isReservedFolder(id)) return true; // logins, person-memory: no company ever runs there (21.12.2026)
  if (!isCompanyId(id)) return false;
  const dir = path.join(companies.dir, id);
  return !existsSync(dir) || isRemoved(dir) || (!holdsCompanyAt(dir, now) && !runtimeOf(dir));
}

async function sweepRegistrations(companies: Companies, deps: WakeCleanupDeps & { localAppData: string }, now: number): Promise<void> {
  const folder = path.win32.join(deps.localAppData, ...WAKER_DIR);
  let names: string[];
  try { names = (await readdir(folder)).filter((name) => name.toLowerCase().endsWith('.json')); } catch { return; }
  for (const name of names) {
    const file = path.win32.join(folder, name);
    let data: unknown;
    try { data = (JSON.parse(await readFile(file, 'utf8')) as { data?: unknown } | null)?.data; } catch { continue; }
    if (typeof data !== 'string' || !data || !staleFor(data, companies, now)) continue;
    await rm(file, { force: true }).then(() => deps.log(`wake registration of ${data} removed: no company there`), (error: unknown) => deps.log(`wake registration ${name} not removed: ${message(error)}`));
  }
}

/** At the app's start: company folders that hold no company go to the recycle bin, then registrations without a company. Returns the folders moved. Never throws. */
export async function sweepLeftovers(deps: WakeCleanupDeps): Promise<string[]> {
  const { companies } = deps;
  if (!companies) return [];
  const now = (deps.now ?? Date.now)();
  const moved: string[] = [];
  try {
    for (const id of folders(companies.dir).filter(isCompanyId)) {
      const dir = path.join(companies.dir, id);
      if (holdsCompanyAt(dir, now) || runtimeOf(dir)) continue;
      try {
        await deps.trash(dir);
        moved.push(id);
        deps.log(`leftover folder ${id} (no company in it: logs only) moved to the recycle bin`);
      } catch (error) {
        deps.log(`leftover folder ${id} not moved to the recycle bin: ${message(error)}`);
      }
    }
    if (registrations(deps)) await sweepRegistrations(companies, deps, now);
  } catch (error) {
    deps.log(`leftover sweep stopped: ${message(error)}`);
  }
  return moved;
}

/** desktop.ts: both steps with this app's deps. */
export function wakeCleanup(deps: WakeCleanupDeps): { unwake(dir: string): Promise<void>; leftovers(): Promise<string[]> } {
  return { unwake: (dir) => unwake(dir, deps), leftovers: () => sweepLeftovers(deps) };
}
