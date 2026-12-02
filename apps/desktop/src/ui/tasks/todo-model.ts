// Pure helpers behind the person's to-dos (split out of tasks/model.ts): a to-do's label (the notice band's words too),
// where a widget's answer goes, widget icons (a mini-app to-do, F01: own icon) and the "Show as…" choices (none for
// mini-apps or host-bound cards).
// Owns: these rules (unit-tested in test/unit/ui/tasks-model.test.ts and todo-model.test.ts).
// Never: imports the store, rpc or the DOM – callers pass data in, so tests run in Node.

import { appWidgetOf } from '../../shared/blocks/app-todo.ts';
import { isHostBoundTodo } from '../../shared/blocks/catalog.ts';
import type { Task, TodoWidget } from '../../shared/model/tasks.ts';
import type { IconName } from '../lib/icons.tsx';

// ------------------------------------------------------------------ labels, icons, "Show as…"

/** Row label of a to-do: its title (the same words on the Tasks page, a chip and the notice band). identity-sync P5: a
 *  person joins with the Company ID and Accept, so there is no join-request to-do to say as a sentence any more. */
export function todoLabel(task: Pick<Task, 'title' | 'widget' | 'createdBy'>): string {
  return task.title;
}

/** Where an answer from the list goes (structurally an AskTarget of blocks/ask.ts). */
export function askTargetOf(task: Pick<Task, 'id'>): { kind: 'task'; taskId: string } {
  return { kind: 'task', taskId: task.id };
}

export function widgetIcon(widget: TodoWidget | undefined): IconName {
  switch (widget?.type) {
    case 'app': return 'app-window';
    case 'approve': return 'shield-check';
    case 'record': return widget.mode === 'video' ? 'camera' : widget.mode === 'screen' ? 'monitor' : 'microphone';
    case 'timer': return 'clock';
    case 'upload': return 'paperclip';
    case 'checklist': return 'list-checks';
    case 'form': return 'pencil-simple';
    case 'choice': return 'chat-circle-dots';
    case 'review': return 'magnifying-glass';
    default: return 'check-circle';
  }
}

export const SHOW_AS: ReadonlyArray<{ type: string; label: string }> = [
  { type: 'confirm', label: 'Confirm' },
  { type: 'checklist', label: 'Checklist' },
  { type: 'timer', label: 'Reminder' },
  { type: 'record', label: 'Recording' },
  { type: 'upload', label: 'Upload' },
  { type: 'choice', label: 'Choice' },
  { type: 'form', label: 'Text' },
  { type: 'review', label: 'Review' },
]; // B-078: no "Approval" – a yes/no is a Choice

/**
 * "Show as…" choices; none for mini-apps or cards the host bound to the person (approvals,
 * permission setups, access requests) – switching would drop them.
 */
export function showAsOptions(task: Pick<Task, 'widget' | 'createdBy' | 'assigneeKind'>): ReadonlyArray<{ type: string; label: string }> {
  if (task.assigneeKind !== 'human' || isHostBoundTodo(task) || appWidgetOf(task.widget)) return [];
  return SHOW_AS;
}
