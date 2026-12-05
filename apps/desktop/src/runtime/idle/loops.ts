// Open loops (round 04.12.2026, DESIGN B1): what an agent left open with nothing set to bring it back – read from the rows
// only, so every device that has them says the same, and a fold or a new session changes nothing. A task the agent owns
// that is open (a wait or a pause parks it), not dated ahead (its `at` after now), with no running note about it, its parts
// or its quest (context/quest-text.ts nextNoteOn) and no queued wake of the agent on it – a task with parts only when none
// of its parts is unfinished (an open part is the loop, whoever owns it); plus, for the turn that just ended, the chat of a
// person's line it left unanswered (agents/turn-finish.ts `unanswered`). A mark written over an open loop does not count:
// the check-in names the loop (check-in.ts checkInNote).
// Owns: that rule. Never: writes anything, asks a model, or counts another agent's work.

import type { RuntimeServices } from '../contracts.ts';
import { isFinished, type TaskView } from '../../shared/model/tasks.ts';
import { isHumanActor } from '../../shared/model/people.ts';
import { nextNoteOn } from '../context/quest-text.ts';
import { nameOf } from '../tasks/give.ts';
import { isCheckInWake } from './check-in.ts';
import { withheldFor } from '../a2a/identity.ts';

/** One open loop: a task of mine, or a person's line my last turn left unanswered. */
export type Loop = { kind: 'task'; id: string; title: string } | { kind: 'line'; chatId: string; who: string };

export type LoopDeps = Pick<RuntimeServices, 'tasks' | 'wakes' | 'clock'> & Partial<Pick<RuntimeServices, 'scheduler' | 'chats' | 'org' | 'settings' | 'people' | 'db'>>;

/** The agent's open loops: the unanswered line first (when given), then its open tasks in openFor's order. */
export function openLoops(s: LoopDeps, agentId: string, unanswered?: string): Loop[] {
  const line: Loop[] = unanswered ? [{ kind: 'line', chatId: unanswered, who: lineAuthor(s, unanswered) }] : [];
  return [...line, ...openTasks(s, agentId).map((task): Loop => ({ kind: 'task', id: task.id, title: task.title }))];
}

/** The tasks of the agent that are open loops (see the header); [] when the rows cannot be read. */
export function openTasks(s: LoopDeps, agentId: string): TaskView[] {
  let now: number;
  let owned: TaskView[];
  try { now = s.clock.now(); const held = withheldFor(s, agentId); owned = s.tasks.openFor(agentId).filter((task) => !held(task.id)); } catch { return []; } // A2A Felix #433: a held-back task is no loop of mine – no check-in names or wakes on it
  const queued = new Set<string>();
  try {
    for (const wake of s.wakes.list(agentId)) if (wake.claimedAt === undefined && wake.taskId && !isCheckInWake(wake)) queued.add(wake.taskId);
  } catch { /* no wake known: every task is checked by its notes alone */ }
  return owned.filter((task) => {
    if (task.status !== 'open') return false; // waiting or paused: parked
    if (task.at !== undefined && task.at > now) return false; // dated ahead
    const parts = task.steps ?? [];
    if (parts.some((part) => !isFinished(part.status))) return false; // its open parts are the loops
    const ids = [task.id, ...parts.map((part) => part.id), ...(task.parentId ? [task.parentId] : [])];
    if (ids.some((id) => queued.has(id))) return false; // something brings me back already
    return nextNoteOn(s, ids) === undefined;
  });
}

/** Who wrote the newest person's line in `chatId` ("Someone" when it cannot be read). */
function lineAuthor(s: LoopDeps, chatId: string): string {
  try {
    const line = (s.chats?.messages(chatId, { limit: 50 }) ?? []).filter((message) => message.authorKind === 'human' || message.authorKind === 'external' || isHumanActor(message.authorId)).at(-1);
    return line ? nameOf(s, line.authorId) : 'Someone';
  } catch {
    return 'Someone';
  }
}
