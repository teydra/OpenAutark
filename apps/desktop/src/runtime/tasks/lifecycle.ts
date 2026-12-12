// Who hears of a task change (the TaskService writes the rows, this decides the rest). Every status line goes into the
// task's room (tasks/thread.ts) – a quest's and each of its to-dos' into the quest's (one log per task, rebuild tasks P4):
// - created: its owner hears at once ("<giver> gave me …", tasks/give.ts tellGiven) – a person by a notification or push;
//   a new part's quiet line stands in its task's room (P4);
// - changed: every change stands in the thread (FIXREAL 3, real run 20.11.: the assistant set a time and notes and the
//   to-do had no thread at all) – one quiet line per update for its words, time, quest, done-when or notes, with who did
//   it (the person's own drag in the calendar too; not the runtime's own upkeep, by the system) – no "(by …)" when the line
//   stands as that agent's own in the thread (REAL-2 S4: it only repeated its author); owner and end have their
//   own lines (give, finish); a quiet status line for a wait, a reopen; a wait whose reason changed replaces the task's last wait line
//   instead of adding one (KI-Runde 17.11.2026: one line per wait); an agent owner hears when someone else opened its
//   work again; the agent a wait names (`on: 'who'`, not the owner, not the one who set it) hears it at once; a quest
//   open again brings back the to-dos its close ended (tasks/quests.ts) – a line each, one word to each agent owner;
// - finished (done or dropped): a quiet line (none for an answered ask or one its maker dropped – withdrawn –, done by
//   its maker has one; a quest's says how many open to-dos ended with it), queued wakes and a running turn end, a closed quest ends its open to-dos (tasks/quests.ts), whoever
//   gave it hears how it ended ("I had asked: …"; the person by a notification, a colleague by a push – nobody when it
//   ends quietly), the owner of its quest hears the to-do ended (the last one: the quest is ready to close,
//   tasks/transitions.ts), what waits on it goes on (tasks/depends.ts), the checklist item it is gets ticked
//   (tasks/checklist.ts), an ask to the person dropped without their word asks back (tasks/cards.ts), the one verification step runs;
// - removed: wakes, schedules and mini-app takes go (its room goes with it – TaskService.remove).
// An answered or declined ask ends quietly: the person's own line in the chat says it (answer-receipt.ts).
// Rebuild tasks P2 (30.11.2026): every wake and notice is on the task – an agent's turn runs in the task's room, a notice
// opens the task –, never in a chat; a task created waiting on other tasks tells nobody yet: its owner hears when it is
// free (tasks/depends.ts).
// 04.12.2026 (A4 chains): the end is told to every giver of a task passed on (ledger.givers), nearest first, once each – no
// longer only to the last; (A3) a new part that is an agent's ask has no "Part:" line – its asker's line stands there.
// Owns: wakes, notifications and status lines that follow a task change.
// Never: shows unchecked work as verified, wakes the one who made the change, or wakes archived agents.

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { isFinished, isPaused, type Task, ownerOf } from '../../shared/model/tasks.ts';
import { isHumanActor, isPersonId } from '../../shared/model/people.ts';
import type { TaskServiceImpl } from './service.ts';
import { stopRuns } from './owners.ts';
import { releaseAppFiles } from './app-files.ts';
import { TaskVerification } from './verification.ts';
import { waitsEnded } from './depends.ts';
import { tell, tellGiven } from './give.ts';
import { giverOf, nameOf } from './names.ts';
import { endNote, endWaitOn, pieceEnded } from './transitions.ts';
import { closeTodos, openTodos, reopenTodos } from './quests.ts';
import { isDayOnly } from '../../shared/model/day-settings.ts';
import { dayZone } from '../day/clock.ts';
import { dayName, dueText } from '../context/time.ts';
import { roomOf, threadOf } from './thread.ts';
import { ECHO } from '../../shared/model/status-echo.ts';
import { itemEnded } from './checklist.ts';
import { askDropped } from './cards.ts';

export { uncheckedNote } from './verification.ts';

/** The notice, after the name, when the one a wait named ended it (exported: tests of what memory may draw from it read the same words). */
export const waitEndedWords = (title: string): string =>
  `ended my wait on them in "${excerpt(title, 120)}" – it is mine to move again; whether they gave what I waited for, only their own words say, not this line.`;

export class TaskLifecycle {
  private readonly t: TaskServiceImpl;
  private readonly verification: TaskVerification;
  constructor(tasks: TaskServiceImpl) { this.t = tasks; this.verification = new TaskVerification(tasks); }

  created(task: Task): void {
    // One log per task (P4): a new part stands in its task's room as one quiet line ("Part: Sign the build · Ida"); an ask
    // made from a line's block needs none – that line stands there already –, nor an agent's tasks.add ask: its asker's
    // line follows at once (A3 rule 1, 04.12.2026, tasks/human.ts postAsk).
    if (task.parentId && !task.messageId && !agentAsk(task)) this.t.line(task, { type: 'note', text: `Part: ${excerpt(task.title, 60)} · ${nameOf(this.t.s, ownerOf(task))}`, details: { taskId: task.id, ...ECHO } }, task.createdBy);
    if (task.status === 'waiting' && (task.waitingOn?.on !== 'task' || !task.dependsOn?.length)) {
      this.changed({ ...task, status: 'open', waitingOn: undefined }, task, task.createdBy);
      if (task.assigneeKind === 'agent') return; // work created in an explicit wait doesn't start now
    }
    if (task.status === 'waiting' && task.waitingOn?.on === 'task') return; // its owner hears it once it is free (tasks/depends.ts)
    tellGiven(this.t, task, task.createdBy);
  }

  /** After update(): its changed words, time or quest as one line; the status line of a wait or a reopen; an agent owner hears when someone else opened its work. */
  changed(before: Task, task: Task, by: string): void {
    const change = by === SYSTEM_ID ? undefined : changeText(this.t, before, task);
    if (change) this.t.line(task, { type: 'note', text: ownLine(this.t, task.id, by) ? change : `${change} (by ${nameOf(this.t.s, by)})`, details: { taskId: task.id, ...ECHO } }, by);
    if (before.status === task.status && before.waitingOn?.why === task.waitingOn?.why) return;
    if (before.status === 'waiting' && task.status === 'waiting') dropWaitLine(this.t, task); // only the why changed
    const text = task.status === 'waiting' ? `Waiting: ${excerpt(task.title, 60)}${task.waitingOn ? ` · ${excerpt(task.waitingOn.why, 80)}` : ''}`
      : isFinished(before.status) ? `Reopened: ${excerpt(task.title, 60)}` : `Open again: ${excerpt(task.title, 60)}`;
    this.t.line(task, { type: 'note', text, details: { taskId: task.id, status: task.status, ...ECHO } }, by);
    // 20.11.2026 (feedback FCMWNRKJ): Felix waited on Konrad and asked him in a quiet line – nobody heard it for 3 h 20 min.
    // The agent a wait names hears it at once, like a task given to it; the owner's line in the chat stays as it was.
    const awaits = task.status === 'waiting' && task.waitingOn?.on === 'who' ? task.waitingOn.who : undefined;
    if (awaits && !isPaused(task) && !isHumanActor(awaits) && !isPersonId(awaits) && awaits !== task.assigneeId && awaits !== by
      && (before.status !== 'waiting' || before.waitingOn?.who !== awaits || before.waitingOn?.why !== task.waitingOn?.why)) {
      const where = this.whereOf(task, awaits); // never inside the other's task: my turn runs where my own work lives
      tell(this.t.s, awaits, { reason: where.taskId ? 'task' : 'message', ...where, key: `waits:${task.id}`, note: `${nameOf(this.t.s, task.assigneeId ?? by)} waits on me for "${excerpt(task.title, 120)}" (${task.id}): ${excerpt(task.waitingOn?.why ?? '', 240)}` });
    }
    // The one a wait named ending it wakes the owner too: a status change writes no line of theirs that would (24.11.2026,
    // task_1rv87q8g – the Developer handed round 2 back by tasks.update alone, the Reviewer slept 6 min).
    const awaited = before.status === 'waiting' && before.waitingOn?.on === 'who' && before.waitingOn.who === by;
    if (task.status === 'open' && before.status !== 'open' && task.assigneeKind === 'agent' && task.assigneeId && by !== task.assigneeId) {
      // `awaited`: their own status change on the task (the hand-back) or endWaitOn (an ended piece, an answered ask) gets
      // here, never a line of theirs. The notice says the wait ended, not that what I waited for came; only their words do.
      const what = awaited ? waitEndedWords(task.title)
        : `${isFinished(before.status) ? 'reopened' : 'opened'} my task "${excerpt(task.title, 120)}" again.`;
      tell(this.t.s, task.assigneeId, { reason: 'task', taskId: task.id, note: `${nameOf(this.t.s, by)} ${what}` });
    }
    if (task.kind === 'quest' && isFinished(before.status) && !isFinished(task.status)) this.questReopened(task, before.completedAt, by);
  }

  /** A quest open again: the to-dos its close ended open with it (tasks/quests.ts) – a line each, one word to each agent owner. */
  private questReopened(quest: Task, closedAt: number | undefined, by: string): void {
    const back = reopenTodos(this.t, quest, closedAt, by);
    const owners = new Map<string, Task[]>();
    for (const todo of back) {
      this.t.emit(todo);
      this.t.line(todo, { type: 'note', text: `Open again with its quest: ${excerpt(todo.title, 60)}`, details: { taskId: todo.id, status: todo.status, ...ECHO } }, by);
      if (todo.assigneeKind === 'agent' && todo.assigneeId && todo.assigneeId !== by) owners.set(todo.assigneeId, [...(owners.get(todo.assigneeId) ?? []), todo]);
    }
    if (back.length) this.t.emit(this.t.repo.get(quest.id) ?? quest);
    for (const [owner, todos] of owners) {
      const list = todos.map((todo) => `"${excerpt(todo.title, 80)}" (${todo.id})`).join(', ');
      tell(this.t.s, owner, { reason: 'task', taskId: quest.id, note: `${nameOf(this.t.s, by)} opened the quest "${excerpt(quest.title, 120)}" again; my to-dos in it are open again: ${list}.` });
    }
  }

  /** Done or dropped (see the header). */
  finished(task: Task, by: string): void {
    const s = this.t.s;
    const closing = task.kind === 'quest' ? openTodos(this.t, task.id).length : 0; // the open to-dos that end with the quest
    if (!answeredTodo(task) && !withdrawnAsk(task, by)) {
      const done = task.status === 'done';
      const ended = closing ? ` · ${closing} open to-do${closing === 1 ? '' : 's'} ended` : '';
      this.t.line(task, { type: done ? 'task_done' : 'note', text: `${done ? 'Done' : 'Dropped'}: ${excerpt(task.title, 60)}${ended}`, details: { taskId: task.id, status: task.status, verification: task.result?.verification } }, by);
    }
    s.wakes.cancelTask(task.id, ['retry', 'review', 'task']);
    stopRuns(this.t, task, by);
    if (task.assigneeKind === 'human' && task.status === 'dropped') releaseAppFiles(s, task.widget, []);
    if (closing) closeTodos(this.t, task);
    // an answered ask: the person's own line reaches whoever asked (answer-receipt.ts) – no second word
    const answered = answeredTodo(task);
    const told = !answered && pieceEnded(this.t, task, by);
    if (answered && task.parentId) endWaitOn(this.t, this.t.repo.get(task.parentId), task, by); // the asked person's answer ends the wait on them
    this.tellGiver(task, by, told ? this.parentOwner(task) : undefined);
    waitsEnded(this.t, task, task.status === 'dropped' ? 'dropped' : 'done', answered ? task.createdBy : undefined);
    itemEnded(this.t, task); // a handed-over checklist item is ticked with its task (checklist.ts)
    askDropped(this.t, task, by); // an ask to the person dropped without their word asks back (cards.ts)
    if (task.parentId) { const parent = this.t.repo.get(task.parentId); if (parent) this.t.emit(parent); }
    if (task.status === 'done') this.verification.start(task, by);
  }

  /**
   * Whoever handed the work on hears how it ended – each giver of its chain once, nearest first (A4 chains, 04.12.2026:
   * ledger.givers, tasks/give.ts; a task never given on: its giver) – not the one who ended it, not its owner, nobody for
   * a quiet end. A farther giver reads to whom it gave the task and who had it at the end.
   */
  private tellGiver(task: Task, by: string, alreadyTold?: string): void {
    if (task.result?.quiet) return;
    const owner = ownerOf(task);
    const chain = giversNearestFirst(task);
    const title = excerpt(task.title, 120);
    const word = task.status === 'done' ? 'done' : 'dropped';
    chain.forEach((giver, index) => {
      if (giver === by || giver === owner || giver === SYSTEM_ID || giver === alreadyTold) return;
      if (answeredTodo(task) && giver === task.createdBy) return; // the asker reads the person's own line
      if (isHumanActor(giver)) {
        tell(this.t.s, isPersonId(giver) ? giver : HUMAN_ID, { kind: 'done', title: `${task.status === 'done' ? 'Done' : 'Dropped'}: ${excerpt(task.title, 80)}`, body: excerpt(task.result?.summary ?? '', 160), taskId: task.id });
        return;
      }
      const handedTo = index === 0 ? owner : chain[index - 1]; // nearest first: each gave it to the one before it in this list
      const atEnd = handedTo === owner ? '' : ` – ${nameOf(this.t.s, owner)} had it at the end`;
      const onParent = this.whereOf(task, giver).taskId; // its own open task, else the ended task itself (its room)
      const lines = [`"${title}" (${task.id}), which I gave ${nameOf(this.t.s, handedTo)}, is ${word}${atEnd}.`, ...endNote(task, true)];
      tell(this.t.s, giver, { reason: 'child', taskId: onParent ?? task.id, key: onParent ? `task:${onParent}` : `child:${task.id}`, note: lines.join('\n') });
    });
  }

  /** Where another agent's turn about `task` runs – where its own work lives: its own open parent task (its room); else nowhere in particular. */
  private whereOf(task: Task, agentId: string): { taskId?: string } {
    const parent = task.parentId ? this.t.repo.get(task.parentId) : undefined;
    return parent && parent.assigneeKind === 'agent' && parent.assigneeId === agentId && !isFinished(parent.status) ? { taskId: parent.id } : {};
  }

  private parentOwner(task: Task): string | undefined {
    return task.parentId ? this.t.repo.get(task.parentId)?.assigneeId : undefined;
  }

  /** Removed (with `parts`, the tasks under it, gone with it): nothing of them stays planned. A card an older build posted stays as history. */
  removed(task: Task, by: string, parts: Task[] = []): void {
    const s = this.t.s;
    for (const gone of [task, ...parts]) {
      this.verification.forget(gone.id);
      s.wakes.cancelTask(gone.id);
      for (const schedule of s.scheduler?.list({ taskId: gone.id }) ?? []) s.scheduler!.remove(schedule.id);
      releaseAppFiles(s, gone.widget, []); // a removed mini-app to-do's takes go to the clean-up
    }
    stopRuns(this.t, task, by);
    for (const gone of [task, ...parts]) waitsEnded(this.t, gone, 'removed');
  }
}

/**
 * What one update changed that a reader of the thread acts on – its words, its time, its quest, its done-when, its notes –
 * in one line ("Time: Sat 21 Nov 09:00 · Notes updated"; changed() adds who did it); undefined when none of them changed.
 */
function changeText(t: TaskServiceImpl, before: Task, task: Task): string | undefined {
  const zone = dayZone(t.s);
  const now = t.s.clock.now();
  const parts: string[] = [];
  if (task.title !== before.title) parts.push(`Title: "${excerpt(task.title, 80)}"`);
  if (task.at !== before.at || task.minutes !== before.minutes) {
    const length = task.minutes ? `, ${task.minutes} min` : '';
    parts.push(task.at === undefined ? (task.minutes ? `Length: ${task.minutes} min` : 'Time removed')
      : isDayOnly(task, zone) ? `Day: ${dayName(task.at, zone, now)}` : `Time: ${dueText(task.at, zone, now)}${length}`);
  }
  if (task.parentId !== before.parentId) {
    parts.push(task.parentId ? `Moved to quest "${excerpt(t.repo.get(task.parentId)?.title ?? task.parentId, 60)}"` : 'Taken out of its quest');
  }
  const doneWhen = task.doneWhen?.trim() ?? '';
  if (doneWhen !== (before.doneWhen?.trim() ?? '')) parts.push(doneWhen ? `Done when: ${excerpt(doneWhen, 80)}` : 'Done-when cleared');
  if (task.notes !== before.notes) parts.push('Notes updated');
  return parts.length ? parts.join(' · ') : undefined;
}

/**
 * The change line stands as `by`'s own in the task's thread (made now when missing): `by` is an agent of that thread –
 * chats.status shows anyone else's line as the system's. Then "(by …)" would only repeat its author (REAL-2 S4: "Day:
 * Sat 21 Nov · Notes updated (by Manager)" by the Manager, its own line about the day right after).
 */
function ownLine(t: TaskServiceImpl, taskId: string, by: string): boolean {
  try {
    const room = threadOf({ ...t.s, tasks: t }, taskId).id;
    return t.s.chats.members(room).some((member) => member.memberId === by && member.kind === 'agent');
  } catch {
    return false;
  }
}

/** The task's newest status line in its room, when it is its wait line, goes – the line about the new reason stands for it (a change line between them counts as none). */
function dropWaitLine(t: TaskServiceImpl, task: Task): void {
  const room = roomOf(task);
  if (!t.s.chats.get(room)) return;
  try {
    const last = t.s.chats.messages(room, { limit: 50 }).reverse()
      .find((message) => message.kind === 'status' && message.meta.status?.details?.taskId === task.id && message.meta.status.details.status !== undefined);
    if (last?.meta.status?.details?.status === 'waiting') t.s.chats.removeMessage(last.id, SYSTEM_ID);
  } catch (error) {
    t.s.log?.warn('the last wait line was not replaced', { taskId: task.id, error: String(error) });
  }
}

/** An agent's ask to a person (a person's to-do with a widget an agent made): its line in the room is the asker's own. */
function agentAsk(task: Task): boolean {
  return task.assigneeKind === 'human' && task.widget !== undefined && !isHumanActor(task.createdBy) && task.createdBy !== SYSTEM_ID;
}

/** Who handed `task` on, nearest first, each once: its giver (giverOf), then its chain (ledger.givers) back to the first. */
function giversNearestFirst(task: Task): string[] {
  const chain = [giverOf(task), ...[...(task.ledger.givers ?? [])].reverse()];
  return chain.filter((id, index) => id && chain.indexOf(id) === index);
}

/** A to-do the person answered through its widget or declined: their own line in the chat says it (answer-receipt.ts). */
function answeredTodo(task: Task): boolean {
  if (task.assigneeKind !== 'human' || task.result?.answer === undefined) return false;
  return task.widget !== undefined || task.status === 'dropped';
}

/**
 * An ask the agent that made it drops itself – withdrawn, it leaves the person's list quietly. Done is no withdrawal
 * (REAL-2 S2Q-C: the to-do Tessa closed on the person's word had no line saying so): it gets its line.
 */
function withdrawnAsk(task: Task, by: string): boolean {
  return task.status === 'dropped' && task.assigneeKind === 'human' && by === task.createdBy && !isHumanActor(by);
}
