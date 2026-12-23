// Autark's memory on the whole PC, one budget for all its companies (18.12.2026, Stanislaus: "Die App muss ihre eigenen Claude
// Codes oder sich selbst begrenzen, dass sie nicht unlimitiert Arbeitsspeicher frisst"). Each company is an app process of its
// own with its own turn gate (agents/dispatch-memory.ts); five gates that know nothing of each other each let one more turn in
// while memory is critical, and only the one that needs memory let go of its idle processes.
// - The ledger: one small file per company, "<first> Companies/.memory/<company>.json" – its runtime's pid, the start times of its
//   turns, when it last asked for relief, the last measurement. Each company writes only its own file, so
//   no write can get lost; one that failed is made good at the next beat.
// - An entry counts while its process lives and its heartbeat is fresh (STALE_MS). A missing, broken or old file counts as a
//   company without turns: it can hold nobody. Without that folder (headless, a test profile) this company is alone.
// - The budget follows from the PC's RAM alone, so every company has the same one without asking, and nobody sets it
//   (19.12.2026: the setting ai.memoryGb is gone; the `gb` an older version still writes into its entry is not read).
// - Relief one company asks for, every company gives (its idle engines and hidden pages), also a quiet one.
// - The measurement (pc-usage.ts) is taken by one company for all, once a minute, only while turns work, and not at all while
//   the whole PC uses less than the budget. What in it may be a heavy command goes to the company it runs below
//   (agents/runaway.ts), which looks for itself before it acts on it.
// - The start times of its heavy commands (agents/heavy-queue.ts) stand there too: while memory is low, one at a time starts on
//   the whole PC.
// - Listing all processes takes a short PC about 2 s of work, so one company does it at a time (alone, `measuringAt`).
// Owns: the ledger, the budget and when the PC is measured. Never: decides which turn starts (the gate does) or ends a process.

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { MEMORY_LEAST_GB } from '../../shared/model/system.ts';
import { writeAtomic } from '../root/text-doc.ts';
import { LIST_TIMEOUT_MS, type HeavyCommand, type PcUsage } from './pc-usage.ts';

const GIB = 1024 ** 3;
export const MEMORY_FOLDER = '.memory';
/** Every company looks at the ledger this often; a turn at the gate reads it at once. */
export const BEAT_MS = 10_000;
/** The heartbeat of a company at work, and the age from which its entry no longer counts. */
const HEARTBEAT_MS = 60_000;
export const STALE_MS = 3 * HEARTBEAT_MS;
/** The PC is measured this often while turns work … */
export const MEASURE_MS = 60_000;
/** … and twice as often while Autark is over its budget, so waiting parts start soon after memory is back. */
const MEASURE_OVER_MS = 30_000;
/** … and at every beat while memory is critical: a command can use up what is left within seconds (agents/runaway.ts). */
const MEASURE_CRITICAL_MS = BEAT_MS / 2;
/** Another company's listing that is older than this was given up. */
const LISTING_MS = LIST_TIMEOUT_MS + 5_000;

/** What all of Autark may hold: half of this PC's RAM, MEMORY_LEAST_GB at least. */
export function budgetOf(total: number): number {
  return Math.max(MEMORY_LEAST_GB * GIB, total / 2);
}

/**
 * A command that holds this much alone may be the one that takes the PC down (agents/runaway.ts). It was half the budget until
 * 22.12.2026: 3 GB on a 12 GB PC, where two commands of 2.1 and 2.5 GB used up Windows' commit unseen and Autark's runtime died.
 */
export const heavyFrom = (budget: number): number => budget / 4;

export interface PcLook { turns: number[]; use?: { bytes: number; ageMs: number; budget: number } }

/** What a company's turn gate asks and tells here (agents/dispatch-memory.ts). Ages, not times: each gate has its own clock. */
export interface PcTurns {
  /** The other companies now: how long ago each of their turns started, and what all of Autark holds and may hold (absent while unknown). */
  look(): PcLook;
  /** This company's turns at work and how long ago each started. */
  tell(turns: ReadonlyMap<string, number>): void;
  /** This company frees its own memory: the others do the same. */
  askRelief(): void;
}

interface Measured extends PcUsage { at: number }
interface Entry { pid: number; at: number; turns: number[]; /** Its heavy commands at work, by start; an older version writes none. */ heavy?: number[]; reliefAt?: number; used?: Measured; /** It lists the PC's processes since then. */ measuringAt?: number }

export interface PcMemoryDeps {
  /** The folder all companies share (AppInfo.companies.dir/.memory); undefined: this company is alone. */
  dir?: string;
  /** This company's file name (folderOf). */
  id: string;
  /** The runtime's process. */
  pid: number;
  /** The wall clock – the one clock the companies share. */
  now: () => number;
  alive?: (pid: number) => boolean;
  /** This PC's RAM in bytes. */
  total: number;
  relieve: () => Promise<unknown>;
  /** What the whole PC uses now, in the unit `measure` counts; undefined: unknown. */
  inUse: () => number | undefined;
  /** Programs may die of missing memory now (agents/runaway.ts criticalMemory). */
  critical?: () => boolean;
  /** What the companies with these runtimes hold (pc-usage.ts usageOf). */
  measure: (runtimes: number[]) => Promise<PcUsage | undefined>;
  /** A new measurement: what below this runtime may be a heavy command (heavyFrom; also none). */
  onHeavy?: (heavy: HeavyCommand[], budget: number) => void;
}

export class PcMemory implements PcTurns {
  /** What all of Autark may hold on this PC. */
  readonly budget: number;
  private readonly deps: PcMemoryDeps;
  private readonly own: Entry;
  /** Start times of the turns at work, by run. */
  private readonly started = new Map<string, number>();
  private timer?: NodeJS.Timeout;
  /** The last listing this company began, also one that failed. */
  private listedAt = -Infinity;
  private listing = false;
  /** The last write failed: the others still see the entry before it. */
  private unwritten = false;
  /** The newest relief request answered, and the newest measurement looked at. */
  private answered: number;
  private seen = 0;

  constructor(deps: PcMemoryDeps) {
    this.deps = deps;
    this.budget = budgetOf(deps.total);
    this.answered = deps.now();
    this.own = { pid: deps.pid, at: this.answered, turns: [] };
  }

  /** The others learn this company's process (the measurement needs it) and it begins to look at the ledger. */
  open(): void { this.write(); }

  start(): void {
    this.open();
    this.timer = setInterval(() => this.beat(), BEAT_MS);
    this.timer.unref?.();
  }

  stop(): void { clearInterval(this.timer); }

  look(): PcLook {
    const now = this.deps.now();
    const others = this.read();
    const used = this.newest(others);
    const ageMs = used ? now - used.at : Infinity;
    return {
      turns: others.flatMap((entry) => (now - entry.at <= STALE_MS ? entry.turns.map((at) => Math.max(0, now - at)) : [])),
      ...(used && ageMs <= STALE_MS ? { use: { bytes: used.bytes, ageMs: Math.max(0, ageMs), budget: this.budget } } : {}),
    };
  }

  /** This company's turns at work and how long ago each started – after every change at the gate. */
  tell(turns: ReadonlyMap<string, number>): void {
    const now = this.deps.now();
    let changed = false;
    for (const runId of this.started.keys()) if (!turns.has(runId)) changed = this.started.delete(runId);
    for (const [runId, ageMs] of turns) if (!this.started.has(runId)) { this.started.set(runId, now - ageMs); changed = true; }
    if (!changed) return;
    this.own.turns = [...this.started.values()];
    this.write();
  }

  /** This company's heavy commands at work, by their start. */
  tellHeavy(starts: number[]): void {
    this.own.heavy = starts;
    this.write();
  }

  /** How long the heavy commands of the other companies run. */
  heavy(): number[] {
    const now = this.deps.now();
    return this.read().flatMap((entry) => (now - entry.at <= STALE_MS ? (entry.heavy ?? []).map((at) => Math.max(0, now - at)) : []));
  }

  /** This company's gate is short of memory and frees its own: the others do the same. */
  askRelief(): void {
    this.answered = this.own.reliefAt = this.deps.now();
    this.write();
  }

  beat(): void {
    const now = this.deps.now();
    const others = this.read();
    if (this.unwritten || ((this.own.turns.length || this.own.heavy?.length) && now - this.own.at >= HEARTBEAT_MS)) this.write();
    const asked = Math.max(0, ...others.map((entry) => entry.reliefAt ?? 0));
    if (asked > this.answered) {
      this.answered = asked;
      void this.deps.relieve().catch(() => undefined);
    }
    const used = this.newest(others);
    this.hear(used);
    this.measure(now, used, others);
  }

  /** A measurement not looked at yet: what in it may be a heavy command of this company. */
  private hear(used: Measured | undefined): void {
    if (!used || used.at <= this.seen) return;
    this.seen = used.at;
    if (this.deps.now() - used.at <= MEASURE_OVER_MS) this.deps.onHeavy?.(used.heavy.filter((one) => one.runtime === this.own.pid), this.budget);
  }

  private measure(now: number, used: Measured | undefined, others: Entry[]): void {
    if (this.listing || !this.own.turns.length) return;
    const { budget } = this;
    const inUse = this.deps.inUse(); // at every beat: the reading the runaway guard compares stays fresh
    if (inUse !== undefined && inUse < budget) return;
    const every = this.deps.critical?.() ? MEASURE_CRITICAL_MS : used && used.bytes > budget ? MEASURE_OVER_MS : MEASURE_MS;
    if (now - Math.max(used?.at ?? -Infinity, this.listedAt) < every) return; // listedAt: a failed try counts too
    void this.alone(async () => {
      const usage = await this.deps.measure([this.own.pid, ...others.map((entry) => entry.pid)]);
      if (usage) this.own.used = { bytes: usage.bytes, heavy: usage.heavy.filter((one) => one.bytes >= heavyFrom(budget)), at: this.deps.now() };
      return usage;
    }).then((usage) => { if (usage) this.hear(this.own.used); }); // its own at once, the other companies' at the next beat
  }

  /**
   * One listing of the PC's processes at a time, all companies together: undefined while another one lists, or when `list`
   * fails. Two that begin at the same moment both let go; each tries again at its next beat. `measured` false: the listing is
   * for something else (agents/quiet-commands.ts), so the next measurement comes when it is due.
   */
  async alone<T>(list: () => Promise<T | undefined>, measured = true): Promise<T | undefined> {
    if (this.listing || this.othersList()) return undefined;
    this.listing = true;
    this.own.measuringAt = this.deps.now();
    this.write();
    try {
      if (this.othersList()) return undefined;
      if (measured) this.listedAt = this.own.measuringAt;
      return await list();
    } catch { return undefined; } finally {
      this.listing = false;
      delete this.own.measuringAt;
      this.write();
    }
  }

  private othersList(): boolean {
    const now = this.deps.now();
    return this.read().some(({ measuringAt }) => measuringAt !== undefined && now - measuringAt < LISTING_MS);
  }

  private newest(others: Entry[]): Measured | undefined {
    let newest = this.own.used;
    for (const { used } of others) if (used && used.at > (newest?.at ?? 0)) newest = used;
    return newest;
  }

  /** The entries of the other companies whose process lives; a file nobody can read is no entry. */
  private read(): Entry[] {
    const { dir, id } = this.deps;
    if (!dir) return [];
    let files: string[];
    try { files = readdirSync(dir); } catch { return []; }
    return files.flatMap((file) => {
      if (!file.endsWith('.json') || file === `${id}.json`) return [];
      try {
        const entry = entryOf(JSON.parse(readFileSync(path.join(dir, file), 'utf8')), this.deps.now());
        return entry && entry.pid !== this.own.pid && (this.deps.alive ?? lives)(entry.pid) ? [entry] : [];
      } catch { return []; }
    });
  }

  private write(): void {
    this.own.at = this.deps.now();
    if (!this.deps.dir) return;
    try { writeAtomic(path.join(this.deps.dir, `${this.deps.id}.json`), JSON.stringify(this.own)); this.unwritten = false; } catch { this.unwritten = true; } // the next beat tries again
  }
}

/** A file's entry, undefined when it is none; a time ahead of the clock (it was set back) counts as now. */
function entryOf(value: unknown, now: number): Entry | undefined {
  const given = value as Partial<Entry> | null;
  const time = (at: unknown): number | undefined => (typeof at === 'number' && Number.isFinite(at) ? Math.min(at, now) : undefined);
  const at = time(given?.at);
  if (!given || at === undefined || !Number.isSafeInteger(given.pid) || given.pid! <= 0 || !Array.isArray(given.turns)) return undefined;
  const used = given.used;
  const usedAt = time(used?.at);
  const reliefAt = time(given.reliefAt);
  const measuringAt = time(given.measuringAt);
  return {
    pid: given.pid!, at, turns: given.turns.flatMap((turn) => time(turn) ?? []),
    ...(Array.isArray(given.heavy) ? { heavy: given.heavy.flatMap((start) => time(start) ?? []) } : {}),
    ...(reliefAt !== undefined ? { reliefAt } : {}),
    ...(measuringAt !== undefined ? { measuringAt } : {}),
    ...(used && usedAt !== undefined && typeof used.bytes === 'number' && used.bytes >= 0 ? { used: { at: usedAt, bytes: used.bytes, heavy: Array.isArray(used.heavy) ? used.heavy.filter(isHeavy) : [] } } : {}),
  };
}

function isHeavy(value: unknown): value is HeavyCommand {
  const one = value as Partial<HeavyCommand> | null;
  return Boolean(one) && [one!.runtime, one!.root, one!.pid, one!.bytes].every(Number.isFinite) && typeof one!.name === 'string' && (one!.created === undefined || Number.isFinite(one!.created));
}

function lives(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}
