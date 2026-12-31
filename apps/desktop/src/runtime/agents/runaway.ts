// A command that takes the PC down (18.12.2026, the memory budget): one program an agent started – a build, a test run, a
// script in a loop, a huge file read as text – holds a large share of what all of Autark may hold (system/pc-memory.ts heavyFrom)
// while memory is critical.
// Windows then refuses allocations and every program dies, the turn with it, so the command goes instead:
// - a command is what the shell tool runs (system/shell-job.ts) or a shell below an engine that carries a turn. An App's server,
//   a sign-in and any other process of the runtime is none, also behind `cmd /c` or npx, nor is anything below it;
// - first the turn it belongs to hears it and can end or shrink it itself; of a background command that outlived its turn, what
//   runs of the same agent now. Nobody else: until 24.12.2026 every turn at work read that a command of its own took the memory;
// - a later measurement that finds the same command still that big and memory still critical ends it, GRACE_MS to WARNING_MS
//   after the warning. An older warning has expired – the turn may have answered it long ago – and it is warned anew;
// - once Windows' commit is nearly gone (SPENT_BYTES) there is no grace: the biggest one ends at the first measurement and its turn
//   hears it then (22.12.2026: one took 1.8 GB in 3 s, and with 26 MB left Autark's runtime died before any warning);
// - the measurement is up to half a minute old and may come from another company, so it only raises the question: what ends
//   is read from a fresh list of this runtime's own processes, and nothing when that list no longer shows the command.
// No pause: a paused program gives no memory back. On Windows a job limit stands behind all this for the shell tool's commands
// (system/shell-job.ts, 31.12.2026: one test took 13 GB between two measurements). It bites where no
// warning helps any more: below SPENT_BYTES, or past half of the PC's RAM once none is free. A fixed size would fail honest builds.
// Owns: that decision and its words. Never: ends an engine, a turn, an App or a browser (pc-usage.ts leaves browsers out).

import type { ShellOwner } from '../system/shell-job.ts';
import { commandsOf, processesOf, type HeavyCommand, type UsageRow } from '../system/pc-usage.ts';
import { appText, type MemoryReadings } from '../system/memory-reading.ts';
import { heavyFrom } from '../system/pc-memory.ts';
import { CRITICAL_BYTES } from './dispatch-memory.ts';

/** The turn has at least this long to end the command itself … */
export const GRACE_MS = 30_000;
/** … and the warning holds this long: two measurements a minute apart and their reading fit in. */
export const WARNING_MS = 2 * 60_000;
/** Windows' commit still available below which any program's next allocation may fail. */
export const SPENT_BYTES = CRITICAL_BYTES / 2;

/**
 * Programs may die of missing memory now. Where Windows' commit is known it alone says so: with little RAM free Windows still
 * pages, and nothing has to end for that.
 */
export function criticalMemory(readings: Pick<MemoryReadings, 'commit' | 'available' | 'pressured'>): boolean {
  const commit = readings.commit();
  return commit !== undefined ? commit < CRITICAL_BYTES : readings.available() < CRITICAL_BYTES || readings.pressured();
}

/** Windows' commit is nearly gone; false where it is not known. */
export function spentMemory(readings: Pick<MemoryReadings, 'commit'>): boolean {
  return (readings.commit() ?? Infinity) < SPENT_BYTES;
}

export interface RunawayDeps {
  now: () => number;
  /** This runtime's process. */
  runtime: number;
  /** Memory is critical now (criticalMemory). */
  critical: () => boolean;
  /** … and nearly gone (spentMemory): no grace any more. */
  spent: () => boolean;
  /** The runtime's child processes; owner "claude:run_…", `turn`: an engine that carries one. */
  leases: () => ReadonlyArray<{ pid?: number; owner: string; turn?: boolean }>;
  /** The shell tool's commands that run now, by the process the runtime started, and whose each is. */
  shells: () => ReadonlyMap<number, ShellOwner>;
  /** The turns here; `queued`: it has not started yet. */
  runs: () => ReadonlyArray<{ agentId: string; runId: string; queued?: unknown }>;
  tell: (agentId: string, runId: string, text: string) => Promise<unknown>;
  /** All processes now; undefined when they cannot be listed at the moment. */
  list: () => Promise<readonly UsageRow[] | undefined>;
  /** Ends exactly these processes; how many ended. */
  end: (processes: readonly UsageRow[]) => Promise<number>;
  warn: (message: string, data: Record<string, unknown>) => void;
}

type Turn = ReturnType<RunawayDeps['runs']>[number];
const same = (a: Pick<HeavyCommand, 'pid' | 'created'>, b: Pick<HeavyCommand, 'pid' | 'created'>) => a.pid === b.pid && a.created === b.created;

export class RunawayGuard {
  private readonly deps: RunawayDeps;
  /** The command its turn was told of, and when. */
  private told?: { pid: number; created?: number; at: number };
  private ending = false;

  constructor(deps: RunawayDeps) { this.deps = deps; }

  /** A new measurement found these below this runtime (also none): each may be a command. */
  async saw(found: readonly HeavyCommand[], budget: number): Promise<void> {
    if (this.ending) return;
    const heavy = this.heavy(found, budget);
    const told = this.told;
    const still = told && heavy.find((one) => same(one, told));
    if (heavy[0] && this.deps.spent()) return this.end(heavy[0], budget);
    const age = still ? this.deps.now() - told.at : -1;
    if (still && age >= 0 && age < GRACE_MS) return;
    if (still && age >= GRACE_MS && age <= WARNING_MS) return this.end(still, budget);
    this.told = undefined;
    const command = still ?? heavy[0];
    if (!command) return;
    this.told = { pid: command.pid, created: command.created, at: this.deps.now() };
    this.deps.warn('a command takes the memory of this PC', { ...command });
    await this.tell(this.turnsOf(command), `This PC is almost out of memory, and a command a turn of mine started holds a lot of it: ${nameOf(command)}. If it is mine, I end it or make it smaller now. Autark ends it in about a minute if it is still that big; my turn goes on.`);
  }

  private async end(seen: HeavyCommand, budget: number): Promise<void> {
    this.ending = true;
    try {
      const list = await this.deps.list();
      if (!list) return; // the next measurement tries again while the warning holds
      this.told = undefined;
      const command = this.heavy(commandsOf(list, this.deps.runtime), budget).find((one) => same(one, seen));
      if (!command) { this.deps.warn('a heavy command is not ended: it is gone, smaller or memory is back', { ...seen }); return; }
      const turns = this.turnsOf(command); // once it has ended nobody knows whose it was
      const count = await this.deps.end(processesOf(list, command.pid));
      if (!count) { this.deps.warn('a heavy command could not be ended', { ...command }); return; }
      this.deps.warn('command ended: it took the memory of this PC', { ...command, processes: count });
      await this.tell(turns, `Autark ended a command because this PC was out of memory: ${nameOf(command)}. If it was mine, I run it again in smaller pieces (fewer workers, part of the files), and check first what it had already written.`);
    } finally { this.ending = false; }
  }

  /** The heavy commands of this runtime's turns while memory is critical, biggest first. */
  private heavy(found: readonly HeavyCommand[], budget: number): HeavyCommand[] {
    const big = found.filter((one) => one.runtime === this.deps.runtime && one.bytes >= heavyFrom(budget));
    if (!big.length || !this.deps.critical()) return [];
    const shells = this.deps.shells();
    const engines = new Set(this.deps.leases().flatMap((lease) => (lease.turn && lease.pid ? [lease.pid] : [])));
    return big.filter((one) => shells.has(one.root) || (engines.has(one.root) && one.pid !== one.root)).sort((a, b) => b.bytes - a.bytes);
  }

  /** The turns that hear of it: the one that started it, else what runs of its agent. An engine that carries several turns
   *  (Codex) does not tell whose it is: every turn at work. */
  private turnsOf(command: HeavyCommand): Turn[] {
    const atWork = this.deps.runs().filter((run) => !run.queued);
    const shell = this.deps.shells().get(command.root);
    const engine = this.deps.leases().find((lease) => lease.pid === command.root)?.owner;
    const own = atWork.filter((run) => (shell ? run.runId === shell.runId : engine?.endsWith(`:${run.runId}`)));
    return own.length ? own : shell ? atWork.filter((run) => run.agentId === shell.agentId) : atWork;
  }

  private async tell(turns: readonly Turn[], text: string): Promise<void> {
    await Promise.all(turns.map((run) => this.deps.tell(run.agentId, run.runId, text).catch(() => undefined)));
  }
}

const nameOf = (command: HeavyCommand) => `${appText(command)}, process ${command.pid}`;
