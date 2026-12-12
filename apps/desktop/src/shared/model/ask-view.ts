// One ask as every view draws it away from its message (A3 rule 4, round 04.12.2026 – owner: "the user sees it but doesn't
// really see it"): the waiting card, a list row, the task head. Built from the to-do's row alone (rule 2: title = the
// question, notes = the context, widget = how to answer) – the asking agent's room line holds the same (runtime/tasks/
// human.ts postAsk), a chat block's to-do gets its notes from its message (ingestBlocks). The question is the widget's own
// question, else the title; the context is the notes, else the widget's `why`. Every ask has a line (the start gives one to
// any that lacks it – tasks/watch.ts recover), so no view reads an ask without one.
// Owns: that view-model (askView) and its two readings (fullQuestion, askContext – the waiting cards read them too).
// Never: reads a store or a clock, cuts the question, or words an answer.

import type { UiBlock } from '../blocks/catalog.ts';
import { shownWidget, type Task } from './tasks.ts';

/** What an ask view needs to name: a member by id; a task's title by id (its quest), when the caller knows it. */
export interface AskNames {
  nameOf(id: string): string;
  titleOf?(taskId: string): string | undefined;
}

export interface AskView {
  /** The ask's own to-do (answer it with tasks.finish / blocks.answer by this id). */
  taskId: string;
  /** The full question, one sentence that stands alone – never cut. */
  question: string;
  /** What it is about, what the asker does with the answer, what each option leads to (Markdown; '' when it has none). */
  context: string;
  /** Who asks, by name. */
  from: string;
  /** Who asks, by id (an agent's id, or a person's). */
  fromId: string;
  /** The task it belongs to (its quest) – opening it opens that task; none for a lone ask. */
  about?: { id: string; title: string };
  /** How the person answers (the to-do's widget, an ask block); none for a to-do without one. */
  block?: UiBlock;
  /** When it was asked. */
  since: number;
  /**
   * Its line in a room: the message the asker posted it in (the room scrolls there) – a chat block's in its chat, a tool
   * ask's in its task's room (its quest's for a part: the row keeps no chat of its own); none only while its line could not
   * be posted.
   */
  line?: { conversationId: string; messageId: string };
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/**
 * The whole question: the block's own question or title, else the to-do's title – the full text of a widget field when the
 * title is only its cut form (a chat block's to-do title is cut at 120 characters, runtime/tasks/widgets.ts titleForBlock).
 */
export function fullQuestion(task: Pick<Task, 'title' | 'widget'>): string {
  const widget = (task.widget ?? {}) as Record<string, unknown>;
  const own = text(widget.question) || text(widget.title);
  if (own) return own;
  const title = task.title.trim();
  if (!title.endsWith('…')) return title;
  const start = title.slice(0, -1).trimEnd();
  const full = [widget.action, widget.label, widget.instructions].map(text).find((value) => value.replace(/\s+/g, ' ').startsWith(start));
  return full ?? title;
}

/** Its context: the to-do's notes, else its widget's `why`; '' when it has none. */
export function askContext(task: Pick<Task, 'notes' | 'widget'>): string {
  return task.notes.trim() || text((task.widget as { why?: unknown } | undefined)?.why);
}

/** The ask `task` as every view draws it (see the header). */
export function askView(task: Pick<Task, 'id' | 'title' | 'notes' | 'widget' | 'at' | 'createdBy' | 'createdAt' | 'parentId' | 'conversationId' | 'messageId'>, names: AskNames): AskView {
  const widget = shownWidget(task);
  const parentTitle = task.parentId ? names.titleOf?.(task.parentId) : undefined;
  return {
    taskId: task.id,
    question: fullQuestion(task),
    context: askContext(task),
    from: names.nameOf(task.createdBy),
    fromId: task.createdBy,
    ...(task.parentId ? { about: { id: task.parentId, title: parentTitle ?? '' } } : {}),
    ...(widget ? { block: widget } : {}),
    since: task.createdAt,
    ...(task.messageId ? { line: { conversationId: task.conversationId ?? task.parentId ?? task.id, messageId: task.messageId } } : {}),
  };
}
