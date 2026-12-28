// Which shell-wide entry points this connection may use (DEV4: a phone never sees a control that
// can only be refused – lib/session.ts can()): the command palette's actions
// and whether a chat route may render (a To-do-only phone that lands on #/chat/<id>, e.g.
// from an older notification, gets the Tasks page instead of a chat it may not read).
// Owns: these gates. Never: the controls themselves or what they do.

import { can, session } from '../lib/session.ts';
import { canSendFeedback } from '../feedback/feedback.ts';

/** The palette's own actions (CommandPalette entry ids). */
export type PaletteActionId = 'a:new-task' | 'a:tasks' | 'a:sidebar' | 'a:feedback' | 'a:work-stop' | 'a:work-resume' | 'a:moonwalk';

/** The palette actions this connection may use; 'New task in this chat' also needs an open chat, 'Tasks' its list, todos.list. */
export function paletteActions(chatId?: string | null): Set<PaletteActionId> {
  const ids: PaletteActionId[] = ['a:sidebar'];
  if (can('todos.list')) ids.push('a:tasks');
  if (chatId && can('tasks.create')) ids.push('a:new-task');
  if (canSendFeedback()) ids.push('a:feedback');
  if (can('work.stop')) ids.push('a:work-stop'); // the emergency stop (shell/work-stop.ts)
  if (can('work.resume')) ids.push('a:work-resume');
  if (can('moonwalk.start')) ids.push('a:moonwalk'); // a job for the browser (workspace/MoonBar.tsx)
  return new Set(ids);
}

/** False once the session says this connection may not read chats (shell/views.ts shows the Tasks page). */
export function chatRouteAllowed(): boolean {
  return !session.value || can('messages.list');
}

/** Both buttons end in a writable chat. A person without permission to start chats cannot open a new hire's 1:1 either. */
export function creationAllowed(kind: 'chat' | 'agent'): boolean {
  return can('chats.create') && (kind === 'chat' || (can('agents.create') && can('chats.direct')));
}
