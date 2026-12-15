// What an agent's Activity page (AgentActivity.tsx) reads: the log pages merged into one list, newest first, and the
// context as one text to copy. Pure – no signals, no rpc.
// Owns: the log's shape and its merges, the order the page shows, the copied context text. Never: renders or reads.

import type { Run, RunItem } from '../../shared/model/runs.ts';
import type { AgentLogPage } from '../../shared/api/methods-log.ts';
import type { ContextPart } from '../../shared/api/methods.ts';

/** The loaded pages of an agent's log: its runs (oldest first, as the runtime stores them), their items and the cursor of the page before. */
export interface Log { runs: Run[]; items: Map<string, RunItem[]>; before?: number }

export const isLive = (run: Pick<Run, 'status'>): boolean => run.status === 'running' || run.status === 'queued';
const byStart = (a: Run, b: Run) => (a.startedAt ?? 0) - (b.startedAt ?? 0);

/** The page's runs and items as the log (older pages go in front). */
export function fromPage(page: AgentLogPage, older?: Log): Log {
  const items = new Map(older?.items);
  for (const item of page.items) { const list = items.get(item.runId); if (list) list.push(item); else items.set(item.runId, [item]); }
  const known = new Set(page.runs.map((run) => run.id));
  return { runs: [...page.runs, ...(older?.runs.filter((run) => !known.has(run.id)) ?? [])].sort(byStart), items, before: page.before };
}

/** A run that changed or began: replaced in place, or added when it is newer than the loaded pages (older ones belong to a page not read yet). */
export function withRun(log: Log, run: Run): Log {
  const known = log.runs.some((entry) => entry.id === run.id);
  if (!known && log.runs.length && (run.startedAt ?? 0) < (log.runs[0].startedAt ?? 0)) return log;
  return { ...log, runs: known ? log.runs.map((entry) => (entry.id === run.id ? run : entry)) : [...log.runs, run].sort(byStart) };
}

/** The log's runs as the page lists them: the newest turn first. */
export function newestFirst<T>(list: readonly T[]): T[] {
  return list.slice().reverse();
}

export const dayKey = (ms: number | undefined): string => (ms ? new Date(ms).toDateString() : '');

/** The context parts as one text, ready to paste: a header line per part (its title and file), then its text as it is. */
export function contextText(parts: readonly ContextPart[]): string {
  return parts.map((part) => `===== ${part.title} · ${part.file}${part.cut ? ' · end of the file only' : ''} =====\n${part.text}`).join('\n\n');
}
