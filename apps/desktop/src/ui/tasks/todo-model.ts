// Pure helpers behind the person's to-dos (split out of tasks/model.ts): a to-do's label (the notice band's words too),
// where a widget's answer goes and widget icons (a mini-app to-do, F01: own icon).
// Owns: these rules (unit-tested in test/unit/ui/tasks-model.test.ts and todo-model.test.ts).
// Never: imports the store, rpc or the DOM – callers pass data in, so tests run in Node.

import type { Task, TodoWidget } from '../../shared/model/tasks.ts';
import type { IconName } from '../lib/icons.tsx';

// ------------------------------------------------------------------ labels, icons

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
