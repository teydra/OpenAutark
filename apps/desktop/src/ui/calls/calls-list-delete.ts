// 1.1.33 (a user, 22.12.2026: "ich möchte alte gespräche löschen können"): the ways out of the Calls page's list. Edit above
// the list puts a delete button at every entry and Clear list beside Done; a right click or a long press on an entry is the
// short way. Each asks first, because nothing brings an entry back and because the question is where the person learns that
// only the list changes: the chat, and what was said in the call, stay.
// Owns: which entries can go, the questions, the entry's menu. Never: the list itself (calls-list-store.ts), what the
// runtime keeps (runtime/calls/cleared.ts).

import { confirm } from '../lib/dialog.tsx';
import type { MenuSection } from '../lib/popover.tsx';
import { can } from '../lib/session.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { deleteWords, isLive, type CallEntry } from './calls-list-model.ts';
import { clearCalls, recentCalls } from './calls-list-store.ts';

/** A call that rings or runs stays in the list, and an older PC cannot take any out. */
export function canDelete(entry: CallEntry): boolean {
  return !isLive(entry.state) && can('calls.clear');
}

export async function deleteEntry(entry: CallEntry, title: string): Promise<void> {
  if (!await confirm({ ...deleteWords(entry, title), confirmLabel: 'Delete', danger: true })) return;
  try { await clearCalls(entry.conversationId); } catch (error) { toastError(error, 'Not deleted'); return; }
  // an older call of the chat that never ended keeps the later ones in the list (runtime/calls/cleared.ts)
  if (recentCalls.peek()?.some((call) => call.callId === entry.last.callId)) pushToast({ title: 'Not deleted', body: 'An earlier call in this chat is still open.' });
}

export async function clearList(): Promise<void> {
  const yes = await confirm({
    title: 'Clear the list of calls?',
    body: 'Every call leaves this list on all your devices. The chats and what was said in the calls stay.',
    confirmLabel: 'Clear list', danger: true,
  });
  if (yes) await clearCalls().catch((error: unknown) => toastError(error, 'List not cleared'));
}

/** The entry's right-click and long-press menu (none for a call that rings or runs). */
export function entryMenu(entry: CallEntry, title: string): MenuSection[] {
  if (!canDelete(entry)) return [];
  return [{ items: [{ label: 'Delete from this list', description: 'The chat stays', icon: 'trash', danger: true, onSelect: () => { void deleteEntry(entry, title); } }] }];
}
