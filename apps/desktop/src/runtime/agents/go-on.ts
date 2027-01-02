// The normal end of an agent's turn, the same in every mode but for one question: does this end let it sleep? For everyone it
// does, except for an agent that leads in Full Autark (security/full-autark.ts): there sleep is its own decision (wake.me
// {sleep: true}), and one that just stopped is asked what it can do next. From there on no code asks for the mode: what sleep is
// and what ends it stands in waits/sleep.ts, what wakes it and how in waits/ and wakes/.
//   Not stopped – its own work still runs (a part, a command in the background) or its next turn is due already: that comes back here.
//   No circle   – the pause before the line grows with each turn that changed nothing, as it does for its alarms (rhythm.ts).
//   A Stop      – it rests until a person's line, answer or resume, or until its manager was let go on: until then every end is sleep.
// The line is a plain 'review' wake: people's lines run before it, it outlives a restart, and the account, memory and pause
// gates hold it like any other.
// Owns: that question, the line, the rest after a Stop. Never: who the mode is for, the prompt text, or a wait.

import type { RuntimeServices } from '../contracts.ts';
import { SPLIT_TERMINAL } from '../../shared/model/splits.ts';
import type { Task } from '../../shared/model/tasks.ts';
import { saidTitle } from '../../shared/text/plugin-label.ts';
import { GO_ON_KEY, inFullAutark } from '../security/full-autark.ts';
import { stays } from '../splits/stays.ts';
import { KvRepo } from '../store/kv.ts';
import { hasWaker } from '../tasks/waker.ts';
import { anyBackground } from '../tools/builtin/background.ts';
import { fallAsleep, sleepOf } from '../waits/sleep.ts';
import { pauseAfter, turnCounted } from './rhythm.ts';

/** Since when a person's Stop holds, by agent, and when they had asked for what it stopped: that line, still unread, lifts nothing. */
const NS = 'full_autark.turns';
const MINUTE = 60_000;
/** The longest pause before an alarm: one set for a time still rings near it. */
export const ALARM_PAUSE_MAX = 30 * MINUTE;
export const LINE_PAUSE_MAX = 4 * 60 * MINUTE;
const NAMED = 3;

export interface EndedTurn {
  agentId: string;
  runId: string;
  conversationId?: string;
  stop: 'done' | 'interrupted' | 'limit' | 'error';
  /** The person pressed Stop. */
  stopped: boolean;
  /** A split part's turn, or one in a call. */
  aside: boolean;
  /** It changed something (rhythm.ts changedSomething). */
  effect: boolean;
  /** When a person asked for it: their line, answer or resume. */
  asked?: number;
}

/** An own turn of the agent ended: it sleeps now, or reads the line next. Whether it reads the line. */
export function goOn(s: RuntimeServices, turn: EndedTurn): boolean {
  const { agentId } = turn;
  if (turn.aside) return false;
  const now = s.clock.now();
  const done = turn.stop === 'done' && !turn.stopped;
  s.wakes.cancelKey?.(agentId, GO_ON_KEY); // what an earlier turn left open is judged anew
  const resting = restsAfterStop(s, turn, now);
  const { empty, before } = turnCounted(s, agentId, !done ? 'cut' : turn.effect || turn.asked ? 'moved' : 'empty');
  if (!done) return false; // it goes on by itself, or with what the person says
  const pause = pauseAfter(empty, ALARM_PAUSE_MAX);
  s.waits?.notBefore(agentId, before, pause ? now + pause : undefined);

  if (sleepOf(s, agentId)?.by === turn.runId) return false; // it chose to
  if (!inFullAutark(s, agentId) || resting || stillGoing(s, agentId, now)) { fallAsleep(s, agentId); return false; }
  const later = pauseAfter(empty, LINE_PAUSE_MAX);
  s.wakes.wake({
    agentId, reason: 'review', coalesceKey: GO_ON_KEY, note: nextLine(s, agentId, now),
    ...(later ? { dueAt: now + later } : {}), ...(turn.conversationId ? { conversationId: turn.conversationId } : {}),
  });
  return true;
}

/** Whether a person's Stop still holds after this turn. */
function restsAfterStop(s: RuntimeServices, turn: EndedTurn, now: number): boolean {
  const kv = new KvRepo(s.db);
  const was = kv.get<{ rests?: number | boolean; asked?: number }>(NS, turn.agentId);
  const since = turn.stopped ? now : Number(was?.rests ?? 0);
  const asked = turn.stopped ? turn.asked ?? was?.asked : was?.asked;
  const rests = since > 0 && (turn.stopped || (turn.asked ?? 0) <= (asked ?? 0)) && (s.org.get(turn.agentId)?.goesOnAt ?? 0) <= since;
  if (rests) kv.set(NS, turn.agentId, { rests: since, ...(asked ? { asked } : {}) }, now); else kv.delete(NS, turn.agentId);
  return rests;
}

/** A question to itself, then facts: what it can move, or what waits for something that nobody watches. */
function nextLine(s: RuntimeServices, agentId: string, now: number): string {
  const all = s.tasks.openFor(agentId);
  const open = all.filter((task) => (task.status === 'open' || (task.status === 'waiting' && task.waitingOn?.on === 'outside')) && !hasWaker(s, task, now));
  const facts = open.length ? `Open: ${open.slice(0, NAMED).map(named).join('; ')}${open.length > NAMED ? `; and ${open.length - NAMED} more` : ''}.`
    : all.length ? 'What I have open waits for something that wakes me.' : 'Nothing of mine is open.';
  return `What can I do next? ${facts}`;
}

const named = (task: Task): string =>
  `${task.id} ${saidTitle(task.createdBy, task.title, 80)}${task.status === 'waiting' && task.waitingOn?.why ? ` (waiting: ${task.waitingOn.why.replace(/\s+/g, ' ').slice(0, 120)})` : ''}`;

/** Its next turn is due already, or its own work still runs and comes back to it. An alarm or a wait is neither: it may wait beside other work. */
function stillGoing(s: RuntimeServices, agentId: string, now: number): boolean {
  return s.wakes.list(agentId).some((wake) => wake.claimedAt === undefined && wake.dueAt <= now) || partsAtWork(s, agentId) || anyBackground(agentId);
}

/** A part that stays with a task and rests there comes back only when a line does. */
function partsAtWork(s: RuntimeServices, agentId: string): boolean {
  if ((s.dispatcher?.activity() ?? []).some((run) => run.agentId === agentId && run.split !== undefined)) return true;
  const resting = new Set(stays(s.db, agentId).filter((stay) => stay.rests).map((stay) => stay.splitId));
  return (s.splits?.list({ agentId, active: true }) ?? []).some((group) => group.splits.some((part) => !SPLIT_TERMINAL.includes(part.status) && !resting.has(part.id)));
}
