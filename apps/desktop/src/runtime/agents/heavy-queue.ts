// Heavy commands of the agents (builds, tests, type checks – tools/builtin/heavy-command.ts) start one after another while
// memory is low. 23.12.2026 (2.1.131; Stanislaus: "die App muss sich selbst begrenzen"): the turn gate holds turns, but a turn
// at work starts commands as it likes. On a 12 GB PC the commands held twice the RAM of all agent engines together, and on
// 22.12.2026 two or more heavy ones ran side by side in 239 of 561 minutes.
// - With enough memory every command starts at once. Low (LOW_RAM, LOW_COMMIT of the turn gate): one waits while another heavy
//   command of Autark is at work, in whichever company (the shared ledger, system/pc-memory.ts). Critical: it waits as well.
// - What started moments ago counts with what such a command takes, because the readings do not show it yet.
// - None waits longer than HEAVY_MAX_MS, and one that runs longer than that (a server, a hanging test) holds nobody.
// - A command of a turn a person waits on never waits; the others count it.
// Owns: when a heavy command may start. Never: stops a running command, or decides which command is heavy.

import { CRITICAL_BYTES, CRITICAL_RAM_BESIDE_COMMIT, LOW_COMMIT, LOW_RAM } from './dispatch-memory.ts';

const MIB = 1024 ** 2;
/** What a heavy command takes soon after its start: a type check of Autark 614–627 MiB (23.12.2026). */
const HEAVY_TAKES = 640 * MIB;
const HEAVY_WINDOW_MS = 30_000;
const RECHECK_MS = 3000;
/** A heavy command starts after this long anyway, one per OVERDUE_STEP_MS. */
export const HEAVY_MAX_MS = 10 * 60_000;
const OVERDUE_STEP_MS = 60_000;

export interface HeavyQueueDeps {
  /** The wall clock: the companies compare start times. */
  now: () => number;
  /** RAM available, and on Windows the commit still free, in bytes. */
  free: () => number;
  commit: () => number | undefined;
  /** Linux/macOS: the system already reclaims hard. */
  pressured?: () => boolean;
  /** How long the heavy commands of the other companies run. */
  others: () => number[];
  /** The start times of this company's heavy commands, after every change. */
  tell: (starts: number[]) => void;
  log?: (message: string, data: Record<string, unknown>) => void;
  schedule?: (check: () => void) => () => void;
}

type Release = () => void;
/** `release`: it may start now. `wait`: resolves with the release once it may, or undefined when it was cancelled first. */
export type HeavyPlace = { release: Release; wait?: undefined } | { release?: undefined; wait: Promise<Release | undefined> };
type Why = 'critical' | 'another';
interface Waiter { at: number; person: boolean; why?: Why; start: (release: Release) => void }

export class HeavyQueue {
  private readonly deps: HeavyQueueDeps;
  private readonly queue = new Set<Waiter>();
  /** Start times of the heavy commands at work here. */
  private readonly active = new Map<symbol, number>();
  private overdueAt = -Infinity;
  private stopCheck?: () => void;

  constructor(deps: HeavyQueueDeps) { this.deps = deps; }

  get waiting(): number { return this.queue.size; }

  enter(command: { person?: boolean; signal: AbortSignal }): HeavyPlace {
    const { promise, resolve } = Promise.withResolvers<Release | undefined>();
    if (command.signal.aborted) return { wait: Promise.resolve(undefined) };
    let now: Release | undefined;
    const cancel = () => { this.queue.delete(waiter); resolve(undefined); this.check(); };
    const waiter: Waiter = {
      at: this.deps.now(), person: command.person === true,
      start: (release) => { command.signal.removeEventListener('abort', cancel); now = release; resolve(release); },
    };
    this.queue.add(waiter);
    command.signal.addEventListener('abort', cancel, { once: true });
    this.check();
    return now ? { release: now } : { wait: promise };
  }

  private check(): void {
    this.stopCheck?.();
    this.stopCheck = undefined;
    const now = this.deps.now();
    for (const waiter of [...this.queue].sort((a, b) => Number(b.person) - Number(a.person))) {
      const why = waiter.person ? undefined : this.held(now);
      if (why && !this.overdue(waiter, now)) {
        if (!waiter.why) this.deps.log?.('heavy command waits', { why, ...this.memory() });
        waiter.why ??= why;
        break; // first come, first served
      }
      this.begin(waiter, now);
    }
    if (!this.queue.size) return;
    this.stopCheck = (this.deps.schedule ?? later)(() => this.check());
  }

  private begin(waiter: Waiter, now: number): void {
    this.queue.delete(waiter);
    const key = Symbol('heavy command');
    this.active.set(key, now);
    this.deps.tell([...this.active.values()]);
    if (waiter.why) this.deps.log?.('heavy command starts after waiting', { why: waiter.why, waitedMs: now - waiter.at, ...this.memory() });
    waiter.start(() => {
      if (!this.active.delete(key)) return;
      this.deps.tell([...this.active.values()]);
      this.check();
    });
  }

  /** Why no further heavy command starts now. */
  private held(now: number): Why | undefined {
    const ages = [...[...this.active.values()].map((at) => now - at), ...this.deps.others()];
    const coming = ages.filter((age) => age < HEAVY_WINDOW_MS).length * HEAVY_TAKES;
    const commit = this.deps.commit();
    const free = this.deps.free() - coming;
    const below = (ram: number, reserved: number) => free < ram || (commit !== undefined && commit - coming < reserved);
    if (this.deps.pressured?.() || below(commit === undefined ? CRITICAL_BYTES : CRITICAL_RAM_BESIDE_COMMIT, CRITICAL_BYTES)) return 'critical';
    return below(LOW_RAM, LOW_COMMIT) && ages.some((age) => age < HEAVY_MAX_MS) ? 'another' : undefined;
  }

  private overdue(waiter: Waiter, now: number): boolean {
    if (now - waiter.at < HEAVY_MAX_MS || now - this.overdueAt < OVERDUE_STEP_MS) return false;
    this.overdueAt = now;
    return true;
  }

  private memory(): Record<string, number> {
    const commit = this.deps.commit();
    return { freeMiB: Math.round(this.deps.free() / MIB), ...(commit !== undefined ? { commitFreeMiB: Math.round(commit / MIB) } : {}), atWork: this.active.size + this.deps.others().length, waiting: this.queue.size };
  }
}

function later(check: () => void): () => void {
  const timer = setTimeout(check, RECHECK_MS);
  timer.unref?.();
  return () => clearTimeout(timer);
}
