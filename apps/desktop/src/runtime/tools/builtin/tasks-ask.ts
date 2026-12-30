// The question on a person's to-do, as tasks.save takes it (30.12.2026, 3.1.84: out of tasks.ts, and a question can now be
// changed). `ask` without id makes one; with id it replaces the open one or adds one to a plain to-do, {} takes it off;
// the title stays unless the call names a new one. `shown` keeps a to-do out of the person's list while nothing is needed
// of them. How the asker's line in the chat follows a change: tasks/human.ts renewAsk.
// Owns: the ask block as stored, the dedupe of an ask, what of it may change, and shown. Never: a write – tasks.ts does it.

import type { ToolContext } from '../types.ts';
import { askProblem, isHostBoundTodo, type UiBlock } from '../../../shared/blocks/catalog.ts';
import { blockId } from '../../../shared/blocks/validate.ts';
import { isFinished, type TaskView } from '../../../shared/model/tasks.ts';
import { isHumanActor } from '../../../shared/model/people.ts';
import { onlyMeLine, type TaskPatch } from '../../tasks/service.ts';
import { approveNotes, normalizeAskWidget } from '../../tasks/widgets.ts';
import { approvalIdOf } from '../../tasks/approval-todo.ts';
import { isQuest } from '../../context/quest-text.ts';
import { isPerson } from './tasks-util.ts';

/** My still open to-do for the same person with the same title, ask type and quest (one is enough; a quest is never one). SQLite's lower() is ASCII-only, so the titles meet in JavaScript. */
export function openAsk(ctx: ToolContext, title: string, at: { owner: string; parentId?: string; type?: string }) {
  const same = (text: string) => text.trim().toLowerCase();
  const rows = ctx.services.db.all<{ id: string; title: string }>(
    `SELECT id, title FROM tasks WHERE created_by = ? AND assignee_kind = 'human' AND kind = 'todo' AND status IN ('open', 'waiting') AND parent_id IS ?
       AND COALESCE(assignee_id, 'human') = ? AND COALESCE(json_extract(widget, '$.type'), '') = ?`,
    [ctx.agent.id, at.parentId ?? null, at.owner, at.type ?? '']);
  const row = rows.find((candidate) => same(candidate.title) === same(title));
  return row ? ctx.services.tasks.get(row.id) : undefined;
}

/** Audit 20.12.2026 (one question asked up to 11 times): an ask with the same words that any agent put to this person in
 * the last 7 days – answered, dropped or open in another quest. Words only: case, punctuation and spacing do not count. */
export function askedBefore(ctx: ToolContext, title: string, owner: string) {
  const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? '';
  const rows = ctx.services.db.all<{ id: string; title: string; status: string; created_by: string }>(
    `SELECT id, title, status, created_by FROM tasks WHERE assignee_kind = 'human' AND widget IS NOT NULL AND COALESCE(assignee_id, 'human') = ? AND created_at >= ?
     ORDER BY created_at DESC`, [owner, ctx.services.clock.now() - 7 * 86_400_000]);
  return rows.find((row) => words(row.title) === words(title));
}

/**
 * The ask block as stored, carrying the title as its question where it has none – the person reads it where the block
 * stands (its room line, its card; 04.12.2026: a block without a question field gets the title as its title); a string
 * says why not.
 */
export function askOf(raw: Record<string, unknown>, title: string): UiBlock | string {
  const normal = normalizeAskWidget(raw);
  if (typeof normal === 'string') return normal;
  const has = (value: unknown) => typeof value === 'string' && value.trim() !== '';
  if (normal.type === 'choice' || normal.type === 'review') { if (!has(normal.question)) normal.question = title; }
  else if (normal.type === 'confirm' && !has(normal.instructions)) normal.instructions = title;
  else if (!has(normal.title) && normal.instructions !== title) normal.title = title;
  return normal;
}

type AskArgs = { ask?: Record<string, unknown>; title?: string; notes?: string; at?: string; shown?: boolean };

/** What `ask` changes on a to-do that exists, `owner` the one who has it after this call; a string says why not. */
export function changedAsk(ctx: ToolContext, current: TaskView, args: AskArgs, owner: string | undefined): Pick<TaskPatch, 'widget' | 'notes' | 'at'> | string {
  if (!args.ask) return {};
  if (!owner || !isPerson(owner) || isQuest(current)) return 'An ask is how a person answers: it goes on a person\'s to-do.';
  if (isFinished(current.status)) return `${current.id} is closed: a new question is a new to-do.`;
  const old = current.widget;
  if (old?.type === 'timer' || isHostBoundTodo(current) || approvalIdOf(ctx.services.db, current.id)) return 'Autark itself made this question; it stays as it is.';
  const line = current.messageId ? ctx.services.chats.message(current.messageId) : undefined;
  if (old && line && (line.taskId !== current.id || line.meta.level !== undefined)) { // the block stands in a message its author wrote
    return `This question stands in a message of the chat ${line.conversationId}: ${typeof old.id === 'string' ? `a new \`\`\`ui block there with "id": "${old.id}" replaces it` : 'I close it as dropped and ask anew'}.`;
  }
  const noDeadline = old?.deadline !== undefined && args.at === undefined ? { at: null } : {}; // its time was the old question's deadline
  if (!Object.keys(args.ask).length) return { widget: undefined, ...noDeadline };
  const block = askOf(args.ask, args.title ?? current.title);
  if (typeof block === 'string') return block;
  const extra = approveNotes(args.ask);
  const notes = [(args.notes ?? current.notes).trim(), extra].filter(Boolean).join('\n\n');
  const problem = askProblem(block, notes);
  if (problem) return problem;
  return { widget: { ...block, id: typeof old?.id === 'string' ? old.id : blockId(current.id) }, ...(extra ? { notes } : {}), ...(block.deadline === undefined ? noDeadline : {}) };
}

/** What `shown` changes: false takes a person's to-do out of their list, true or a new question brings it back; a string says why not. */
export function shownPatch(ctx: ToolContext, current: TaskView, args: AskArgs, owner: string | undefined): Pick<TaskPatch, 'hidden'> | string {
  if (args.shown === undefined) return current.ledger.hidden && args.ask && Object.keys(args.ask).length ? { hidden: false } : {};
  if (!owner || !isPerson(owner) || isQuest(current)) return 'shown is for a person\'s to-do: whether it stands in their list.';
  if (args.shown) return { hidden: false };
  if (current.private) return onlyMeLine();
  if (isHumanActor(current.createdBy) || approvalIdOf(ctx.services.db, current.id)) return 'What the person noted themselves, and a permission Autark asks for, stay in their list.';
  const asks = args.ask ? Object.keys(args.ask).length > 0 : current.widget !== undefined && current.widget.type !== 'timer';
  if (asks) return 'An open question stands in their list until it is answered. When I no longer need the answer, ask: {} in the same call takes the question off and the to-do out of their list.';
  return { hidden: true };
}
