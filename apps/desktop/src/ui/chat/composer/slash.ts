// Slash commands typed into the composer: /task /model /important /silent /todo /feedback (/important and
// /silent set the level of the next message, or send their text at that level; a schedule is "Schedule…" in the Plus
// menu). Parsing is pure; execution calls the same RPCs as the menus. A command whose RPC this
// connection may not call (session.can) is neither offered nor parsed – the text then goes to the
// chat as written. The menus' level entries (sendMenuItems: the Plus menu and the Send button's right-click menu) do
// the same as /important and /silent, and none is ever greyed out (owner 04.11.2026): with nothing to send yet they set
// the draft's level (a second pick sets it back to normal, the tick shows it).
// 16.11.2026: "/feedback text" sends the report like the feedback menu's Send – this device writes its own row (ui/feedback/report.ts,
// Einfach-Runde 29.11.2026) – with one status-line toast (its report number, or that it waits and goes by itself).
// Quests 20.11.2026: "/todo text" is the Tasks page's input line – rebuild tasks P7: through the one task door itself
// (tasks.addLine, from this chat: the task's origin), so it stands where the door's own default sends a line; one toast names
// the task and who got it (message-task.ts receiverName), Open shows it.
// 04.12.2026 (A2): "+ › Task" and "/task text" go through the same one door (tasks.addLine, this chat the origin – one
// task per line, as the Tasks page's line), no tasks.create of their own; in a task's room each line becomes a part of
// that task (`quest`: the room's id is its task's).
// Owns: the command list, their effects and the level entries. Never: free-text interpretation (agents do).

import { iosStoreTextOnly } from '../../lib/store-text-only.ts';
import type { MethodName } from '../../../shared/api/methods.ts';
import { newId } from '../../../shared/ids.ts';
import type { ConversationSummary, MessageLevel } from '../../../shared/model/chat.ts';
import { rpc } from '../../lib/rpc.ts';
import { can } from '../../lib/session.ts';
import { feedbackOpen } from '../../lib/shell-state.ts';
import { announceSent, heldText } from '../../feedback/delivery.ts';
import { here } from '../../feedback/popover-state.ts';
import { submitEntry, textEntry } from '../../feedback/report.ts';
import { errorText } from '../../lib/rpc.ts';
import { pushToast, toastError } from '../../lib/toasts.ts';
import type { MenuItem } from '../../lib/ui.tsx';
import { receiverName } from '../message-task.ts';
import { isTaskRoom } from '../threads.ts';

/** What the Send entries do (the Plus menu and the Send button's right-click menu share them). */
export interface SendActions {
  /** Sends the draft now at this level (in schedule mode: schedules it); undefined while there is nothing to send yet. */
  sendAs?: (level: MessageLevel) => void;
  /** The draft's level and how to set it (what a level entry does while there is nothing to send). */
  level: MessageLevel;
  setLevel: (level: MessageLevel) => void;
  /** Switches the composer into schedule mode. */
  schedule?: () => void;
  /** The composer is in schedule mode. */
  scheduling?: boolean;
}

/** Send as important / Send silently / Schedule… – a level entry sends, or with nothing to send sets the draft's level. */
export function sendMenuItems(actions: SendActions): MenuItem[] {
  const verb = actions.scheduling ? 'Schedule' : 'Send';
  const pick = (level: MessageLevel) => (actions.sendAs ? actions.sendAs(level) : actions.setLevel(actions.level === level ? 'normal' : level));
  return [
    { label: `${verb} as important`, description: 'Reaches agents at work right away', checked: actions.level === 'important', onSelect: () => pick('important') },
    { label: `${verb} silently`, description: 'No notification; wakes only @mentions', checked: actions.level === 'silent', onSelect: () => pick('silent') },
    ...(can('messages.schedule') ? [{ label: 'Schedule…', description: 'Later, or on repeat', checked: actions.scheduling, onSelect: () => actions.schedule?.() }] : []),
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
  { name: 'model', hint: 'Choose model', needs: ['chats.update'] },
  { name: 'important', hint: 'Mark as important', needs: ['messages.send'] },
  { name: 'silent', hint: 'Send without notifying', needs: ['messages.send'] },
  { name: 'todo', hint: 'Add to your tasks', needs: ['tasks.addLine'] },
  { name: 'feedback', hint: 'Report a bug or idea', needs: ['feedback.status'] }, // every device sends its own report
];

/** The commands this connection may run. */
export function availableCommands(): SlashCommand[] {
  return SLASH_COMMANDS.filter((command) => (command.name !== 'feedback' || !iosStoreTextOnly()) && command.needs.every((method) => can(method)));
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

/** "/feedback text": this device sends its own report (outbox → the mailbox); one toast: its number, or that it waits and goes by itself. */
export async function feedbackFromText(text: string, conversationId: string): Promise<boolean> {
  if (iosStoreTextOnly()) return false;
  const outcome = await submitEntry(textEntry(text, { ...here(), view: 'chat', conversationId }));
  if (outcome.kind === 'sent') announceSent(outcome.report);
  else if (outcome.kind === 'held') pushToast({ title: 'Feedback waits', body: heldText('browser') }, 6000);
  else { toastError(new Error(errorText(outcome.error)), 'Feedback could not be sent'); return false; }
  return true;
}
export interface SlashContext {
  chat: ConversationSummary;
  openModelMenu: () => void;
  setLevel: (level: MessageLevel) => void;
  /** Sends the whole draft (files, secrets, reply – composer/send.ts) with `body` as its text; true when sent. */
  send: (body: string, options?: { level?: MessageLevel }) => Promise<boolean>;
}

/** Runs a slash command. Returns true when the composer should be cleared. */
export async function runSlash(command: { name: string; arg: string }, ctx: SlashContext): Promise<boolean> {
  const { chat } = ctx;
  const { arg } = command;
  switch (command.name) {
    case 'task':
      return arg ? createTaskFromText(chat, arg) : false;
    case 'model':
      ctx.openModelMenu();
      return true;
    case 'important':
    case 'silent':
      if (!arg) { ctx.setLevel(command.name); return true; }
      return ctx.send(arg, { level: command.name });
    case 'todo':
      if (!arg) return false;
      try {
        const result = await rpc.call('tasks.addLine', { text: arg, clientId: newId('up'), from: { chat: chat.id } });
        const task = result.tasks[0];
        if (task) pushToast({ title: `✓ Task → ${receiverName(result)}`, body: task.title, taskId: task.id, tone: 'info' });
        return true;
      } catch (error) { toastError(error); return false; }
    case 'feedback':
      if (iosStoreTextOnly()) return false; // typed by hand: the Store build has no feedback (the list leaves it out)
      if (!arg) { feedbackOpen.value = { view: 'chat', conversationId: chat.id }; return true; }
      return feedbackFromText(arg, chat.id);
    default:
      return false;
  }
}
