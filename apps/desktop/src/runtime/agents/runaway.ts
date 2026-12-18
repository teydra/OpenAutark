// A command that takes the PC down (18.12.2026, the memory budget): one program an agent started – a build, a test run, a
// script in a loop – holds more than half of what all of Autark may hold (system/pc-memory.ts budget) while memory is critical.
// Windows then refuses allocations and every program dies, the turn with it, so the command goes instead:
// - first the turn it belongs to hears it and can end or shrink it itself;
// - only when the next measurement, half a minute to a minute later, finds the same command still that big and memory still
//   critical, it is ended.
// No job limit and no pause: a limit fails the program at once, without that warning; a paused one gives no memory back.
// Owns: that decision and its words. Never: ends an engine, a turn or a browser (pc-usage.ts leaves them out).

import type { HeavyCommand } from '../system/pc-usage.ts';
import { appText, type MemoryReadings } from '../system/memory-reading.ts';
import { CRITICAL_BYTES } from './dispatch-memory.ts';

/**
 * Programs may die of missing memory now. Where Windows' commit is known it alone says so: with little RAM free Windows still
 * pages, and nothing has to end for that.
 */
export function criticalMemory(readings: Pick<MemoryReadings, 'commit' | 'available' | 'pressured'>): boolean {
  const commit = readings.commit();
  return commit !== undefined ? commit < CRITICAL_BYTES : readings.available() < CRITICAL_BYTES || readings.pressured();
}

export interface RunawayDeps {
  /** Memory is critical now (criticalMemory). */
  critical: () => boolean;
  /** The engines' processes; owner "claude:run_…". */
  leases: () => ReadonlyArray<{ pid?: number; owner: string }>;
  /** The turns here; `queued`: it has not started yet. */
  runs: () => ReadonlyArray<{ agentId: string; runId: string; queued?: unknown }>;
  tell: (agentId: string, runId: string, text: string) => Promise<unknown>;
  end: (pid: number) => Promise<unknown>;
  warn: (message: string, data: Record<string, unknown>) => void;
}

export class RunawayGuard {
  private readonly deps: RunawayDeps;
  /** The command told at the last measurement. */
  private told?: number;

  constructor(deps: RunawayDeps) { this.deps = deps; }

  /** A new measurement found `heavy` as this company's biggest command. */
  async saw(heavy: HeavyCommand, budget: number): Promise<void> {
    const before = this.told;
    this.told = undefined;
    if (heavy.bytes < budget / 2 || !this.deps.critical()) return;
    const what = `${appText(heavy)}, process ${heavy.pid}`;
    if (before !== heavy.pid) {
      this.told = heavy.pid;
      this.deps.warn('a command takes the memory of this PC', { ...heavy });
      await this.tell(heavy, `This PC is almost out of memory, and a command a turn of mine started takes most of what Autark may use: ${what}. If it is mine, I end it or make it smaller now. Autark ends it within a minute if it is still that big; my turn goes on.`);
      return;
    }
    await this.deps.end(heavy.pid);
    this.deps.warn('command ended: it took the memory of this PC', { ...heavy });
    await this.tell(heavy, `Autark ended a command because this PC was out of memory: ${what}. If it was mine, I run it again in smaller pieces (fewer workers, part of the files), and check first what it had already written.`);
  }

  /** The turn whose engine runs the command, else every turn at work (the shell tool's commands name none). */
  private async tell(heavy: HeavyCommand, text: string): Promise<void> {
    const owner = this.deps.leases().find((lease) => lease.pid === heavy.engine && heavy.engine !== undefined)?.owner;
    const atWork = this.deps.runs().filter((run) => !run.queued);
    const own = atWork.filter((run) => owner?.endsWith(`:${run.runId}`));
    await Promise.all((own.length ? own : atWork).map((run) => this.deps.tell(run.agentId, run.runId, text).catch(() => undefined)));
  }
}
