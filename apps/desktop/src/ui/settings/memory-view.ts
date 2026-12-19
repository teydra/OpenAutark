// Settings › General, "Memory for Autark" (18.12.2026) and "Close programs nobody uses" (19.12.2026): what the field takes and
// what the two hints say, as pure functions. The number that counts comes from the runtime (SystemInfo.memoryBudgetGb): another
// company on the PC may have set less; so does the last cleaning (SystemInfo.lastCleanup).
// Owns: these three. Never: works the budget out itself (runtime/system/pc-memory.ts budgetOf) or decides what closes
// (runtime/system/unused-programs.ts).

import { MEMORY_LEAST_GB, MEMORY_MAX_GB } from '../../shared/model/system.ts';

/** What the field keeps for a number given: 0 = automatic, else MEMORY_LEAST_GB to MEMORY_MAX_GB; one step below the least is automatic. */
export function memoryTaken(given: number, now: number): number {
  const gb = Math.round(given) || 0;
  if (gb <= 0) return 0;
  if (gb < MEMORY_LEAST_GB) return now === MEMORY_LEAST_GB ? 0 : MEMORY_LEAST_GB;
  return Math.min(MEMORY_MAX_GB, gb);
}

/** `set`: this company's number (0 = automatic); `counts`: the one that counts on the PC, absent until the runtime said it. */
export function memoryHint(set: number, counts: number | undefined): string {
  const above = 'Above it, further parts wait';
  if (counts === undefined) return `For all companies, 0 = automatic. ${above}`;
  const why = !set ? ', 0 = automatic' : counts < set ? ', another one set less' : '';
  return `Now ${counts} GB for all companies${why}. ${above}`;
}

/** `decides`: the company is in a mode in which Autark decides itself; `last`: the last cleaning that closed something, `when` in words. */
export function cleanHint(decides: boolean, last: { names: string[]; when: string } | undefined): string {
  if (!decides) return 'Works in Trust AI and Full Autark';
  const before = last ? `. Last: ${last.names.join(', ')}, ${last.when} (logs/pc-cleanup.md)` : '';
  return `When memory is short and nobody used this PC for 30 minutes${before}`;
}
