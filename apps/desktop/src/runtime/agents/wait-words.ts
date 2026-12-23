// What a turn says while the turn gate (dispatch-memory.ts) holds it: the short line, the reason as a sentence, and the line of
// a long wait.
// Owns: these words. Never: decides whether a turn waits.
import { appText } from '../system/memory-reading.ts';
import type { WaitNote } from './dispatch-memory.ts';

/**
 * The gate's wait words for a turn held and not started – the status line (dispatch-runs.ts), the live card and the call voice
 * (calls/live/digest.ts) and the long-wait line below read them here (11.12.2026: three copies, one table). `line` is the
 * status text, `why` the reason as a sentence.
 */
export const QUEUE_WORDS: Record<'memory' | 'busy' | 'budget' | 'programs', { line: string; why: string }> = {
  memory: { line: 'Waiting for available memory', why: 'this PC is short of free memory' },
  busy: { line: 'Waiting – Autark is busy', why: 'Autark is busy with many turns on the PC where it works' },
  budget: { line: 'Waiting – Autark uses all the memory it may', why: 'Autark already uses all the memory it may on the PC where it works' },
  programs: { line: 'Waiting for its turn on this phone', why: 'Android allows only a few programs at once on this phone' },
};

/**
 * The live line of a turn that waits long – plain words for the person (07.12.2026: "Waiting on memory" for an hour said nothing).
 * "Waiting 12 min for free memory – the PC where it works is full (0.8 GB free). Autark closed 2 idle engine processes. It starts by itself.
 * Closing chrome (2.4 GB) would help." The GB are those of the limit that holds the turn (WaitNote.short); Autark's own relief is
 * named only when it freed something during this wait.
 */
export function longWaitLine(note: WaitNote): string {
  const minutes = Math.max(1, Math.round((note.waitedMs ?? 0) / 60_000));
  if (note.short === 'busy') return `Waiting ${minutes} min – ${QUEUE_WORDS.busy.why}. It starts by itself.`;
  if (note.short === 'programs') return `Waiting ${minutes} min – ${QUEUE_WORDS.programs.why}. It starts by itself.`;
  if (note.short === 'budget') {
    const numbers = note.usedMiB !== undefined && note.budgetMiB !== undefined ? ` (${(note.usedMiB / 1024).toFixed(1)} of ${(note.budgetMiB / 1024).toFixed(1)} GB)` : '';
    return `Waiting ${minutes} min – ${QUEUE_WORDS.budget.why}${numbers}. It starts by itself.`;
  }
  const freeMiB = note.short === 'commit' && note.commitFreeMiB !== undefined ? note.commitFreeMiB : note.freeMiB;
  const free = note.short === 'pressure' ? '' : ` (${(Math.max(0, freeMiB) / 1024).toFixed(1)} GB free)`;
  const relieved = note.relieved ? ` Autark closed ${note.relieved}.` : '';
  const close = note.apps?.length ? ` Closing ${note.apps.slice(0, 2).map(appText).join(' or ')} would help.` : '';
  return `Waiting ${minutes} min for free memory – the PC where it works is full${free}.${relieved} It starts by itself.${close}`;
}
