// Read on one device, read everywhere (D3, owner 06.11.2026: the numbers on new messages "sollen synchron sein"): when
// the owner's read cursor of a chat reaches its end – read here, on a phone, or on another of my PCs (the cursor travels
// with the chat, devices/sync/tables.ts) – and this PC pushed a notification for that chat, every phone it holds
// (its own subscriptions and those of my other PCs, pwa/held.ts) gets one silent push `{clear: 'chat:<id>'}`;
// the service worker closes that chat's notices (ui/pwa/sw.ts). The PC that pushed a notice is the one that clears it.
// A phone whose service worker is still 0.3.x's knows no `clear` and shows every push: so the clear also carries the
// pushed notice itself (its tag, id, title, body, silent) – that worker finds the open notice with the same id and
// shows nothing, or at worst puts the same notice back quietly once, instead of stacking blank "Autark" notices.
// Apple's push service (the iPhone web app) gets no clear at all: iOS revokes a subscription that receives a push
// without a notice (isApplePush).
// The Android app has no web push: it hears the same clear as a 'notify' with `clear` over its link and closes that
// chat's or to-do's notice (AppNotices.java). A to-do's notice stays until the to-do is done or dropped, then it goes too.
// Owns: remembering which chats and to-dos went to the phones, and clearing a chat, a to-do or a call's own tag. Never: pushes a person's devices,
// a to-do's notice while it is open, a clear to Apple's push service, or logs an endpoint.

import { HUMAN_ID } from '../../shared/ids.ts';
import type { RuntimeServices } from '../contracts.ts';
import { heldSubs, localSubs, ownerHeld, ownKey, pushTo } from './held.ts';
import type { PushFetch } from './push.ts';
import { pushTarget } from './push.ts';

/** The last notice pushed for a chat, as far as an older service worker needs it to replace it in place. */
export interface PushedNote { id?: string; title: string; body: string }

/** At most this many chats are remembered with an open notice (the oldest is forgotten first). */
const OPEN_MAX = 200;

/** Remembers a key as newest; the oldest goes past OPEN_MAX. */
function remember<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > OPEN_MAX) map.delete(map.keys().next().value as string);
}

/**
 * The chats and to-dos whose notice went to the phones and that are not handled yet: a cursor at a chat's end, or a
 * to-do done or dropped, clears it – the web push here (only what this PC pushed), and the Android app over its link
 * (a 'notify' with `clear`: kind 'info' and toast false, so an older app and the windows show nothing). Returns the off switch.
 */
export function startReadClear(s: Pick<RuntimeServices, 'db' | 'bus' | 'host' | 'clock' | 'log' | 'notifications'>, options: { fetch?: PushFetch } = {}): () => void {
  const open = new Map<string, PushedNote | undefined>(); // chat id → the web push this PC sent, if any
  const todos = new Map<string, boolean>(); // to-do id → this PC web-pushed it
  const offChannel = s.notifications.addChannel?.((pushed) => {
    if (pushed.taskId) remember(todos, pushed.taskId, true);
    else if (pushed.conversationId) remember(open, pushed.conversationId, { id: pushed.id, title: pushed.title, body: pushed.body });
  });
  const offNotify = s.bus.on('notify', (note) => { // what the phones' app was told (it has no web push)
    if (note.to === 'pc' || note.kind === 'info' || note.kind === 'call' || note.toast === false || note.clear) return;
    if (note.taskId) { if (!todos.has(note.taskId)) remember(todos, note.taskId, false); }
    else if (note.conversationId && !open.has(note.conversationId)) remember(open, note.conversationId, undefined);
  });
  const failed = (error: unknown) => s.log.debug('notice not cleared', { error: String((error as Error)?.message ?? error) });
  const offRead = s.bus.on('conversation.upserted', (summary) => {
    const id = summary?.id;
    if (!id || !open.has(id)) return;
    const row = s.db.get<{ read_seq: number; last_seq: number }>(
      'SELECT m.read_seq, c.last_seq FROM members m JOIN conversations c ON c.id = m.conversation_id WHERE m.conversation_id = ? AND m.member_id = ?', [id, HUMAN_ID]);
    if (!row || Number(row.read_seq) < Number(row.last_seq)) return;
    const note = open.get(id);
    open.delete(id);
    s.bus.emit('notify', { kind: 'info', title: '', body: '', toast: false, to: 'phone', clear: true, conversationId: id });
    if (note) void clearChat(s, id, options.fetch, note).catch(failed);
  });
  const offTask = s.bus.on('task.upserted', (task) => {
    if (!task?.id || !todos.has(task.id) || (task.status !== 'done' && task.status !== 'dropped')) return;
    const pushed = todos.get(task.id);
    todos.delete(task.id);
    s.bus.emit('notify', { kind: 'info', title: '', body: '', toast: false, to: 'phone', clear: true, taskId: task.id });
    if (pushed) void clearNotice(s, pushTarget({ kind: 'todo', taskId: task.id }).tag, options.fetch).catch(failed);
  });
  return () => { offChannel?.(); offNotify(); offRead(); offTask(); };
}

/**
 * Apple's push service (an iPhone web app): iOS revokes a subscription that receives pushes without showing a notice,
 * so it gets no clear – the iPhone app closes read chats' notices itself when it comes to the front (ui/pwa/install.ts).
 */
export function isApplePush(endpoint: string): boolean {
  try {
    const host = new URL(endpoint).hostname.toLowerCase();
    return host === 'push.apple.com' || host.endsWith('.push.apple.com');
  } catch {
    return false;
  }
}

/** One silent push that closes the notices of chat `id` on every phone of the owner this PC holds (not iPhones). */
export async function clearChat(s: Pick<RuntimeServices, 'db' | 'host' | 'clock' | 'log'> & Partial<Pick<RuntimeServices, 'numbers'>>, id: string, fetch?: PushFetch, note?: PushedNote): Promise<number> {
  const { url, tag } = pushTarget({ kind: 'reply', conversationId: id });
  return clearNotice(s, tag, fetch, note ? { ...note, url } : undefined);
}

/** A call ends independently of its chat's unread messages: close exactly its own notification tag. */
export async function clearNotice(s: Pick<RuntimeServices, 'db' | 'host' | 'clock' | 'log'> & Partial<Pick<RuntimeServices, 'numbers'>>, tag: string, fetch?: PushFetch, note?: PushedNote & { url: string }): Promise<number> {
  const own = await ownKey(s);
  const now = s.clock.now();
  const targets = [...(own ? localSubs(s.db, own.pub, now) : []).filter((sub) => !sub.person), ...ownerHeld(s, heldSubs(s.db))]
    .filter((sub) => !isApplePush(sub.endpoint));
  const older = note ? { tag, url: note.url, title: note.title, body: note.body, silent: true, ...(note.id ? { id: note.id } : {}) } : {};
  return pushTo(s, targets, { clear: tag, ...older }, { fetch });
}
