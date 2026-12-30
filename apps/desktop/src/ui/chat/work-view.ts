// How the jobs of a chat stand in the small piece above its composer (WorkView.tsx), pure: first what needs the person, one line
// however much it is, then up to three jobs, one line each; more than three: two and "3 more". So it is never higher than four lines,
// whatever is going on, and always shows that somebody works (Stanislaus 28.12.2026: "it can simply contain just what it needs right
// now"). The jobs keep the order of jobs.ts, so nothing changes places under the person's eyes.
// Owns: which job stands where and the words of the line that stands for the rest. Never: which jobs there are (jobs.ts), the store, the DOM or a clock.

import { foldText, type ChatJob } from './jobs.ts';

/** Lines for the work itself, the last one ("3 more") among them. */
export const LINES = 3;

export interface WorkSource {
  /** What needs the person or works now, in order (jobs.ts foldJobs). */
  rows: readonly ChatJob[];
  /** What waits, is paused or is open, where it is to stand at all. */
  folded: readonly ChatJob[];
  /** Jobs the person opened: always in sight. */
  opened?: ReadonlySet<string>;
  /** The person opened the whole list. */
  all?: boolean;
}

export interface Arranged {
  needs: ChatJob[];
  lines: ChatJob[];
  /** The jobs the last line stands for; empty: there is no last line. */
  rest: ChatJob[];
  words: string;
}

export function arrange(source: WorkSource): Arranged {
  const { rows, folded, opened, all = false } = source;
  const needs = rows.filter((job) => job.state === 'needs-you');
  const working = rows.filter((job) => job.state !== 'needs-you');
  if (all) return { needs, lines: [...working, ...folded], rest: [], words: '' };

  const rank = (job: ChatJob) => (opened?.has(job.key) ? 0 : job.run?.waiting ? 2 : 1); // what is open stays, what only waits gives way
  const first = [...working].sort((a, b) => rank(a) - rank(b));
  const room = working.length + (folded.length ? 1 : 0) > LINES ? Math.max(LINES - 1, first.filter((job) => !rank(job)).length) : LINES;
  const kept = new Set(first.slice(0, room));
  const hidden = working.filter((job) => !kept.has(job));
  return {
    needs,
    lines: working.filter((job) => kept.has(job)),
    rest: [...hidden, ...folded],
    words: [hidden.length ? `${hidden.length} more` : '', foldText(folded, true)].filter(Boolean).join('\u00a0· '),
  };
}
