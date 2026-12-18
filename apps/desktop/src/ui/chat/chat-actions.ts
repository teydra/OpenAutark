// What can be done with a whole chat – the right-click menu of a chat row and of the chat header's title
// (lib/context-menu.tsx): Open, Pin/Unpin, Mark read, Mute/Unmute, Rename, Change image, Export, Leave
// (a person's device), Archive/Unarchive, Delete. Entries this connection may not call are left out. B-078: Put under…
// (a second menu at the same spot lists the chats of its list section it can go under) and Top level for a sub-chat.
// 04.12.2026 (a task opens as the normal chat): a task's room offers the task's own menu (tasks/TodoWidget.tsx
// menuOfTask) and of the chat's only Mark read, Mute/Unmute and Export – it lives and goes with its task.
// Owns: these entries and their handlers. Never: renders a menu itself.

import type { ConversationSummary, GuestAccess } from '../../shared/model/chat.ts';
import { askText, confirm, type MenuItem, type MenuSection } from '../lib/ui.tsx';
import { pickFiles } from '../lib/field/pick-files.ts';
import { uploadFile } from '../lib/files.ts';
import { navigate } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { isPersonSession } from '../lib/people.ts';
import { activeConversationId, conversations, markRead, messages, removeById } from '../lib/store.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { openPath } from '../blocks/host.ts';
import { chatTitle } from '../lib/chat-face.tsx';
import { archiveNote, listSection } from './archive.ts';
import { openContextMenu } from '../lib/context-menu.tsx';
import { orderChats } from './list-order.ts';
import { leaveChat, leaveShown, type LeaveEnv } from './leave.ts';
import { isTaskRoom } from './threads.ts';
import { taskViews } from '../lib/task-map.ts';
import { openTask } from '../tasks/jump.ts';
import { menuOfTask } from '../tasks/task-menu.ts';

type Patch = { title?: string; pinned?: boolean; settings?: Partial<ConversationSummary['settings']> };

async function update(chat: ConversationSummary, patch: Patch, failTitle = 'Could not save'): Promise<void> {
  try { await rpc.call('chats.update', { id: chat.id, ...patch }); } catch (error) { toastError(error, failTitle); }
}

/** Leaves the open chat for the Tasks page when it is the one that went away. */
function away(id: string): void {
  if (activeConversationId.peek() === id) navigate({ view: 'tasks' });
}

export async function rename(chat: ConversationSummary, words = { title: 'Rename chat', label: 'Chat name', value: chatTitle(chat) }): Promise<void> {
  const title = await askText(words);
  if (title && title !== chat.title) await update(chat, { title }, 'Could not rename');
}

export async function changeImage(chat: ConversationSummary): Promise<void> {
  const [file] = await pickFiles({ accept: 'image/*' });
  if (!file) return;
  try {
    const ref = await uploadFile(file);
    await update(chat, { settings: { image: ref.fileId } }, 'Could not change the image');
  } catch (error) { toastError(error, 'Could not change the image'); }
}

/** Writes this chat's folder (chats.export) and opens it where this connection may; its path in a notice either way. */
async function exportChat(chat: ConversationSummary): Promise<void> {
  try {
    const result = await rpc.call('chats.export', { conversationIds: [chat.id] });
    pushToast({ title: 'Chat exported', body: result.dir }, 10_000);
    if (can('files.openPath')) await openPath(result.dir).catch(() => undefined);
  } catch (error) { toastError(error, 'Could not export'); }
}

/** `gone`: where the person goes once it happened (default: the Tasks page when the chat was open). */
export async function archive(chat: ConversationSummary, gone = away): Promise<void> {
  if (!await confirm({ title: 'Archive chat?', body: archiveNote(chat.openTasks), confirmLabel: 'Archive' })) return;
  try { await rpc.call('chats.archive', { id: chat.id }); gone(chat.id); } catch (error) { toastError(error, 'Could not archive'); }
}

export async function remove(chat: ConversationSummary, gone = away): Promise<void> {
  if (!await confirm({ title: 'Delete chat?', body: 'Its messages and tasks are deleted for good.', confirmLabel: 'Delete', danger: true })) return;
  try { await rpc.call('chats.delete', { id: chat.id }); gone(chat.id); } catch (error) { toastError(error, 'Could not delete'); }
}

/** Where the last right-click or press was – the spot "Put under…" opens its list of chats at. */
let spot = { x: 0, y: 0 };
if (typeof document !== 'undefined') {
  const keep = (event: MouseEvent) => { spot = { x: event.clientX, y: event.clientY }; };
  document.addEventListener('contextmenu', keep, true);
  document.addEventListener('pointerdown', keep, true);
}

/** B-078: the chats `chat` can go under – every top chat of its list section, no task's room, not itself, without a parent. */
function parentChoices(chat: ConversationSummary, all: readonly ConversationSummary[]): ConversationSummary[] {
  const section = listSection(chat);
  if (!section || isTaskRoom(chat) || all.some((other) => other.settings.parentId === chat.id && !isTaskRoom(other))) return [];
  return orderChats(all.filter((other) => other.id !== chat.id && !other.settings.parentId && !isTaskRoom(other) && listSection(other) === section), chatTitle);
}

/** How many of the most active parents come first in "Put under"; every other one follows A–Z (the menu scrolls). */
const RECENT_PARENTS = 8;

async function setParent(chat: ConversationSummary, parentId: string | null): Promise<void> {
  try {
    await rpc.call('chats.update', { id: chat.id, settings: { parentId } as unknown as Partial<ConversationSummary['settings']> }); // null: back on top
  } catch (error) { toastError(error, 'Could not move the chat'); }
}

/** Put under…: a second menu at the same spot with the chats it can go under. */
function putUnder(chat: ConversationSummary): void {
  const choices = parentChoices(chat, conversations.peek());
  const { x, y } = spot;
  const item = (parent: ConversationSummary) => ({ label: chatTitle(parent), onSelect: () => void setParent(chat, parent.id) });
  const rest = choices.slice(RECENT_PARENTS).sort((a, b) => chatTitle(a).localeCompare(chatTitle(b)));
  setTimeout(() => openContextMenu(x, y, [
    { title: 'Put under', items: choices.slice(0, RECENT_PARENTS).map(item) },
    { title: 'All chats', items: rest.map(item) }, // an empty section is left out (context-menu.tsx)
  ]), 0);
}

/** A person leaving from her own app: the chat leaves her lists at once. */
const leaveEnv: LeaveEnv = {
  confirm,
  leave: (params) => rpc.call('chats.members', params),
  left: (id) => { removeById(conversations, id); messages.delete(id); away(id); },
  failed: (error) => toastError(error, 'Could not leave the chat'),
};

/** Who may come into its meetings through a guest link. */
export const setGuests = (chat: ConversationSummary, guests: GuestAccess): Promise<void> => update(chat, { settings: { guests } }, 'Guests not changed');
/** Mutes or unmutes the chat's notifications. */
export const setMuted = (chat: ConversationSummary, muted: boolean): Promise<void> => update(chat, { settings: { notifications: muted ? 'off' : 'default' } });

/** Mark read and Mute/Unmute – in every chat's menu, a task's room included. */
function readAndMute(chat: ConversationSummary): MenuItem[] {
  const muted = chat.settings.notifications === 'off';
  return [
    ...(chat.unread > 0 ? [{ label: 'Mark read', onSelect: () => void markRead(chat.id, chat.lastSeq).catch((error: unknown) => toastError(error)) }] : []),
    ...(can('chats.update') ? [{ label: muted ? 'Unmute' : 'Mute', onSelect: () => void setMuted(chat, !muted) }] : []),
  ];
}

function exportItem(chat: ConversationSummary): MenuItem[] {
  return can('chats.export') ? [{ label: 'Export', onSelect: () => void exportChat(chat) }] : [];
}

/** A task's room: the task's menu, then Mark read, Mute/Unmute and Export (no pin, image, parent, archive, leave or delete). */
function roomMenu(chat: ConversationSummary, open: boolean): MenuSection[] {
  const task = taskViews.peek().get(chat.id);
  return [
    ...(open ? [{ items: [{ label: 'Open', onSelect: () => openTask(chat.id) }] }] : []),
    ...(task ? menuOfTask(task) : []),
    { items: [...readAndMute(chat), ...exportItem(chat)] },
  ];
}

/** The chat's menu; `open` adds "Open" first (the chat row). */
export function chatMenu(chat: ConversationSummary, options: { open?: boolean } = {}): MenuSection[] {
  if (isTaskRoom(chat)) return roomMenu(chat, options.open === true);
  const editable = can('chats.update');
  const archived = chat.archivedAt !== undefined;
  const first: MenuItem[] = [
    ...(options.open ? [{ label: 'Open', onSelect: () => navigate({ view: 'chat', id: chat.id }) }] : []),
    ...(editable ? [{ label: chat.pinned ? 'Unpin' : 'Pin', onSelect: () => void update(chat, { pinned: !chat.pinned }) }] : []),
    ...readAndMute(chat),
  ];
  const edit: MenuItem[] = editable ? [
    ...(chat.settings.direct ? [] : [{ label: 'Rename…', onSelect: () => void rename(chat) }]), // the default 1:1 is named after the other member
    ...(chat.settings.direct ? [] : [{ label: 'Change image…', onSelect: () => void changeImage(chat) }]),
    ...(chat.settings.parentId ? [{ label: 'Top level', onSelect: () => void setParent(chat, null) }]
      : parentChoices(chat, conversations.peek()).length ? [{ label: 'Put under…', onSelect: () => putUnder(chat) }] : []),
  ] : [];
  const last: MenuItem[] = [
    ...exportItem(chat),
    ...(leaveShown(chat, isPersonSession(), can('chats.members')) ? [{ label: 'Leave', danger: true, onSelect: () => void leaveChat(chat.id, leaveEnv) }] : []),
    ...(can(archived ? 'chats.unarchive' : 'chats.archive')
      ? [{ label: archived ? 'Unarchive' : 'Archive', onSelect: () => void (archived ? rpc.call('chats.unarchive', { id: chat.id }).catch((error: unknown) => toastError(error, 'Could not unarchive')) : archive(chat)) }]
      : []),
    ...(can('chats.delete') ? [{ label: 'Delete', danger: true, onSelect: () => void remove(chat) }] : []),
  ];
  return [{ items: first }, { items: edit }, { items: last }];
}
