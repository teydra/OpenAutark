// How the jobs of a chat stand in its work view, pure: first what needs the person, then the job that matters most (the lead) and
// two more, each one line, and the rest in a few words. So the closed view is never higher than about four lines of text, whatever
// is going on (Stanislaus 28.12.2026: "it can simply contain just what it needs right now"). The small helper proposes the places
// (runtime/chat/glance.ts); without it, or when its words no longer fit the jobs that are here, the view arranges itself. The lead
// keeps its place while it works, so nothing changes places under the person's eyes.
// Owns: which job stands where and the last line's words. Never: which jobs there are (jobs.ts), the store, the DOM or a clock.

import type { RunGlance } from '../../shared/model/runs.ts';
import { foldText, type ChatJob } from './jobs.ts';

/** Lines under the lead that stand without opening the view. */
export const LINES = 2;
/** So many jobs that need the person stand closed; more are told in the last line, first. A question may take two lines. */
export const NEEDS = 2;

export interface WorkSource {
  chatId: string;
  /** What needs the person or works now, in order (jobs.ts foldJobs). */
  rows: readonly ChatJob[];
  /** What waits, is paused or is open. */
  folded: readonly ChatJob[];
  lines: number;
  /** The job that led before. */
  lead?: string;
  /** Jobs the person opened: always in sight. */
  opened?: ReadonlySet<string>;
  /** The person opened the whole view. */
  all?: boolean;
}

export interface Arranged {
  needs: ChatJob[];
  lead?: ChatJob;
  lines: ChatJob[];
  /** The jobs the last line stands for; empty: there is no last line. */
  rest: ChatJob[];
  words: string;
}

const glanceOf = (job: ChatJob, chatId: string): RunGlance | undefined => job.run?.glances?.find((entry) => entry.chatId === chatId);

/** The helper's choice, else the one that led, else one that can show how far it is, else the first that does not wait. */
function leadOf(working: readonly ChatJob[], chatId: string, before?: string): ChatJob | undefined {
  const moving = working.filter((job) => !job.run?.waiting);
  return working.find((job) => glanceOf(job, chatId)?.place === 'lead')
    ?? working.find((job) => job.key === before)
    ?? moving.find((job) => { const glance = glanceOf(job, chatId); return glance?.total !== undefined || glance?.percent !== undefined; })
    ?? moving[0] ?? working[0];
}

/** The helper's sentence, only while exactly the jobs it was written for are the ones it stands for. */
function sumOf(jobs: readonly ChatJob[], chatId: string): string | undefined {
  const first = jobs.length ? glanceOf(jobs[0], chatId) : undefined;
  if (!first?.sum || first.of !== jobs.length) return undefined;
  return jobs.every((job) => glanceOf(job, chatId)?.sum === first.sum) ? first.sum : undefined;
}

export function arrange(source: WorkSource): Arranged {
  const { chatId, rows, folded, all = false, opened } = source;
  const asking = rows.filter((job) => job.state === 'needs-you');
  const working = rows.filter((job) => job.state !== 'needs-you');
  // two questions fill the view: what else runs is told in the last line, unless the person opened it
  const lead = !all && asking.length >= NEEDS ? leadOf(working.filter((job) => opened?.has(job.key)), chatId, source.lead) : leadOf(working, chatId, source.lead);
  const others = working.filter((job) => job !== lead);
  if (all) return { needs: asking, lead, lines: [...others, ...folded], rest: [], words: '' };

  const needs = asking.slice(0, NEEDS);
  const later = asking.slice(NEEDS);
  const stays = (job: ChatJob) => opened?.has(job.key) === true;
  const told = others.filter((job) => !stays(job) && glanceOf(job, chatId)?.place === 'sum');
  const sum = sumOf(told, chatId);
  const first = [...others].sort((a, b) => Number(stays(b)) - Number(stays(a))); // stable: only what is open goes ahead
  const candidates = sum ? first.filter((job) => !told.includes(job)) : first;
  let room = Math.max(source.lines - 2 * needs.length, 0, candidates.filter(stays).length);
  if (!sum && !folded.length && !later.length && candidates.length === room + 1) room++; // a last line for one job would take the room the job itself needs
  const kept = new Set(candidates.slice(0, room));
  const hidden = candidates.filter((job) => !kept.has(job));

  const asks = later.length ? `${later.length} more ${later.length === 1 ? 'needs' : 'need'} you` : '';
  const more = hidden.length ? `${hidden.length} more` : '';
  const still = foldText(folded, rows.length === 0 || later.length > 0 || hidden.length > 0 || sum !== undefined);
  return {
    needs, lead,
    lines: others.filter((job) => kept.has(job)),
    rest: [...later, ...(sum ? told : []), ...hidden, ...folded],
    words: [asks, sum?.replace(/[.\s]+$/, ''), more, still].filter(Boolean).join('\u00a0· '),
  };
}
