// What this PC's memory looks like beyond "available RAM" – read by the turn gate (agents/dispatch-memory.ts) and the
// Memory line of STATUS.md (root/status.ts).
// - Windows: the commit charge – RAM plus page file that programs have been promised. When it runs out, Windows refuses
//   allocations and programs crash although RAM still looks free (07.12.2026 on teydra-server: commit at 98.9 % for an hour,
//   the "not enough virtual memory" popup at 08:36, Autark gone without a word at 18:36 together with Windows Terminal and
//   PowerShell). Main reads it (process.getSystemMemoryInfo: swapTotal/swapFree are GlobalMemoryStatusEx's
//   ullTotalPageFile/ullAvailPageFile – the commit limit and the commit still available) through the host op 'memory.info'.
// - Linux: /proc/pressure/memory (PSI) – the share of the last 10 s in which every task stalled on memory (swap storms).
// - macOS: the kernel's pressure level (kern.memorystatus_vm_pressure_level; 4 = critical).
// Each reading is cached and refreshed in the background, so the gate's synchronous check never waits on a process.
// heavyApps lists the biggest programs on this PC for the person's and the agents' one line – read only while turns wait long.
// Owns: those readings and their parsing. Never: closes, signals or changes another program.

import { execFile, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const MIB = 1024 ** 2;
/** A reading is taken again after this long (the gate re-checks every 3 s while a turn waits). */
export const READING_MS = 3000;
/** PSI "full avg10" at or above this (percent of time every task stalled on memory): the system is thrashing. */
export const PSI_FULL_LIMIT = 10;
/** macOS kern.memorystatus_vm_pressure_level: 1 normal, 2 warning, 4 critical. */
export const MAC_CRITICAL = 4;

/** Main's answer to 'memory.info' (kilobytes, like Electron's process.getSystemMemoryInfo). */
export interface SystemMemoryInfo { totalKb: number; freeKb: number; swapTotalKb?: number; swapFreeKb?: number }

export interface ReadingDeps {
  platform: NodeJS.Platform;
  now: () => number;
  /** Electron host: main's process.getSystemMemoryInfo (Windows commit). Missing headless. */
  info?: () => Promise<SystemMemoryInfo>;
  /** Linux: the PSI file's text (tests inject it). */
  psi?: () => string | undefined;
  /** macOS: the pressure level (tests inject it). */
  macLevel?: () => number | undefined;
}

export class MemoryReadings {
  private commitAt = -Infinity;
  private commitValue?: { limit: number; available: number };
  private commitBusy = false;
  private pressureAt = -Infinity;
  private pressureValue = false;
  private readonly deps: ReadingDeps;

  constructor(deps: ReadingDeps) { this.deps = deps; }

  /** Windows: commit still available in bytes (the last reading; a stale one is refreshed in the background). Undefined elsewhere or unknown. */
  commit(): number | undefined {
    this.refreshCommit();
    return this.commitValue?.available;
  }

  /** Windows: the share of the commit limit in use, 0..1 (the status line), from the last reading. */
  commitUsed(): number | undefined {
    const value = this.commitValue;
    return value && value.limit > 0 ? 1 - value.available / value.limit : undefined;
  }

  /** Linux/macOS: the system already reclaims hard (PSI full avg10 ≥ 10 %, macOS critical) – no turn should start on top. */
  pressured(): boolean {
    const now = this.deps.now();
    if (now - this.pressureAt < READING_MS && now >= this.pressureAt) return this.pressureValue;
    this.pressureAt = now;
    this.pressureValue = false;
    try {
      if (this.deps.platform === 'linux') {
        const full = parsePsiFull((this.deps.psi ?? readPsi)());
        this.pressureValue = full !== undefined && full >= PSI_FULL_LIMIT;
      } else if (this.deps.platform === 'darwin') {
        const level = (this.deps.macLevel ?? readMacLevel)();
        this.pressureValue = level !== undefined && level >= MAC_CRITICAL;
      }
    } catch { this.pressureValue = false; }
    return this.pressureValue;
  }

  private refreshCommit(): void {
    if (this.deps.platform !== 'win32' || !this.deps.info || this.commitBusy) return;
    const now = this.deps.now();
    if (now - this.commitAt < READING_MS && now >= this.commitAt) return;
    this.commitBusy = true;
    this.commitAt = now;
    void this.deps.info().then((info) => {
      const reading = commitOf(info);
      if (reading) this.commitValue = reading;
    }, () => undefined).finally(() => { this.commitBusy = false; });
  }
}

/** Commit limit and available commit in bytes from main's reading; undefined without page-file numbers. */
export function commitOf(info: SystemMemoryInfo): { limit: number; available: number } | undefined {
  const { swapTotalKb, swapFreeKb } = info;
  if (!Number.isFinite(swapTotalKb) || !Number.isFinite(swapFreeKb) || !swapTotalKb || swapTotalKb <= 0 || swapFreeKb! < 0) return undefined;
  return { limit: swapTotalKb * 1024, available: Math.min(swapFreeKb!, swapTotalKb) * 1024 };
}

/** The `full avg10` value of /proc/pressure/memory; undefined when the text is not in that format. */
export function parsePsiFull(text: string | undefined): number | undefined {
  const match = /^full\s.*\bavg10=([\d.]+)/m.exec(text ?? '');
  const value = match ? Number(match[1]) : NaN;
  return Number.isFinite(value) ? value : undefined;
}

function readPsi(): string | undefined {
  try { return readFileSync('/proc/pressure/memory', 'utf8'); } catch { return undefined; }
}

function readMacLevel(): number | undefined {
  try {
    const value = Number(execFileSync('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }).trim());
    return Number.isFinite(value) ? value : undefined;
  } catch { return undefined; }
}

// ------------------------------------------------------------------ the heaviest programs

export interface HeavyApp { name: string; bytes: number }

/** Autark's own processes and the system's are not "other apps" the person could close. */
const OWN_OR_SYSTEM = new Set([
  'autark', 'autark helper', 'autark helper (renderer)', 'autark helper (gpu)', 'autarkdesktopbroker', 'claude', 'codex',
  'system', 'registry', 'memory compression', 'secure system', 'svchost', 'dwm', 'csrss', 'lsass', 'services', 'wininit', 'winlogon',
  'smss', 'fontdrvhost', 'msmpeng', 'searchhost', 'explorer', 'systemd', 'kernel_task', 'launchd', 'windowserver',
]);

/** `tasklist /fo csv /nh` lines → working set per program (the number's thousands separator differs per language). */
export function parseTasklist(text: string): HeavyApp[] {
  const out: HeavyApp[] = [];
  for (const line of text.split(/\r?\n/)) {
    const cells = [...line.matchAll(/"([^"]*)"/g)].map((match) => match[1] ?? '');
    if (cells.length < 5) continue;
    const kb = Number((cells[cells.length - 1] ?? '').replace(/[^\d]/g, ''));
    if (!cells[0] || !Number.isFinite(kb) || kb <= 0) continue;
    out.push({ name: cells[0].replace(/\.exe$/i, ''), bytes: kb * 1024 });
  }
  return out;
}

/** `ps -axo rss=,comm=` lines → resident memory per program. */
export function parsePs(text: string): HeavyApp[] {
  const out: HeavyApp[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+(.+?)\s*$/.exec(line);
    if (!match) continue;
    out.push({ name: path.basename(match[2] ?? ''), bytes: Number(match[1]) * 1024 });
  }
  return out;
}

/** The `max` biggest other programs (summed over their processes), each over 200 MiB. */
export function biggest(apps: HeavyApp[], max = 3): HeavyApp[] {
  const sums = new Map<string, number>();
  for (const app of apps) {
    if (OWN_OR_SYSTEM.has(app.name.toLowerCase())) continue;
    sums.set(app.name, (sums.get(app.name) ?? 0) + app.bytes);
  }
  return [...sums].map(([name, bytes]) => ({ name, bytes })).filter((app) => app.bytes >= 200 * MIB).sort((a, b) => b.bytes - a.bytes).slice(0, max);
}

/** Reads the process list once (tasklist on Windows, ps elsewhere); [] on any failure. */
export function readHeavyApps(platform: NodeJS.Platform = process.platform): Promise<HeavyApp[]> {
  const [command, args, parse] = platform === 'win32'
    ? ['tasklist.exe', ['/fo', 'csv', '/nh'], parseTasklist] as const
    : ['ps', ['-axo', 'rss=,comm='], parsePs] as const;
  return new Promise((resolve) => {
    execFile(command, [...args], { encoding: 'utf8', timeout: 10_000, windowsHide: true, maxBuffer: 4 * MIB }, (error, stdout) => {
      resolve(error ? [] : biggest(parse(String(stdout))));
    });
  });
}

/** The biggest other apps as text, read in the background at most every `everyMs` (only asked while turns wait long). */
export class HeavyAppsText {
  private value?: string;
  private at = -Infinity;
  private busy = false;
  private readonly read: () => Promise<HeavyApp[]>;
  private readonly now: () => number;
  private readonly everyMs: number;

  constructor(read: () => Promise<HeavyApp[]> = () => readHeavyApps(), now: () => number = Date.now, everyMs = 60_000) {
    this.read = read;
    this.now = now;
    this.everyMs = everyMs;
  }

  /** The last reading (undefined until the first one came back); a stale one is read again in the background. */
  text(): string | undefined {
    const now = this.now();
    if (!this.busy && (now - this.at >= this.everyMs || now < this.at)) {
      this.busy = true;
      this.at = now;
      void this.read().then((apps) => { this.value = apps.length ? appsText(apps) : undefined; }, () => undefined).finally(() => { this.busy = false; });
    }
    return this.value;
  }
}

/** "Chrome 2.4 GB, ChatGPT 1.0 GB" */
export function appsText(apps: HeavyApp[]): string {
  return apps.map((app) => `${app.name} ${(app.bytes / 1024 ** 3).toFixed(1)} GB`).join(', ');
}
