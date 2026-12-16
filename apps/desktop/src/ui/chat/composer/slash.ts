// Slash commands typed into the composer: /task /important /todo (/important sets the level of the next message, or
// sends its text at that level). Parsing is pure; execution calls the same RPCs as the menus. A command whose RPC this
// connection may not call (session.can) is neither offered nor parsed – the text then goes to the
// chat as written. The menus' level entry (sendMenuItems: the Plus menu and the Send button's right-click menu) does
// the same as /important and is never greyed out (owner 04.11.2026): with nothing to send yet it sets
// the draft's level (a second pick sets it back to normal, the tick shows it).
// A person cannot send silently (owner 15.12.2026); silent lines are the agents' and the system's.
// Quests 20.11.2026: "/todo text" is the Tasks page's input line – rebuild tasks P7: through the one task door itself
// (tasks.addLine, from this chat: the task's origin), so it stands where the door's own default sends a line; one toast names
// the task and who got it (receiver-name.ts), Open shows it.
// 04.12.2026 (A2): "+ › Task" and "/task text" go through the same one door (tasks.addLine, this chat the origin – one
// task per line, as the Tasks page's line), no tasks.create of their own; in a task's room each line becomes a part of
// that task (`quest`: the room's id is its task's).
// Owns: the command list, their effects and the level entry. Never: free-text interpretation (agents do).

import type { MethodName } from '../../../shared/api/methods.ts';
import { newId } from '../../../shared/ids.ts';
import type { ConversationSummary } from '../../../shared/model/chat.ts';
import type { SendLevel } from './draft.ts';
import { rpc } from '../../lib/rpc.ts';
import { can } from '../../lib/session.ts';
import { pushToast, toastError } from '../../lib/toasts.ts';
import type { MenuItem } from '../../lib/ui.tsx';
import { receiverName } from '../receiver-name.ts';
import { isTaskRoom } from '../threads.ts';

/** What the Send entries do (the Plus menu and the Send button's right-click menu share them). */
export interface SendActions {
  /** Sends the draft now at this level; undefined while there is nothing to send yet. */
  sendAs?: (level: SendLevel) => void;
  /** The draft's level and how to set it (what the level entry does while there is nothing to send). */
  level: SendLevel;
  setLevel: (level: SendLevel) => void;
}

/** Send as important – sends, or with nothing to send sets the draft's level. */
export function sendMenuItems(actions: SendActions): MenuItem[] {
  const important = actions.level === 'important';
  return [
    { label: 'Send as important', description: 'Reaches agents at work right away', checked: important, onSelect: () => (actions.sendAs ? actions.sendAs('important') : actions.setLevel(important ? 'normal' : 'important')) },
  ];
}

export interface SlashCommand {
  name: string;
  hint: string;
  /** The RPCs the command needs. */
  needs: MethodName[];
}

export const SLASH_COMMANDS: SlashCommand[] = [
  { name: 'task', hint: 'Create a task', needs: ['tasks.addLine'] },
  { name: 'important', hint: 'Mark as important', needs: ['messages.send'] },
  { name: 'todo', hint: 'Add to your tasks', needs: ['tasks.addLine'] },
];

/** The commands this connection may run. */
export function availableCommands(): SlashCommand[] {
  return SLASH_COMMANDS.filter((command) => command.needs.every((method) => can(method)));
}

export function parseSlash(text: string): { name: string; arg: string } | null {
  const match = /^\/([a-z]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!match || !availableCommands().some((command) => command.name === match[1])) return null;
  return { name: match[1], arg: (match[2] ?? '').trim() };
}

/**
 * "+ › Task" / "/task text": the text through the one task door from this chat (the door's own receiver, one task per
 * line); in a task's room each is a part of that task. One toast names the task and who got it. False: nothing made.
 */
export async function createTaskFromText(chat: Pick<ConversationSummary, 'id' | 'task'>, text: string): Promise<boolean> {
  const line = text.trim();
  if (!line) return false;
  try {
    const result = await rpc.call('tasks.addLine', { text: line, clientId: newId('up'), from: { chat: chat.id }, ...(isTaskRoom(chat) ? { quest: chat.id } : {}) });
    const task = result.tasks[0];
    if (task) pushToast({ title: `✓ ${isTaskRoom(chat) ? 'Part' : 'Task'} → ${receiverName(result)}`, body: task.title, taskId: task.id, tone: 'info' });
    return true;
  } catch (error) {
    toastError(error, 'Task could not be created');
    return false;
  }
}

export interface SlashContext {
  chat: ConversationSummary;
  setLevel: (level: SendLevel) => void;
  /** Sends the whole draft (files, secrets, reply – composer/send.ts) with `body` as its text; true when sent. */
  send: (body: string, options?: { level?: SendLevel }) => Promise<boolean>;
}

/** Runs a slash command. Returns true when the composer should be cleared. */
export async function runSlash(command: { name: string; arg: string }, ctx: SlashContext): Promise<boolean> {
  const { chat } = ctx;
  const { arg } = command;
  switch (command.name) {
    case 'task':
      return arg ? createTaskFromText(chat, arg) : false;
    case 'important':
      if (!arg) { ctx.setLevel('important'); return true; }
      return ctx.send(arg, { level: 'important' });
    case 'todo':
      if (!arg) return false;
      try {
        const result = await rpc.call('tasks.addLine', { text: arg, clientId: newId('up'), from: { chat: chat.id } });
        const task = result.tasks[0];
        if (task) pushToast({ title: `✓ Task → ${receiverName(result)}`, body: task.title, taskId: task.id, tone: 'info' });
        return true;
      } catch (error) { toastError(error); return false; }
    default:
      return false;
  }
}
