// Autark's memory on the whole PC, one budget for all its companies (18.12.2026, Stanislaus: "Die App muss ihre eigenen Claude
// Codes oder sich selbst begrenzen, dass sie nicht unlimitiert Arbeitsspeicher frisst"). Each company is an app process of its
// own with its own turn gate (agents/dispatch-memory.ts); five gates that know nothing of each other each let one more turn in
// while memory is critical, and only the one that needs memory let go of its idle processes.
// - The ledger: one small file per company, "<first> Companies/.memory/<company>.json" – its runtime's pid, the start times of its
//   turns, the budget set in it, when it last asked for relief, the last measurement. Each company writes only its own file, so
//   no write can get lost.
// - An entry counts while its process lives and its heartbeat is fresh (STALE_MS). A missing, broken or old file counts as a
//   company without turns: it can hold nobody. Without that folder (headless, a test profile) this company is alone.
// - The budget is set in a company's settings and holds for all: the smallest number set counts.
// - Relief one company asks for, every company gives (its idle engines and hidden pages), also a quiet one.
// - The measurement (pc-usage.ts) is taken by one company for all, once a minute, only while turns work, and not at all while
//   the whole PC uses less than the budget. Its heaviest command goes to the company it belongs to (agents/runaway.ts).
// Owns: the ledger, the budget and when the PC is measured. Never: decides which turn starts (the gate does) or ends a process.

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { writeAtomic } from '../root/text-doc.ts';
import type { HeavyCommand, PcUsage } from './pc-usage.ts';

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
/** 18.12.2026: five idle companies alone hold about 1.4 GB on Windows; a smaller budget would only ever hold parts back. */
const LEAST_BUDGET = 3 * GIB;

/** What all of Autark may hold: `gb` as the person set it (settings ai.memoryGb), else half of this PC's RAM. */
export function budgetOf(total: number, gb: number): number {
  return gb > 0 ? gb * GIB : Math.max(LEAST_BUDGET, total / 2);
}

/** What a company's turn gate asks and tells here (agents/dispatch-memory.ts). Ages, not times: each gate has its own clock. */
export interface PcTurns {
  /** How long ago each turn at work in the other companies started. */
  others(): number[];
  /** What all of Autark holds and may hold; undefined while unknown. */
  use(): { bytes: number; ageMs: number; budget: number } | undefined;
  /** This company's turns at work and how long ago each started. */
  tell(turns: ReadonlyMap<string, number>): void;
  /** This company frees its own memory: the others do the same. */
  askRelief(): void;
}

interface Measured extends PcUsage { at: number }
interface Entry { pid: number; at: number; turns: number[]; gb: number; reliefAt?: number; used?: Measured }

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
  /** The budget set in this company (settings ai.memoryGb, 0 = automatic). */
  limitGb: () => number;
  relieve: () => Promise<unknown>;
  /** What the whole PC uses now, in the unit `measure` counts; undefined: unknown. */
  inUse: () => number | undefined;
  /** What the companies with these runtimes hold (pc-usage.ts readUsage). */
  measure: (runtimes: number[]) => Promise<PcUsage | undefined>;
  /** A new measurement's heaviest command, when it is this company's. */
  onHeavy?: (heavy: HeavyCommand, budget: number) => void;
}

export class PcMemory implements PcTurns {
  private readonly deps: PcMemoryDeps;
  private readonly own: Entry;
  /** Start times of the turns at work, by run. */
  private readonly started = new Map<string, number>();
  private timer?: NodeJS.Timeout;
  private measuredAt = -Infinity;
  private measuring = false;
  /** The newest relief request answered, and the newest measurement looked at. */
  private answered: number;
  private seen = 0;

  constructor(deps: PcMemoryDeps) {
    this.deps = deps;
    this.answered = deps.now();
    this.own = { pid: deps.pid, at: this.answered, turns: [], gb: 0 };
  }

  /** The others learn this company's process (the measurement needs it) and it begins to look at the ledger. */
  open(): void { this.write(); }

  start(): void {
    this.open();
    this.timer = setInterval(() => this.beat(), BEAT_MS);
    this.timer.unref?.();
  }

  stop(): void { clearInterval(this.timer); }

  /** How long ago each turn of this PC's other companies started. */
  others(): number[] {
    const now = this.deps.now();
    return this.read().flatMap((entry) => (now - entry.at <= STALE_MS ? entry.turns.map((at) => Math.max(0, now - at)) : []));
  }

  /** What all of Autark holds (the last measurement) and may hold; undefined without a fresh measurement. */
  use(): { bytes: number; ageMs: number; budget: number } | undefined {
    const others = this.read();
    const used = this.newest(others);
    const ageMs = used ? this.deps.now() - used.at : Infinity;
    return used && ageMs <= STALE_MS ? { bytes: used.bytes, ageMs: Math.max(0, ageMs), budget: this.budget(others) } : undefined;
  }

  budget(others = this.read()): number {
    const set = [this.deps.limitGb(), ...others.map((entry) => entry.gb)].filter((gb) => gb > 0);
    return budgetOf(this.deps.total, set.length ? Math.min(...set) : 0);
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

  /** This company's gate is short of memory and frees its own: the others do the same. */
  askRelief(): void {
    this.answered = this.own.reliefAt = this.deps.now();
    this.write();
  }

  beat(): void {
    const now = this.deps.now();
    const others = this.read();
    if (this.own.gb !== this.deps.limitGb() || (this.own.turns.length && now - this.own.at >= HEARTBEAT_MS)) this.write();
    const asked = Math.max(0, ...others.map((entry) => entry.reliefAt ?? 0));
    if (asked > this.answered) {
      this.answered = asked;
      void this.deps.relieve().catch(() => undefined);
    }
    const used = this.newest(others);
    if (used && used.at > this.seen) {
      this.seen = used.at;
      if (used.heavy?.runtime === this.own.pid && now - used.at <= MEASURE_OVER_MS) this.deps.onHeavy?.(used.heavy, this.budget(others));
    }
    this.measure(now, used, others);
  }

  private measure(now: number, used: Measured | undefined, others: Entry[]): void {
    if (this.measuring || !this.own.turns.length) return;
    const budget = this.budget(others);
    const inUse = this.deps.inUse(); // at every beat: the reading the runaway guard compares stays fresh
    if (inUse !== undefined && inUse < budget) return;
    const every = used && used.bytes > budget ? MEASURE_OVER_MS : MEASURE_MS;
    if (now - Math.max(used?.at ?? -Infinity, this.measuredAt) < every) return; // measuredAt: a failed try counts too
    this.measuring = true;
    this.measuredAt = now;
    void this.deps.measure([this.own.pid, ...others.map((entry) => entry.pid)]).then((usage) => {
      if (!usage) return;
      this.own.used = { ...usage, at: this.deps.now() };
      this.write();
    }, () => undefined).finally(() => { this.measuring = false; });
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
    this.own.gb = this.deps.limitGb();
    if (!this.deps.dir) return;
    try { writeAtomic(path.join(this.deps.dir, `${this.deps.id}.json`), JSON.stringify(this.own)); } catch { /* the others see the last entry until it is stale */ }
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
  return {
    pid: given.pid!, at, turns: given.turns.flatMap((turn) => time(turn) ?? []), gb: typeof given.gb === 'number' ? given.gb : 0,
    ...(reliefAt !== undefined ? { reliefAt } : {}),
    ...(used && usedAt !== undefined && typeof used.bytes === 'number' && used.bytes >= 0 ? { used: { at: usedAt, bytes: used.bytes, ...(used.heavy ? { heavy: used.heavy } : {}) } } : {}),
  };
}

function lives(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}
