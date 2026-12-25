// What an ended task means for the work around it:
//  - pieceEnded: a to-do of a quest ended – the quest's agent owner hears it (reason 'child', under the quest's key) with
//    who ended it ("(Kim's to-do)" when that is not its assignee), its result and evidence, "I had asked: …" when that owner gave it, and what is still open; when it
//    was the last open one, the note starts "Every to-do of <quest> is done – it is done when <doneWhen>." ("No open
//    to-dos left in <quest> (some were dropped)" when any was dropped; once – also
//    for the owner's own to-do someone else ended; never for the owner's own act). A quest never waits by itself on
//    its to-dos; a person-owned quest gets nothing. endWaitOn: a wait on the one who ended it ends with it (for an
//    answered ask too, whose asker hears the person's own line instead).
//  - endNote: the note the giver of a finished task hears ("I had asked: …").
//  - waitIn: the agent's one task that waits on whoever writes – in that task's room, or anywhere when it is our 1:1
//    (chat/delivery-route.ts gives their line that task).
// Owns: those notes and that read. Never: wakes the one who ended it, a finished or paused parent, or archived owners.

import { HUMAN_ID } from '../../shared/ids.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { isPluginAuthor } from '../../shared/model/external-contacts.ts';
import { said, saidTitle } from '../../shared/text/plugin-label.ts';
import { isPersonId } from '../../shared/model/people.ts';
import { giverOf, isFinished, isPaused, type Task, type TaskResult, ownerOf } from '../../shared/model/tasks.ts';
import type { TaskService } from '../contracts.ts';
import type { TaskServiceImpl } from './service.ts';
import { tell } from './give.ts';
import { nameOf } from './names.ts';
import { endedBy } from './taken.ts';

const EVIDENCE_CAP = 8;

function verificationLabel(result: TaskResult | undefined): string {
  if (result?.evidence.some((item) => item.passed === false)) return 'a check failed';
  switch (result?.verification) {
    case 'verified': return 'verified';
    case 'reported_by_human': return 'reported by the person';
    default: return result?.verificationNote ? `claimed; ${excerpt(result.verificationNote, 120)}` : 'claimed, not checked yet';
  }
}

/** How a finished task ended, for whoever hears it: the result, its evidence, and the brief beside it. */
export function endNote(task: Task, asked: boolean): string[] {
  const lines: string[] = [];
  if (task.doneWhen) lines.push(`${asked && !isPluginAuthor(task.createdBy) ? 'I had asked' : 'Done when'}: ${said(task.createdBy, task.doneWhen, 200)}`); // what a plugin wrote nobody else asked
  if (task.result?.summary) lines.push(`${task.status === 'dropped' ? 'Why' : 'Result'}: ${said(endedBy(task), task.result.summary, 1200)}`);
  const evidence = (task.result?.evidence ?? []).slice(0, EVIDENCE_CAP);
  if (evidence.length) lines.push(`Evidence:\n${evidence.map((item) => `- ${item.passed === false ? 'FAILED: ' : ''}${excerpt(item.label, 160)}${item.ref ? `: ${excerpt(item.ref, 300)}` : ''}`).join('\n')}`);
  return lines;
}

/** A piece ended: the owner of its task hears it (true when someone was told). */
export function pieceEnded(t: TaskServiceImpl, piece: Task, by: string): boolean {
  if (!piece.parentId) return false;
  const parent = t.repo.get(piece.parentId);
  if (!parent || isFinished(parent.status) || isPaused(parent) || parent.assigneeKind !== 'agent' || !parent.assigneeId) return false;
  const owner = parent.assigneeId;
  const children = t.repo.children(parent.id);
  const open = children.filter((item) => item.id !== piece.id && !isFinished(item.status));
  const own = piece.assigneeKind === 'agent' && piece.assigneeId === owner;
  if (owner === by || (own && open.length)) return false; // it knows, or it was its own to-do and more are open
  const assignee = ownerOf(piece);
  const word = piece.status === 'dropped' ? 'dropped' : `finished (${verificationLabel(piece.result)})`;
  const lines = [`${nameOf(t.s, by)} ${word} ${saidTitle(piece.createdBy, piece.title, 120)}${by === assignee ? '' : ` (${nameOf(t.s, assignee)}'s to-do)`}, a to-do of my quest ${saidTitle(parent.createdBy, parent.title, 120)}.`, ...endNote(piece, giverOf(piece) === owner)];
  if (open.length) lines.push(`Still open: ${open.slice(0, 6).map((item) => `${saidTitle(item.createdBy, item.title, 60)} (${nameOf(t.s, ownerOf(item))})`).join(', ')}.`);
  else lines.unshift(lastTodoNote(parent, piece.status === 'dropped' || children.some((item) => item.status === 'dropped'))); // the last one: the quest is ready to close
  endWaitOn(t, parent, piece, by);
  tell(t.s, owner, { reason: 'child', taskId: parent.id, note: lines.join('\n') });
  return true;
}

/** The first line the quest's owner reads when its last open to-do ended – "done" only when none of them was dropped. */
export function lastTodoNote(quest: Pick<Task, 'title' | 'doneWhen'> & Partial<Pick<Task, 'createdBy'>>, dropped = false): string {
  const when = quest.doneWhen?.trim();
  const title = saidTitle(quest.createdBy, quest.title, 120);
  const head = dropped ? `No open to-dos left in ${title} (some were dropped)` : `Every to-do of ${title} is done`;
  return `${head}${when ? ` – it is done when ${said(quest.createdBy, when, 300).replace(/\.+$/, '')}.` : '.'}`;
}

/** A wait on the one who ended a piece ends with it – an answered ask too (its line is the news; answer-receipt.ts wakes the asker). */
export function endWaitOn(t: TaskServiceImpl, parent: Task | undefined, piece: Task, by: string): void {
  if (!parent || isPaused(parent) || parent.status !== 'waiting' || parent.waitingOn?.on !== 'who') return;
  if (parent.waitingOn.who === ownerOf(piece)) t.update(parent.id, { status: 'open' }, by);
}

/**
 * The agent's only task that waits on `who` (a person, colleague or agent) – the task whose room the chat is, or one of its
 * parts; any of its tasks when the chat is our 1:1 (`direct`); without `who`, the one waiting on a person there (undefined
 * for none or several). Rebuild tasks P2: no task lives in any other chat.
 */
export function waitIn(tasks: Pick<TaskService, 'openFor' | 'get'>, conversationId: string, agentId: string, who?: string, direct = false): Task | undefined {
  const mine = (task: Task) => task.assigneeKind === 'agent' && task.assigneeId === agentId && task.status === 'waiting';
  const room = direct && who ? undefined : tasks.get(conversationId);
  const candidates = direct && who ? tasks.openFor(agentId) : room ? [room, ...room.steps] : []; // all of them: a cut list could show one of two as the only one
  const waiting = candidates.filter((task) => mine(task) && task.waitingOn?.on === 'who' && !isPaused(task)
    && (who === undefined ? task.waitingOn.who === HUMAN_ID || isPersonId(task.waitingOn.who) : task.waitingOn.who === who));
  return waiting.length === 1 ? waiting[0] : undefined;
}
