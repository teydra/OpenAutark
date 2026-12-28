// What can be done with a whole chat: rename, image, notifications, pin, put under another chat (B-078), leave (a person's
// device), archive, unarchive, delete, how long its messages stay. Shown in the chat's details › Advanced (details/Advanced.tsx) and in a meeting's
// settings; agents do the same with chat.update. No right-click menu (owner 17.12.2026); export is in Settings > About.
// Owns: these steps, their confirms and failure notices. Never: renders anything.

import type { ConversationSummary, GuestAccess, KeepTime } from '../../shared/model/chat.ts';
import { askText, confirm } from '../lib/ui.tsx';
import { pickFiles } from '../lib/field/pick-files.ts';
import { chatTarget, checkChatTarget, resolveChat } from '../lib/chat-target.ts';
import { pickedScope } from '../lib/local-file-store.ts';
import { uploadFile } from '../lib/files.ts';
import { leaveGone, showsChat } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { activeConversationId, conversations, messages, removeById } from '../lib/store.ts';
import { chatRemoved } from '../lib/chat-map.ts';
import { toastError } from '../lib/toasts.ts';
import { chatTitle } from '../lib/chat-face.tsx';
import { archiveNote, listSection } from './archive.ts';
import { chatUploadGuard, recordKey } from './composer/record-take.ts';
import { orderChats } from './list-order.ts';
import { leaveChat, type LeaveEnv } from './leave.ts';
import { isTaskRoom } from './threads.ts';

type Patch = { title?: string; pinned?: boolean; settings?: Partial<ConversationSummary['settings']> };

async function update(chat: ConversationSummary, patch: Patch, failTitle = 'Could not save'): Promise<void> {
  try { await rpc.call('chats.update', { id: chat.id, ...patch }); } catch (error) { toastError(error, failTitle); }
}

/** Leaves the open chat for the Tasks page when it is the one that went away. */
function away(id: string): void {
  if (activeConversationId.peek() === id) leaveGone({ view: 'tasks' }, showsChat(id));
}

export async function rename(chat: ConversationSummary, words = { title: 'Rename chat', label: 'Chat name', value: chatTitle(chat) }): Promise<void> {
  const title = await askText(words);
  if (title && title !== chat.title) await update(chat, { title }, 'Could not rename');
}

/** The picture and the change go out for whoever was here at the tap, never for another person who came while it was picked or uploaded. */
export async function changeImage(chat: ConversationSummary): Promise<void> {
  try {
    const target = chatTarget(chat.id), author = recordKey(chat.id), scope = pickedScope();
    if (!author || !target || target.chatRef !== chat.chatRef) throw new Error('Waiting for this chat to reconnect.');
    const [file] = await pickFiles({ accept: 'image/*' });
    if (!file) return;
    const current = resolveChat(target.chatRef);
    if (!current || pickedScope() !== scope || recordKey(current.conversationId) !== author) {
      throw new Error('The active user changed. The picture was not sent.');
    }
    const beforeCall = chatUploadGuard(current.conversationId);
    const ref = await uploadFile(file, undefined, { ...current, beforeCall });
    beforeCall();
    if (pickedScope() !== scope || recordKey(current.conversationId) !== author) throw new Error('The active user changed. The picture was not sent.');
    checkChatTarget(current);
    await rpc.call('chats.update', { id: current.conversationId, chatRef: current.chatRef, settings: { image: ref.fileId } });
  } catch (error) { toastError(error, 'Could not change the image'); }
}

/** `gone`: where the person goes once it happened (default: the Tasks page when the chat was open). */
export async function archive(chat: ConversationSummary, gone = away): Promise<void> {
  if (!await confirm({ title: 'Archive chat?', body: archiveNote(chat.openTasks), confirmLabel: 'Archive' })) return;
  try { await rpc.call('chats.archive', { id: chat.id }); gone(chat.id); } catch (error) { toastError(error, 'Could not archive'); }
}

export async function unarchive(chat: ConversationSummary): Promise<void> {
  try { await rpc.call('chats.unarchive', { id: chat.id }); } catch (error) { toastError(error, 'Could not unarchive'); }
}

export async function remove(chat: ConversationSummary, gone = away): Promise<void> {
  if (!await confirm({ title: 'Delete chat?', body: 'Its messages and tasks are deleted for good.', confirmLabel: 'Delete', danger: true })) return;
  try { await rpc.call('chats.delete', { id: chat.id }); gone(chat.id); } catch (error) { toastError(error, 'Could not delete'); }
}

/** B-078: the chats `chat` can go under – every top chat of its list section, no task's room, not itself, without a parent. */
export function parentChoices(chat: ConversationSummary, all: readonly ConversationSummary[]): ConversationSummary[] {
  const section = listSection(chat);
  if (!section || isTaskRoom(chat) || all.some((other) => other.settings.parentId === chat.id && !isTaskRoom(other))) return [];
  return orderChats(all.filter((other) => other.id !== chat.id && !other.settings.parentId && !isTaskRoom(other) && listSection(other) === section), chatTitle);
}

export async function setParent(chat: ConversationSummary, parentId: string | null): Promise<void> {
  try {
    await rpc.call('chats.update', { id: chat.id, settings: { parentId } as unknown as Partial<ConversationSummary['settings']> }); // null: back on top
  } catch (error) { toastError(error, 'Could not move the chat'); }
}

/** A person leaving from her own app: the chat leaves her lists at once. */
const leaveEnv: LeaveEnv = {
  confirm,
  leave: (params) => rpc.call('chats.members', params),
  left: (id) => { removeById(conversations, id); messages.delete(id); away(id); chatRemoved(id); }, // and this device leaves its call
  failed: (error) => toastError(error, 'Could not leave the chat'),
};

/** Who may come into its meetings through a guest link. */
export const setGuests = (chat: ConversationSummary, guests: GuestAccess): Promise<void> => update(chat, { settings: { guests } }, 'Guests not changed');
/** Everyone in the company is in the meeting, people who join later too; off: who is in stays in. */
export const setEveryone = (chat: ConversationSummary, everyone: boolean): Promise<void> => update(chat, { settings: { everyone } });
/** The meeting's own link on Google Meet, Teams, Zoom …; '' takes it out. */
export const setOutsideLink = (chat: ConversationSummary, outsideLink: string): Promise<void> => update(chat, { settings: { outsideLink } }, 'Link not saved');
/** b2 G6: the agents who may join the meeting's outside link; null: every agent of the meeting (JSON null clears). */
export const setOutsideAgents = (chat: ConversationSummary, agents: string[] | null): Promise<void> => update(chat, { settings: { outsideAgents: agents } as unknown as Patch['settings'] }, 'Not saved');
export const KEEP_LABEL: Record<KeepTime, string> = { week: 'A week', month: 'A month', year: 'A year', always: 'Always' };
/** How long the chat's messages stay. Where that takes some away, it asks first; they go at the first daily run a full day later (runtime/chat/old-lines.ts). */
export async function setKeep(chat: ConversationSummary, keep: KeepTime): Promise<void> {
  try {
    const { count } = await rpc.call('chats.oldLines', { id: chat.id, keep });
    if (count && !await confirm({
      title: 'Remove old messages?',
      body: `In a day or two this removes ${count === 1 ? '1 message' : `${count.toLocaleString('en')} messages`} older than ${KEEP_LABEL[keep].toLowerCase()} for good. After that, old ones go every day.`,
      note: 'The last 10 always stay. For a day you can still change it back in the chat\'s details.',
      confirmLabel: 'Remove', danger: true,
    })) return;
  } catch (error) { toastError(error, 'Could not save'); return; }
  await update(chat, { settings: { keep } });
}
/** Mutes or unmutes the chat's notifications. */
export const setMuted = (chat: ConversationSummary, muted: boolean): Promise<void> => update(chat, { settings: { notifications: muted ? 'off' : 'default' } });
export const setPinned = (chat: ConversationSummary, pinned: boolean): Promise<void> => update(chat, { pinned });
export const leave = (chat: ConversationSummary): Promise<boolean> => leaveChat(chat.id, leaveEnv);
