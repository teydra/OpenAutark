// How the jobs of a chat stand in its work view, pure: first what needs the person, then one job large (the lead), a few as
// lines, and the rest told in one sentence. The small helper proposes the places (runtime/chat/glance.ts); without it, or when
// its words no longer fit the jobs that are here, the view arranges itself. The lead keeps its place while it works, so
// nothing changes places under the person's eyes.
// Owns: which job stands where and the last line's words. Never: which jobs there are (jobs.ts), the store, the DOM or a clock.

import type { RunGlance } from '../../shared/model/runs.ts';
import { foldText, type ChatJob } from './jobs.ts';

/** Lines under the lead that stand without opening the view: in a window, and on a phone. */
export const LINES = 3;
export const LINES_PHONE = 2;

export interface WorkSource {
  chatId: string;
  /** What needs the person or works now, in order (jobs.ts foldJobs). */
  rows: readonly ChatJob[];
  /** What waits, is paused or is open. */
  folded: readonly ChatJob[];
  lines: number;
  nameOf: (job: ChatJob) => string;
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

const NAMES_MAX = 4;
function names(jobs: readonly ChatJob[], nameOf: WorkSource['nameOf']): string {
  const all = [...new Set(jobs.map(nameOf))];
  return all.length > NAMES_MAX ? `${all.slice(0, NAMES_MAX).join(', ')} …` : all.join(', ');
}

export function arrange(source: WorkSource): Arranged {
  const { chatId, rows, folded, nameOf, all = false, opened } = source;
  const needs = rows.filter((job) => job.state === 'needs-you');
  const working = rows.filter((job) => job.state !== 'needs-you');
  const lead = leadOf(working, chatId, source.lead);
  const others = working.filter((job) => job !== lead);
  if (all) return { needs, lead, lines: [...others, ...folded], rest: [], words: '' };

  const stays = (job: ChatJob) => opened?.has(job.key) === true;
  const told = others.filter((job) => !stays(job) && glanceOf(job, chatId)?.place === 'sum');
  const sum = sumOf(told, chatId);
  const first = [...others].sort((a, b) => Number(stays(b)) - Number(stays(a))); // stable: only what is open goes ahead
  const candidates = sum ? first.filter((job) => !told.includes(job)) : first;
  let room = Math.max(source.lines - needs.length, 0, candidates.filter(stays).length);
  if (!sum && !folded.length && candidates.length === room + 1) room++; // a last line for one job would take the room the job itself needs
  const kept = new Set(candidates.slice(0, room));
  const hidden = candidates.filter((job) => !kept.has(job));

  const more = hidden.length ? (sum ? `Also ${names(hidden, nameOf)}` : `${hidden.length} more: ${names(hidden, nameOf)}`) : '';
  const still = foldText(folded, rows.length === 0 || hidden.length > 0 || sum !== undefined);
  return {
    needs, lead,
    lines: others.filter((job) => kept.has(job)),
    rest: [...(sum ? told : []), ...hidden, ...folded],
    words: [sum?.replace(/[.\s]+$/, ''), more, still].filter(Boolean).join('\u00a0· '),
  };
}
