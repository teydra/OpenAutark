// What this PC's memory looks like beyond "available RAM" – read by the turn gate (agents/dispatch-memory.ts) and the
// Memory line of STATUS.md (root/status.ts). The one home of every memory reading (Vera's review of #293):
// - available RAM: os.freemem, on macOS free + inactive + speculative pages from vm_stat, on a Linux VM with what its memory
//   balloon gives back (available()).
// - Windows: the commit charge – RAM plus page file that programs have been promised. When it runs out, Windows refuses
//   allocations and programs crash although RAM still looks free (07.12.2026 on studio-server: commit at 98.9 % for an hour,
//   the "not enough virtual memory" popup at 08:36, Autark gone without a word at 18:36 together with Windows Terminal and
//   PowerShell). Main reads it (process.getSystemMemoryInfo: swapTotal/swapFree are GlobalMemoryStatusEx's
//   ullTotalPageFile/ullAvailPageFile – the commit limit and the commit still available) through the host op 'memory.info'.
// - Linux: /proc/pressure/memory (PSI) – the share of the last 10 s in which every task stalled on memory (swap storms).
// - macOS: the kernel's pressure level (kern.memorystatus_vm_pressure_level; 4 = critical).
// Each reading is cached and refreshed in the background, so the gate's synchronous check never waits on a process.
// heavyApps lists the biggest programs on this PC for the person's and the agents' one line – read only while turns wait long.
// OWN_OR_SYSTEM, the names that are no other app, also serves the rule of what may be closed (unused-programs.ts).
// readPrograms, below it, is the one read of the process list (computer/runs-tool.ts asks it whether a program still runs).
// Owns: those readings and their parsing. Never: closes, signals or changes another program.

import { readdirSync, readFileSync } from 'node:fs';
import { freemem, totalmem } from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from '../../host/child-process.ts';
import { WorkforceError } from '../../shared/errors.ts';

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
  /** macOS: `vm_stat` output (tests inject it). */
  vmStat?: () => string | undefined;
  /** Linux: /proc/vmstat and the virtio balloon's feature bits; undefined without such a balloon (tests inject it). */
  balloon?: () => BalloonText | undefined;
  /** os.freemem and os.totalmem (tests inject them). */
  freemem?: () => number;
  totalmem?: () => number;
}

interface BalloonText { vmstat: string; features: string }
/** Bytes the host holds, and whether the kernel takes them back itself before it ends a program (VIRTIO_BALLOON_F_DEFLATE_ON_OOM). */
interface Balloon { held: number; onOom: boolean }
const NO_BALLOON: Balloon = { held: 0, onOom: false };
/**
 * So much of a balloon counts as available when only the host can give it back: most hosts do at once, one that is short itself
 * keeps it. The turn gate's 1 GiB then asks for 512 MiB really free, the mark that holds on Windows beside a known commit.
 */
const BALLOON_HOST_ONLY = 512 * MIB;

export class MemoryReadings {
  private commitAt = -Infinity;
  private commitValue?: { limit: number; available: number };
  private commitBusy = false;
  private pressureAt = -Infinity;
  private pressureValue = false;
  private macAt = -Infinity;
  private macBytes = 0;
  private balloonAt = -Infinity;
  private balloonValue: Balloon = NO_BALLOON;
  private readonly deps: ReadingDeps;

  constructor(deps: ReadingDeps) { this.deps = deps; }

  /**
   * Memory a new turn can use now, in bytes. os.freemem() is MemAvailable on Linux and the available physical memory on Windows,
   * but on macOS it counts only never-used pages: a Mac with 8 GB and nothing running reports a few hundred MiB "free" because the
   * rest is cache and inactive pages the system hands out on demand. 26.11.2026 (Felix): with that number every turn on a Mac
   * waited the full 30 s (the 0.3.20 Mac release check timed out on its demo chat). On macOS free + inactive + speculative pages
   * from vm_stat are the memory that is available without swapping, one subprocess per READING_MS; any failure falls back to freemem().
   * On Linux it adds what a virtual machine's balloon gives back (balloon()).
   */
  available(): number {
    const free = this.deps.freemem ?? freemem;
    if (this.deps.platform === 'linux') {
      const { held, onOom } = this.balloon();
      return held ? Math.min(free() + (onOom ? held : Math.min(held, BALLOON_HOST_ONLY)), this.total()) : free();
    }
    if (this.deps.platform !== 'darwin') return free();
    const now = this.deps.now();
    if (now - this.macAt < READING_MS && now >= this.macAt) return this.macBytes;
    this.macAt = now;
    try { this.macBytes = parseVmStat((this.deps.vmStat ?? readVmStat)() ?? '') ?? free(); } catch { this.macBytes = free(); }
    return this.macBytes;
  }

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

  /** What all programs on this PC hold, in the unit pc-usage.ts counts: Windows' commit (undefined while unknown), else RAM. */
  inUse(): number | undefined {
    if (this.deps.platform === 'linux') {
      const { held, onOom } = this.balloon();
      return Math.max(0, this.total() - (this.deps.freemem ?? freemem)() - (onOom ? held : 0)); // without onOom the total is already without it
    }
    if (this.deps.platform !== 'win32') return this.total() - this.available();
    this.refreshCommit();
    return this.commitValue && this.commitValue.limit - this.commitValue.available;
  }

  private total(): number { return (this.deps.totalmem ?? totalmem)(); }

  /** Linux: what the host holds in this virtual machine's memory balloon; nothing held elsewhere, without one or unread. */
  private balloon(): Balloon {
    const now = this.deps.now();
    if (now - this.balloonAt < READING_MS && now >= this.balloonAt) return this.balloonValue;
    this.balloonAt = now;
    try { this.balloonValue = parseBalloon((this.deps.balloon ?? readBalloon)()); } catch { this.balloonValue = NO_BALLOON; }
    return this.balloonValue;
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

/** The balloon from /proc/vmstat (4 KiB pages ever taken minus given back) and the feature bits (a string of 0 and 1, bit 2 is deflate on OOM). */
function parseBalloon(text: BalloonText | undefined): Balloon {
  const pages = (name: string) => Number(new RegExp(`^balloon_${name} (\\d+)$`, 'm').exec(text?.vmstat ?? '')?.[1]);
  const held = (pages('inflate') - pages('deflate')) * 4096;
  return held > 0 ? { held, onOom: text?.features[2] === '1' } : NO_BALLOON;
}

/** Only with a virtio device: VMware's balloon counts in /proc/vmstat too, and nothing there says whether its memory comes back. */
function readBalloon(): BalloonText | undefined {
  const driver = '/sys/bus/virtio/drivers/virtio_balloon';
  try {
    const device = readdirSync(driver).find((name) => /^virtio\d+$/.test(name));
    return device ? { vmstat: readFileSync('/proc/vmstat', 'utf8'), features: readFileSync(`${driver}/${device}/features`, 'utf8') } : undefined;
  } catch { return undefined; }
}

/** Bytes that are free, inactive or speculative in `vm_stat` output; undefined when the output is not in that format. */
export function parseVmStat(text: string): number | undefined {
  const size = /page size of (\d+) bytes/.exec(text)?.[1];
  const pages = (name: string) => Number(new RegExp(`^Pages ${name}:\\s+(\\d+)\\.`, 'm').exec(text)?.[1]);
  const total = pages('free') + pages('inactive') + pages('speculative');
  return size && Number.isFinite(total) ? total * Number(size) : undefined;
}

function readVmStat(): string | undefined {
  try { return execFileSync('/usr/bin/vm_stat', { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return undefined; }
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
export const OWN_OR_SYSTEM: ReadonlySet<string> = new Set([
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
    if (!cells[0] || !Number.isFinite(kb)) continue;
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

/** Every process, read once (tasklist on Windows, ps elsewhere). */
export function readPrograms(platform: NodeJS.Platform = process.platform): Promise<HeavyApp[]> {
  const [command, args, parse] = platform === 'win32'
    ? ['tasklist.exe', ['/fo', 'csv', '/nh'], parseTasklist] as const
    : ['ps', ['-axo', 'rss=,comm='], parsePs] as const;
  return new Promise((resolve, reject) => {
    execFile(command, [...args], { encoding: 'utf8', timeout: 10_000, windowsHide: true, maxBuffer: 4 * MIB }, (error, stdout) => {
      if (error) reject(new WorkforceError('unavailable', 'The process list could not be read.'));
      else resolve(parse(String(stdout)));
    });
  });
}

/** The heaviest other programs; [] on any failure. */
export function readHeavyApps(platform: NodeJS.Platform = process.platform): Promise<HeavyApp[]> {
  return readPrograms(platform).then((apps) => biggest(apps), () => []);
}

/** The biggest other apps, read in the background at most every `everyMs` (only asked while turns wait long). */
export class HeavyApps {
  private value?: HeavyApp[];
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
  list(): HeavyApp[] | undefined {
    const now = this.now();
    if (!this.busy && (now - this.at >= this.everyMs || now < this.at)) {
      this.busy = true;
      this.at = now;
      void this.read().then((apps) => { this.value = apps.length ? apps : undefined; }, () => undefined).finally(() => { this.busy = false; });
    }
    return this.value;
  }
}

/** "chrome (2.4 GB)" – one program and its size, as the person reads it. */
export function appText(app: HeavyApp): string {
  return `${app.name} (${(app.bytes / 1024 ** 3).toFixed(1)} GB)`;
}

/** "chrome (2.4 GB), ChatGPT (1.0 GB)" */
export function appsText(apps: HeavyApp[]): string {
  return apps.map(appText).join(', ');
}
