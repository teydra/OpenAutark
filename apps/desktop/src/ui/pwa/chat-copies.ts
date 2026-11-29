// This device's copy of each chat's newest lines (Einfach-Runde 29.11.2026; owner: "eine Datei von dem Chat auf jedem
// Endgerät … der User klickt drauf und innerhalb von Millisekunden ist der ganze Chat da"). On a phone or in a browser
// each chat's newest KEEP lines stay in IndexedDB (pwa/idb.ts, one key per chat, 'chat-lines:<id>') and go back into the
// store at the next start (lib/store.ts restoreList), so a chat opens with its lines at once while the PC's page comes;
// the store then replaces them with the PC's lines and keeps them current from its events. Written a moment after a
// chat's lines changed (gathered for WRITE_AFTER_MS) and when the page hides. A phone the PC removed (4403) drops them all.
// Owns: the copy's shape, its check on reading, and keeping it in step with the store. Never: runs in the desktop window
// (its runtime is local), keeps more than KEEP lines of a chat, or holds a line no PC gave (unsent lines are the outbox's).

import { effect } from '@preact/signals';
import type { Message } from '../../shared/model/chat.ts';
import { rpc } from '../lib/rpc.ts';
import { messages, onListChange, restoreList } from '../lib/store.ts';
import { idbDelete, idbEntries, idbSet, idbSweep } from './idb.ts';

export const CHAT_COPY_PREFIX = 'chat-lines:';
export const CHAT_COPY_VERSION = 1;
/** The newest lines kept per chat (the PC's page is as long). */
export const KEEP = 60;
/** At start the chats written to last come back; the others load when opened. */
export const RESTORE_MAX = 40;
const WRITE_AFTER_MS = 1_000;

export interface ChatCopy {
  v: typeof CHAT_COPY_VERSION;
  /** When it was written. */
  at: number;
  list: Message[];
}

const isLine = (value: unknown): value is Message => {
  const line = value as Partial<Message> | null;
  return !!line && typeof line.id === 'string' && typeof line.conversationId === 'string' && typeof line.seq === 'number' && typeof line.createdAt === 'number';
};

/** A stored value as a copy (its unusable lines left out), or null when it is none of this version. */
export function readChatCopy(value: unknown): ChatCopy | null {
  const copy = value as Partial<ChatCopy> | null;
  if (!copy || copy.v !== CHAT_COPY_VERSION || typeof copy.at !== 'number' || !Array.isArray(copy.list)) return null;
  return { v: CHAT_COPY_VERSION, at: copy.at, list: copy.list.filter(isLine) };
}

/** At start (main.tsx, before the PC answers): the chats' copies into the store. Returns how many came back. */
export async function restoreChatCopies(read: () => Promise<Array<[string, unknown]>> = () => idbEntries(CHAT_COPY_PREFIX)): Promise<number> {
  const entries = await read().catch(() => [] as Array<[string, unknown]>);
  const copies: Array<[string, ChatCopy]> = [];
  for (const [key, value] of entries) {
    const copy = readChatCopy(value);
    if (copy?.list.length && key.startsWith(CHAT_COPY_PREFIX)) copies.push([key.slice(CHAT_COPY_PREFIX.length), copy]);
  }
  copies.sort((a, b) => b[1].at - a[1].at);
  const kept = copies.slice(0, RESTORE_MAX);
  for (const [id, copy] of kept) restoreList(id, copy.list);
  return kept.length;
}

export interface KeepOptions {
  write?: (conversationId: string, copy: ChatCopy) => Promise<void>;
  remove?: (conversationId: string) => Promise<void>;
  forgetAll?: () => Promise<void>;
  now?: () => number;
}

/** Keeps the copies in step with the store's lists; returns the stop. */
export function keepChatCopies(options: KeepOptions = {}): () => void {
  const write = options.write ?? ((id, copy) => idbSet(CHAT_COPY_PREFIX + id, copy));
  const remove = options.remove ?? ((id) => idbDelete(CHAT_COPY_PREFIX + id));
  const forgetAll = options.forgetAll ?? (() => idbSweep(CHAT_COPY_PREFIX, () => true));
  const now = options.now ?? Date.now;
  const dirty = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const removed = () => rpc.refused.peek() === 4403;
  /** Writes each changed chat once, as its list stands now (an emptied or forgotten chat loses its copy). */
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (removed()) { dirty.clear(); return; }
    for (const id of [...dirty]) {
      dirty.delete(id);
      const list = messages.get(id)?.peek();
      const done = list?.length ? write(id, { v: CHAT_COPY_VERSION, at: now(), list: list.slice(-KEEP) }) : remove(id);
      void done.catch(() => undefined);
    }
  };
  const stopHook = onListChange((id) => {
    dirty.add(id);
    timer ??= setTimeout(flush, WRITE_AFTER_MS);
  });
  const stopRemoved = effect(() => {
    if (rpc.refused.value !== 4403) return;
    dirty.clear();
    void forgetAll().catch(() => undefined);
  });
  const hidden = () => { if (document.visibilityState === 'hidden') flush(); };
  const page = typeof document !== 'undefined' && typeof window !== 'undefined';
  if (page) { document.addEventListener('visibilitychange', hidden); window.addEventListener('pagehide', flush); }
  return () => {
    clearTimeout(timer);
    stopHook();
    stopRemoved();
    if (page) { document.removeEventListener('visibilitychange', hidden); window.removeEventListener('pagehide', flush); }
  };
}
