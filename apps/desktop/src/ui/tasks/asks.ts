// A work task whose agent waits for the person's permission (Secure mode holds a step until "Allow once", "Always" or No;
// 09.12.2026, task 24.1.16 – Sara's Gerda case on 0.3.42: the task said only "open" and nothing pointed at the card, so a
// first-day user thought the AI was stuck). The permission ask is the person's open to-do (runtime/tasks/approval-todo.ts)
// and it names the work task (ledger.askedFor): that is the one source – no status is stored on the work task, and the
// line goes with the to-do when it is answered, declined, released by a settings change or no longer waiting.
// Owns: the line's words, which ask a task waits on, which ask a room holds, whether a live run is held and the one tap to its card. Never: stores or
// asks anything itself.

import { computed } from '@preact/signals';
import type { TaskView } from '../../shared/model/tasks.ts';
import { isAskTask } from '../blocks/ask.ts';
import { activity } from '../lib/store.ts';
import { taskViews, isOpenTask } from '../lib/task-map.ts';
import { openTask } from './jump.ts';
import { holdsRun, WAITS_FOR_YOU } from './waiting.ts';

export { WAITS_FOR_YOU };

/** work task id → the open to-do that asks for it. */
const asks = computed(() => {
  const map = new Map<string, string>();
  for (const task of taskViews.value.values()) {
    const work = task.ledger?.askedFor;
    if (work && isOpenTask(task) && !map.has(work)) map.set(work, task.id);
  }
  return map;
});

/**
 * room (chat or task) → the oldest open permission ask held in it (its to-do's ledger.askedIn, runtime/tasks/approval-todo.ts).
 * 11.12.2026 (task 24.1.16): a step held in a chat turn shows its card in that chat (chat/HeldStep.tsx) – the same to-do
 * the Tasks page and the notice show, so an answer in one place is the answer everywhere.
 */
const heldRooms = computed(() => {
  const map = new Map<string, TaskView>();
  for (const task of taskViews.value.values()) {
    const room = task.ledger?.askedIn;
    if (!room || !isOpenTask(task) || !isAskTask(task)) continue;
    const known = map.get(room);
    if (!known || task.createdAt < known.createdAt) map.set(room, task);
  }
  return map;
});

/** The open permission ask whose step waits in this room, if one does. */
export function heldIn(roomId: string): TaskView | undefined {
  return heldRooms.value.get(roomId);
}

/** The pending ask's to-do for this work task, if its agent waits for the person now. */
export function askFor(taskId: string): string | undefined {
  return asks.value.get(taskId);
}

/** The open permission asks, each with the run or the work it holds. */
const steps = computed(() => [...taskViews.value.values()].filter((task) => (task.ledger?.askedRun ?? task.ledger?.askedFor) !== undefined && isOpenTask(task)));

type AskingRun = { runId?: string; taskId?: string; split?: object; chats?: readonly string[] };

/**
 * The open ask that a step of this live run waits on (its to-do): the one that names the run, else its task's
 * (waiting.ts holdsRun); for a chat's own turn also an ask in its chat that names no run.
 */
export function askOf(run: AskingRun): string | undefined {
  const live = (id: string) => activity.value.some((one) => one.runId === id);
  const ask = steps.value.find((one) => run.runId !== undefined && one.ledger?.askedRun === run.runId) ?? steps.value.find((one) => holdsRun(one, run, live));
  if (ask || run.split || run.taskId) return ask?.id;
  return (run.chats ?? []).map(heldIn).find((one) => one !== undefined && one.ledger?.askedRun === undefined)?.id;
}

/** Whether a step of this live run waits for the person's click. */
export const isHeld = (run: AskingRun): boolean => askOf(run) !== undefined;

/** One tap on the line: the ask's own view with its choice (Allow once · Always · Decline); in a room that shows the card itself, the card. */
export function openAsk(taskId: string): void {
  const card = heldIn(taskId) && document.querySelector('.held-step'); // the card already stands in this room (chat/HeldStep.tsx): bring it into view, do not leave the room
  if (card) { card.scrollIntoView({ block: 'center' }); return; }
  const todo = asks.peek().get(taskId);
  if (todo) openTask(todo);
}
