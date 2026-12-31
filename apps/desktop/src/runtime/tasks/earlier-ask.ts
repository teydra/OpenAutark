// A question that changed on an open to-do (30.12.2026, 3.1.84): a "yes" given to the old one, by a phone that was offline
// or a card still on the screen, never counts as a yes to the new one. Every question has a block id of its own; the app
// sends the id it drew inside the answer (`asked` – not a field of the call, which a PC from before would refuse), and the
// to-do keeps its last questions, so the line still says what was answered and reaches the agent that asked it.
// Owns: the kept questions, the new id and which question an answer belongs to. Never: writes a row or posts a line.

import { createHash } from 'node:crypto';
import { blockId } from '../../shared/blocks/validate.ts';
import { isHumanActor } from '../../shared/model/people.ts';
import type { UiBlock } from '../../shared/blocks/catalog.ts';
import type { EarlierAsk, Task } from '../../shared/model/tasks.ts';
import type { ChatService } from '../contracts.ts';
import { titleForBlock } from './widgets.ts';

const KEPT = 3;

/** Whether `task`'s question is another one than before (a timer is a time, no question). */
export const askChanged = (before: Task, task: Task): boolean =>
  before.widget?.type !== 'timer' && task.widget?.type !== 'timer' && JSON.stringify(before.widget) !== JSON.stringify(task.widget);

/** On the draft of a changed to-do: the question it had is kept, the new one gets its own id. */
export function keepEarlier(before: Task, draft: Task): void {
  if (!askChanged(before, draft)) return;
  const earlier: EarlierAsk = { ...(before.widget ? { block: before.widget } : {}), ...(before.messageId ? { messageId: before.messageId } : {}) };
  draft.ledger = { ...draft.ledger, earlier: [...(draft.ledger.earlier ?? []), earlier].slice(-KEPT) };
  if (draft.widget) draft.widget = { ...draft.widget, id: blockId(`${draft.id}-q${before.rev}`) };
}

/** The answer without the id of the question it was given to, and that id. */
export function takeAsked(answer: unknown): { answer: unknown; asked?: string } {
  if (!answer || typeof answer !== 'object' || Array.isArray(answer) || typeof (answer as { asked?: unknown }).asked !== 'string') return { answer };
  const { asked, ...rest } = answer as { asked: string };
  return { answer: rest, asked };
}

/** A question an answer was given to that is not the open one: `known` false when the app did not say which. */
export interface OtherAsk { known: boolean; key: string; block?: UiBlock; messageId?: string; question: string }

/** The to-do whose earlier question stood in this message: the line was edited, or another agent asks in a newer one. */
export function earlierTodo(s: { chats: Pick<ChatService, 'message'>; tasks: { get(id: string): Task | undefined } }, messageId: string): Task | undefined {
  const about = s.chats.message(messageId)?.taskId;
  const task = about ? s.tasks.get(about) : undefined;
  return task?.ledger.earlier?.some((item) => item.messageId === messageId) ? task : undefined;
}

/** Which other question than the open one a person's answer belongs to; undefined: it answers the open one, or the plain to-do. */
export function otherAsk(task: Task, answer: unknown, asked: string | undefined, by: string): OtherAsk | undefined {
  const kept = task.ledger.earlier;
  if (!kept?.length || !isHumanActor(by) || (asked !== undefined && asked === task.widget?.id)) return undefined;
  const old = asked === undefined ? undefined : kept.findLast((item) => item.block?.id === asked);
  if (old) return { known: true, key: asked!, block: old.block, messageId: old.messageId, question: titleForBlock(old.block!) };
  const shape = shapeOf(answer);
  if (asked === undefined && !task.widget && !shape) return undefined; // a plain "Done" on a to-do without a question
  const cut = (text: string) => (text.length > 45 ? `${text.slice(0, 44)}…` : text);
  const before = kept.at(-1)!.block;
  const names = [before ? titleForBlock(before) : task.title, task.widget ? titleForBlock(task.widget) : task.title].map((text) => `"${cut(text)}"`);
  return { known: false, key: `${task.id}-unclear-${createHash('sha256').update(JSON.stringify(answer) ?? '').digest('hex').slice(0, 12)}`, block: shape, messageId: task.messageId, question: `unclear which, it had changed: ${names.join(' or ')}` };
}

/** A block of the kind this answer comes from, so its line says what was picked without borrowing either question's words. */
function shapeOf(answer: unknown): UiBlock | undefined {
  const a = (answer && typeof answer === 'object' ? answer : {}) as Record<string, unknown>;
  const type = 'choice' in a || 'choices' in a ? 'choice' : 'values' in a ? 'form' : 'confirmed' in a ? 'confirm' : 'approved' in a ? 'approve' : 'checked' in a ? 'checklist'
    : 'verdict' in a ? 'review' : 'files' in a ? 'upload' : 'seconds' in a ? 'record' : undefined;
  return type ? { type } as UiBlock : undefined;
}
