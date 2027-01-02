// Full Autark (security/full-autark.ts): no manager stands still with open work. Its turn ended, it has work that nothing will
// bring it back to, and nothing is set that wakes it: it gets one line with these facts and decides itself – goes on, sets a
// wait (wake.me), or leaves it with <idle/>. Someone who put themselves to sleep, or waits for a colleague, a time or a person,
// has their waker already and hears nothing, since each line costs a turn.
//   Open work  – an open task of its own, or one that waits for something outside that nobody watches (tasks/waker.ts).
//   No circle  – for every agent, in Full Autark or not: a turn that changed nothing makes the shortest sleep longer, for its own
//                alarms (waits/service.ts notBefore) and for this line; a turn with an effect or a person's message makes it short again. What an agent
//                waits for reaches it at once all the same: only the clock is slowed down.
//   <idle/>    – said once about the same open tasks, it is the agent's decision and it is not told again.
//   A Stop     – it rests until a person's line, answer or resume, or until its manager was let go on.
// The line is a plain 'review' wake: people's lines run before it, it outlives a restart, and the account, memory and pause
// gates hold it like any other.
// Owns: that decision, its wake and the count. Never: who the mode is for, the prompt text, or a wait.

import type { RuntimeServices } from '../contracts.ts';
import { SPLIT_TERMINAL } from '../../shared/model/splits.ts';
import { isPaused, type Task } from '../../shared/model/tasks.ts';
import { saidTitle } from '../../shared/text/plugin-label.ts';
import { GO_ON_KEY, inFullAutark } from '../security/full-autark.ts';
import { stays } from '../splits/stays.ts';
import { KvRepo } from '../store/kv.ts';
import { hasWaker } from '../tasks/waker.ts';
import { anyBackground } from '../tools/builtin/background.ts';
import { comesOften } from '../waits/record.ts';
import { HELD_AT } from '../wakes/queue.ts';

const NS = 'full_autark.turns';
const MINUTE = 60_000;
/** The longest the shortest sleep gets: an alarm set for a time still rings near it. */
export const ALARM_REST_MAX = 30 * MINUTE;
export const LINE_REST_MAX = 4 * 60 * MINUTE;
const NAMED = 3;

export interface EndedTurn {
  agentId: string;
  conversationId?: string;
  stop: 'done' | 'interrupted' | 'limit' | 'error';
  /** The person pressed Stop. */
  stopped: boolean;
  /** It ended with <idle/>. */
  idle: boolean;
  /** A split part's turn, or one in a call. */
  aside: boolean;
  /** It did something (turn-types.ts effectful). */
  effect: boolean;
  /** A person asked for it: their line, answer or resume. */
  asked: boolean;
}

/** `rests`: since when a Stop holds; `empty`: turns without any effect in a row; `told`: the open tasks the last line named; `at`: when the last turn ended. */
interface Kept { rests?: number | boolean; empty?: number; told?: string; at?: number }

/** How long it sleeps at least after this many turns in a row that changed nothing. */
export const restAfter = (empty: number, max: number): number => (empty < 1 ? 0 : Math.min(max, MINUTE * 2 ** Math.min(empty - 1, 20)));

/** Counts the turns without any effect, for every agent; in Full Autark tells it of open work that nothing brings it back to. Whether it did. */
export function goOn(s: RuntimeServices, turn: EndedTurn): boolean {
  const { agentId } = turn;
  if (turn.aside) return false;
  const full = inFullAutark(s, agentId);
  const kv = new KvRepo(s.db);
  const now = s.clock.now();
  const was = kv.get<Kept>(NS, agentId) ?? {};
  const keep = (value: Kept) => kv.set(NS, agentId, { ...value, at: now }, now);
  s.wakes.cancelKey?.(agentId, GO_ON_KEY); // what an earlier turn left open is judged anew
  if (turn.stopped) { keep(full ? { ...was, rests: now } : was); return false; }
  if (turn.stop !== 'done') { keep(was); return false; }

  const empty = turn.effect || turn.asked ? 0 : (was.empty ?? 0) + 1;
  const rest = restAfter(empty, ALARM_REST_MAX);
  s.waits?.notBefore(agentId, was.at, rest ? now + rest : undefined);

  if (!full) { keep({ ...was, empty }); return false; }
  const letGo = turn.asked || (s.org.get(agentId)?.goesOnAt ?? 0) > Number(was.rests ?? 0);
  if (was.rests && !letGo) { keep({ ...was, empty }); return false; }
  const open = wakesAnyway(s, agentId) ? [] : openWork(s, agentId, now);
  const ids = open.map((task) => task.id).sort().join(' ');
  const decided = turn.idle && ids === was.told;
  keep({ empty, ...(open.length ? { told: ids } : was.told ? { told: was.told } : {}) });
  if (!open.length || decided) return false;
  const later = restAfter(empty, LINE_REST_MAX);
  s.wakes.wake({
    agentId, reason: 'review', coalesceKey: GO_ON_KEY, note: openText(open),
    ...(later ? { dueAt: now + later } : {}), ...(turn.conversationId ? { conversationId: turn.conversationId } : {}),
  });
  return true;
}

/** Facts only: what to make of them is the agent's. */
function openText(open: readonly Task[]): string {
  const named = open.slice(0, NAMED).map((task) => `${task.id} ${saidTitle(task.createdBy, task.title, 80)}${task.status === 'waiting' && task.waitingOn?.why ? ` (waiting: ${task.waitingOn.why.replace(/\s+/g, ' ').slice(0, 120)})` : ''}`);
  return `Full Autark: my last turn ended with open work that nothing will wake me for: ${named.join('; ')}${open.length > NAMED ? `; and ${open.length - NAMED} more` : ''}.`;
}

/** What it can move itself, or what waits for something that nobody watches. */
function openWork(s: RuntimeServices, agentId: string, now: number): Task[] {
  return s.tasks.openFor(agentId).filter((task) => (task.status === 'open' || (task.status === 'waiting' && task.waitingOn?.on === 'outside')) && !hasWaker(s, task, now));
}

/** Something is set, due or running that wakes it; that turn's end comes back here. An alarm of every day is a habit, no sleep. */
function wakesAnyway(s: RuntimeServices, agentId: string): boolean {
  if (s.wakes.list(agentId).some((wake) => wake.claimedAt === undefined && wake.dueAt < HELD_AT)) return true;
  if (s.waits?.list(agentId).some((wait) => {
    const task = wait.taskId ? s.tasks.get(wait.taskId) : undefined;
    return (!wait.every || comesOften(wait.every)) && !(task && isPaused(task));
  })) return true;
  return partsAtWork(s, agentId) || anyBackground(agentId);
}

/** A part that stays with a task and rests there comes back only when a line does. */
function partsAtWork(s: RuntimeServices, agentId: string): boolean {
  if ((s.dispatcher?.activity() ?? []).some((run) => run.agentId === agentId && run.split !== undefined)) return true;
  const resting = new Set(stays(s.db, agentId).filter((stay) => stay.rests).map((stay) => stay.splitId));
  return (s.splits?.list({ agentId, active: true }) ?? []).some((group) => group.splits.some((part) => !SPLIT_TERMINAL.includes(part.status) && !resting.has(part.id)));
}
