// What the log says when the runtime ended unasked. 22.12.2026 (a 12 GB PC): "runtime exited with code 4294930435" was all there
// was; it took Windows' event log and a measurement that happened to run to see that the PC had no memory left to give.
// - The code in words: Electron starts no crash reporter here, so a native crash (a failed allocation among them) ends with
//   Crashpad's "no handler connected" and leaves no dump.
// - The memory: on Windows main reads it for the runtime every few seconds while turns work (host-services.ts `memory`), and those
//   readings are kept for TRAIL_MS. The reading after the exit alone, all there is elsewhere, says less: what the runtime held is free by then.
// Owns: these words and that short trail. Never: restarts anything (runtime-host.ts), uploads or writes a dump.

/** As process.getSystemMemoryInfo gives it, in KiB; on Windows swapFree is the commit still available. */
export interface MemoryNow { total: number; free: number; available?: number; fileBacked?: number; purgeable?: number; swapTotal?: number; swapFree?: number }

/** What programs can still have: `free` leaves the cache out on Linux (which names `available`) and on macOS, where a healthy Mac has little of it. */
const freeOf = (info: MemoryNow) => info.available ?? info.free + (info.fileBacked ?? 0) + (info.purgeable ?? 0);

export const TRAIL_MS = 2 * 60_000;

const NAMED = new Map<number, string>([
  [0xffff7003, 'native crash, no crash handler connected, often a failed memory allocation'],
  [0xe0000008, 'out of memory'],
  [0xc0000017, 'out of memory'],
  [0xc000012d, 'out of memory: the commit limit is reached'],
  [0xc0000005, 'access violation'],
  [0xc0000409, 'aborted by its own check'],
  [0xc00000fd, 'stack overflow'],
  [0xc0000374, 'heap corruption'],
  [0xc0000142, 'a program library did not start'],
  [0x80000003, 'breakpoint: a check inside Chromium or Node failed'],
]);

/** "4294930435 (0xFFFF7003, native crash …)"; a small code stays as it is. */
export function exitWords(code: number): string {
  const unsigned = code >>> 0;
  if (unsigned < 0x10000) return String(code);
  const named = NAMED.get(unsigned);
  return `${code} (0x${unsigned.toString(16).toUpperCase().padStart(8, '0')}${named ? `, ${named}` : ''})`;
}

const mib = (kib: number) => `${Math.round(kib / 1024)} MB`;

export class MemoryTrail {
  private readonly source: () => MemoryNow;
  private readonly now: () => number;
  private readings: Array<{ at: number; free: number; commit?: number }> = [];

  constructor(source: () => MemoryNow, now: () => number = Date.now) { this.source = source; this.now = now; }

  /** One reading; it stays in the trail. */
  read(): MemoryNow {
    const info = this.source();
    const at = this.now();
    this.readings = this.readings.filter((one) => at - one.at <= TRAIL_MS && one.at <= at);
    this.readings.push({ at, free: freeOf(info), ...(info.swapTotal ? { commit: info.swapFree } : {}) });
    return info;
  }

  /** Memory now and the lowest of the last TRAIL_MS, in words. */
  words(platform: NodeJS.Platform = process.platform): string {
    const info = this.read();
    const commit = platform === 'win32' && info.swapTotal ? `, ${mib(info.swapFree ?? 0)} of ${mib(info.swapTotal)} commit` : '';
    const before = this.readings.slice(0, -1);
    const last = before.at(-1);
    let low = '';
    if (last) {
      const least = (values: Array<number | undefined>) => mib(Math.min(...values.filter((value) => value !== undefined)));
      low = `; lowest of ${before.length} readings before it: ${least(before.map((one) => one.free))} RAM${commit ? `, ${least(before.map((one) => one.commit))} commit` : ''}, the last one ${Math.round((this.now() - last.at) / 1000)} s ago`;
    }
    return `free now: ${mib(freeOf(info))} of ${mib(info.total)} RAM${commit}${low}`;
  }
}
