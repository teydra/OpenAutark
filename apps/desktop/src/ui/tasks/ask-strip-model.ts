// The strip above the chat composer (B-078 D9, ui/chat/AskStrip.tsx), pure: which important question it shows and
// which quick answers it offers. The question: the newest open important to-do (priority ≥ 1 or an "important" ask
// block) that is anchored to a message in a chat – this chat's first, else the newest of any chat. The answers: a
// choice's options, a confirm's label, an older approve card's Yes / No (at most STRIP_ANSWERS); every other widget
// only offers the reply.
// 04.12.2026 (a task opens as the normal chat): in a task's room the strip is what of this task waits on the person – the
// oldest open ask of the task or of one of its parts, important or not, with how many more wait (roomAsk); its line may
// stand in the room or in another chat (lineRoomOf). A room without one keeps the rule above.
// Owns: these rules (unit-tested in test/unit/task-center/ask-strip.test.ts). Never: imports the store, rpc or the DOM.

import type { TaskView } from '../../shared/model/tasks.ts';
import { YES_NO, isImportantAsk } from '../../shared/blocks/catalog.ts';
import { ownerOf } from '../../shared/model/tasks.ts';

/** At most this many answer buttons (the strip keeps one fixed line). */
export const STRIP_ANSWERS = 3;

type StripTodo = Pick<TaskView, 'id' | 'status' | 'priority' | 'widget' | 'messageId' | 'conversationId' | 'createdAt' | 'assigneeKind'>;
type RoomTodo = StripTodo & Pick<TaskView, 'parentId' | 'createdBy' | 'assigneeId'>;

/** The chat an ask's line stands in: its message's chat, else its task's room (a part's is its task's). */
export const lineRoomOf = (todo: Pick<TaskView, 'id' | 'parentId' | 'conversationId'>): string => todo.conversationId ?? todo.parentId ?? todo.id;

/** Someone's open question to the person with a line to go to (no reminder of their own, no mini-app, no colleague's). */
function isOpenAsk(todo: RoomTodo): boolean {
  const type = String(todo.widget?.type ?? '');
  return todo.assigneeKind === 'human' && ownerOf(todo) === 'human' && todo.status !== 'done' && todo.status !== 'dropped' && Boolean(todo.messageId)
    && type !== '' && type !== 'timer' && type !== 'app' && todo.createdBy !== 'human';
}

/** In the room of task `roomId`: the oldest open ask of the task or its parts and how many more wait; undefined: none. */
export function roomAsk<T extends RoomTodo>(todos: readonly T[], roomId: string): { todo: T; more: number } | undefined {
  const asks = todos.filter((todo) => isOpenAsk(todo) && (todo.id === roomId || todo.parentId === roomId)).sort((a, b) => a.createdAt - b.createdAt);
  return asks.length ? { todo: asks[0], more: asks.length - 1 } : undefined;
}

/** Open, important and anchored to a chat message. */
export function isStripAsk(todo: StripTodo): boolean {
  if (todo.assigneeKind !== 'human' || todo.status === 'done' || todo.status === 'dropped') return false;
  if (!todo.messageId || !todo.conversationId || String(todo.widget?.type) === 'app') return false;
  return todo.priority >= 1 || isImportantAsk(todo.widget ?? {});
}

/** The to-do the strip shows in `conversationId`: this chat's newest important ask, else the newest of any chat. */
export function stripAsk<T extends StripTodo>(todos: readonly T[], conversationId: string): T | undefined {
  const open = todos.filter(isStripAsk).sort((a, b) => b.createdAt - a.createdAt);
  return open.find((todo) => todo.conversationId === conversationId) ?? open[0];
}

/** The quick answers the strip offers for a widget (each fills the composer as a reply; the person sends). */
export function stripAnswers(widget: TaskView['widget']): string[] {
  if (!widget) return [];
  switch (widget.type) {
    case 'choice': {
      const options = Array.isArray(widget.options) ? widget.options : [];
      return options.map((option) => (typeof option === 'string' ? option : String((option as { label?: unknown })?.label ?? '')))
        .map((label) => label.trim()).filter(Boolean).slice(0, STRIP_ANSWERS);
    }
    case 'confirm': return [typeof widget.confirmLabel === 'string' && widget.confirmLabel.trim() ? widget.confirmLabel.trim() : 'Done'];
    case 'approve': return [...YES_NO];
    default: return [];
  }
}
