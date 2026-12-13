// A queued wake never carries a stale picture (23.1.110 B; Ida, 11.12.2026: a check-in stamped 11:35 and delivered 12:10 still
// listed three tasks their owners had restored meanwhile). A wake waits in `wakes` for minutes or hours – a check-in 30 minutes
// to 2 h, a retry after a failure, a PC that was off – so a note that CONTAINS a task's title or wait text is a copy that ages.
// The one rule: a note names its tasks by reference – `taskRefs` writes `[[tasks <shown> <id>:<status> …]]` – and the text is
// built from the task rows when the wake is claimed (freshWakes, the dispatcher's pump): the task as it stands now, only while
// it still has the status the wake was made for (a follow-up: still waiting with its follow-up delivered, so a new time cancels
// it) and the same owner. A reference with nothing left drops its paragraph (a tail in parentheses goes when nothing else is
// left); a note with nothing left drops the wake. A reminder whose note was cancelled or paused since is dropped too. The stored row keeps
// the references – a wake that goes back after a failed turn is rendered again at its next delivery.
// Owns: the reference format, the render at delivery and the drop. Never: writes a task or a schedule, or queues a wake.

import type { RuntimeServices, Wake } from '../contracts.ts';
import type { TaskStatus } from '../../shared/model/tasks.ts';
import { ownerOf } from '../../shared/model/tasks.ts';
import { excerpt } from '../../shared/text/chat-names.ts';

const REF = /\[\[tasks (\d+)((?: \S+:\S+)+)\]\]/g;
/** A paragraph that is only a parenthesis – "(check-in 2 of 3)" – is the note's tail: it stays while another paragraph does. */
const TAIL = /^\([^()]*\)$/;

/** The status a reference was made for; `followup` is a waiting task whose follow-up has been delivered (waitingOn.followedUp) – an agent who parks it again with a new time clears that. */
export type RefStatus = TaskStatus | 'followup';
export interface TaskRef { id: string; status: RefStatus }

/** Does `task` still stand as the reference's status word says? The one place that decides it. */
function stands(task: TaskRow, word: string): boolean {
  return word === 'followup' ? task.status === 'waiting' && task.waitingOn?.followedUp === true : task.status === word;
}

type Deps = Pick<RuntimeServices, 'tasks' | 'scheduler' | 'wakes'> & Partial<Pick<RuntimeServices, 'log'>>;
type TaskRow = NonNullable<ReturnType<RuntimeServices['tasks']['get']>>;

/** The reference a producer writes into a note instead of the tasks' words; `shown` of them are named at delivery, then "(+n more)". */
export function taskRefs(refs: readonly TaskRef[], shown = 5): string {
  return `[[tasks ${shown}${refs.map((ref) => ` ${ref.id}:${ref.status}`).join('')}]]`;
}

/** One task in a line: its title now, its id, and what it waits on while it waits. */
export function describeTask(task: Pick<TaskRow, 'id' | 'title' | 'status' | 'waitingOn'>): string {
  const wait = task.status === 'waiting' && task.waitingOn?.why ? `: ${excerpt(task.waitingOn.why, 100)}` : '';
  return `"${excerpt(task.title, 80)}" (${task.id})${wait}`;
}

/** The words of one reference list for `agentId`: the tasks that still stand as they were meant, '' when none does. */
function listWords(deps: Pick<Deps, 'tasks'>, agentId: string, shown: number, pairs: string): string {
  const live: string[] = [];
  for (const pair of pairs.trim().split(' ')) {
    const cut = pair.lastIndexOf(':');
    const id = pair.slice(0, cut);
    let task: TaskRow | undefined;
    try { task = deps.tasks.get(id) ?? undefined; } catch { live.push(id); continue; } // unreadable: its id only
    if (task && stands(task, pair.slice(cut + 1)) && ownerOf(task) === agentId) live.push(describeTask(task));
  }
  const more = live.length - shown;
  return `${live.slice(0, shown).join('; ')}${more > 0 ? ` (+${more} more)` : ''}`;
}

/** `note` as it reads now: each paragraph whose references all ended is gone; '' when nothing is left. Undefined: no reference in it. */
export function renderRefs(deps: Pick<Deps, 'tasks'>, agentId: string, note: string): string | undefined {
  if (!note.includes('[[tasks ')) return undefined;
  const kept: string[] = [];
  for (const paragraph of note.split('\n\n')) {
    let any = false;
    let gone = false;
    const text = paragraph.replace(REF, (_all, shown: string, pairs: string) => {
      const words = listWords(deps, agentId, Number(shown), pairs);
      if (words) any = true; else gone = true;
      return words;
    });
    if (any || !gone) kept.push(text);
  }
  return kept.every((paragraph) => TAIL.test(paragraph)) ? '' : kept.join('\n\n'); // a tail alone is nothing to send
}

/** A reminder (origin schedule:<id>) whose note was cancelled or paused after it fired no longer wants its turn. */
function reminderEnded(deps: Pick<Deps, 'scheduler'>, wake: Wake): boolean {
  const source = wake.origin?.source;
  if (!source?.startsWith('schedule:')) return false;
  try {
    const schedule = deps.scheduler.get(source.slice('schedule:'.length));
    return !schedule || schedule.pausedBy !== undefined;
  } catch { return false; }
}

/**
 * The just claimed wakes of `agentId` as they read now (see the header); what ended is done at once. Never throws: a wake it
 * cannot judge stays as stored.
 */
export function freshWakes(deps: Deps, agentId: string, claimed: Wake[]): Wake[] {
  const kept: Wake[] = [];
  const dropped: Wake[] = [];
  for (const wake of claimed) {
    try {
      if (reminderEnded(deps, wake)) { dropped.push(wake); continue; }
      const note = wake.note === undefined ? undefined : renderRefs(deps, agentId, wake.note);
      if (note === undefined) kept.push(wake);
      else if (note.trim()) kept.push({ ...wake, note });
      else dropped.push(wake);
    } catch { kept.push(wake); }
  }
  if (dropped.length) {
    deps.wakes.done(dropped.map((wake) => wake.id));
    deps.log?.info('wakes dropped', { agentId, count: dropped.length, reason: 'stale' });
  }
  return kept;
}
