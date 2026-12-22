// Composition of the memory budget (18.12.2026): the ledger all companies of this PC share (system/pc-memory.ts), the
// guard against a command that takes the PC down (agents/runaway.ts) and the queue of heavy commands (agents/heavy-queue.ts), built on this PC's readings, the engines' processes
// and the late-bound dispatcher. Called once from compose/services.ts before the turn gate, which asks it; it looks at the
// ledger from then on until shutdown (compose/lifecycle.ts 'memory budget').
// Owns: this wiring and this company's name in the ledger. Never: behaviour.

import { totalmem } from 'node:os';
import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';
import type { Supervisor } from '../system/supervisor.ts';
import type { MemoryReadings } from '../system/memory-reading.ts';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { FIRST_FOLDER } from '../../shared/model/companies.ts';
import { addAppNote } from '../agents/app-notes.ts';
import { HeavyQueue } from '../agents/heavy-queue.ts';
import { relieveMemory } from '../agents/memory-relief.ts';
import { criticalMemory, RunawayGuard, spentMemory } from '../agents/runaway.ts';
import { MEMORY_FOLDER, PcMemory } from '../system/pc-memory.ts';
import { listProcesses, usageOf } from '../system/pc-usage.ts';
import { shellCommands } from '../system/shell-job.ts';

/** `companies`: missing in a test profile and without the app above the runtime – this company is then alone. */
export function createPcMemory(s: RuntimeServices, deps: { readings: MemoryReadings; supervisor: Supervisor; companies: AppInfo['companies'] }): PcMemory {
  const { readings, supervisor, companies } = deps;
  const guard = new RunawayGuard({
    now: () => Date.now(),
    runtime: process.pid,
    critical: () => criticalMemory(readings),
    spent: () => spentMemory(readings),
    leases: () => supervisor.leases(),
    shells: shellCommands,
    runs: () => s.dispatcher.activity(),
    tell: async (_agentId, runId, text) => addAppNote(runId, text), // an app note, never a person's line (CEO 19.12.2026)
    list: () => memory.alone(() => listProcesses()),
    end: (processes) => supervisor.endListed(processes),
    warn: (message, data) => s.log.warn(message, data),
  });
  const memory: PcMemory = new PcMemory({
    ...(companies ? { dir: path.join(companies.dir, MEMORY_FOLDER) } : {}),
    id: companies && path.resolve(s.paths.data) !== path.resolve(companies.first) ? path.basename(s.paths.data) : FIRST_FOLDER,
    pid: process.pid,
    now: () => Date.now(),
    total: totalmem(),
    relieve: () => relieveMemory(s),
    inUse: () => readings.inUse(),
    critical: () => criticalMemory(readings),
    measure: async (runtimes) => { const list = await listProcesses(); return list && usageOf(list, runtimes); },
    onHeavy: (heavy, budget) => void guard.saw(heavy, budget).catch((error: unknown) => s.log.warn('a heavy command could not be handled', { error: String(error) })),
  });
  s.pcMemory = memory;
  s.heavyCommands = new HeavyQueue({
    now: () => Date.now(),
    free: () => readings.available(), commit: () => readings.commitFree(), pressured: () => readings.pressured(),
    others: () => memory.heavy(),
    tell: (starts) => memory.tellHeavy(starts),
    log: (message, data) => s.log.info(message, data),
  });
  memory.start();
  return memory;
}
