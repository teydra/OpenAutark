// Owns: recent-chat bookkeeping, the native vault protocol and an in-memory view of restored lines.
// Never: puts received text in WebView storage or combines restored lines with live messages.
import { effect, signal } from '@preact/signals';
import type { OfflineLine } from '../../shared/model/offline-line.ts';
import { activeConversationId } from '../lib/store.ts';
import { can, secure, session } from '../lib/session.ts';
import { rpc } from '../lib/rpc.ts';
import { pageStoreReady } from './idb.ts';
import { accountOf, checkedPhoneSession } from './local-wipe.ts';
import { onNative, sendNative } from './native-port.ts';
import { isAndroidApp } from './native.ts';

const AGE = 24 * 60 * 60 * 1000;
const RECENT = 'wf.offline-recent'; // chat IDs only, scoped to this origin and account
type Copy = { id: string; loadedAt: number; lines: OfflineLine[] };

export function recentChats(previous: readonly string[], chat: string): string[] {
  return [chat, ...previous.filter((id) => id !== chat)].slice(0, 10);
}

export const offlineOptIn = signal<{ on: boolean; secure: boolean } | null>(null);
export const offlineTopics = signal<readonly string[]>([]);
export const restoredChats = signal<ReadonlyMap<string, Copy>>(new Map());
export const offlineAllowed = () => session.value?.offlineMessages === 'yes' && secure.value && can('messages.offlineList') && accountOf(session.value) !== null;
/** This PC was asked and names no account (an older one): the chat works, the offline copy stays off. */
export const offlineNeedsNewerPC = () => checkedPhoneSession.value && accountOf(session.value) === null;

let checkedAccount: string | null = null;
let generation = 0;
let readId = 0;
let lastRead = 0;
let requested = false;
let recent: string[] = [];
const versions = new Map<string, number>();
const denied = new Set<string>();

function readRecent(account: string): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(RECENT) ?? 'null') as { account: string; ids: unknown[] } | null;
    return value?.account === account && Array.isArray(value.ids) ?
      [...new Set(value.ids.filter((id): id is string => typeof id === 'string'))].slice(0, 10) : [];
  } catch { return []; }
}

function saveRecent(account: string): void {
  try {
    if (recent.length) localStorage.setItem(RECENT, JSON.stringify({ account, ids: recent }));
    else localStorage.removeItem(RECENT);
  } catch { /* metadata is optional */ }
}

function clearRead(): void {
  readId++;
  requested = false;
  restoredChats.value = new Map();
}

function disable(): void {
  generation++;
  checkedAccount = null;
  const state = offlineOptIn.peek();
  if (state?.on) offlineOptIn.value = { ...state, on: false };
  versions.clear();
  denied.clear();
  recent = [];
  offlineTopics.value = [];
  clearRead();
  try { localStorage.removeItem(RECENT); } catch { /* metadata is optional */ }
  sendNative({ t: 'offline', on: false });
}

export function setOfflineOptIn(on: boolean): void {
  if (on && (!checkedPhoneSession.peek() || !offlineAllowed() || rpc.status.peek() !== 'open' || !checkedAccount || !offlineOptIn.peek()?.secure)) return;
  if (!on) { disable(); if (rpc.status.peek() === 'open') confirmOfflineSession(); }
  else sendNative({ t: 'offline', on: true });
}

function keepOnly(): void {
  if (checkedPhoneSession.peek() && checkedAccount && offlineOptIn.peek()?.on)
    sendNative({ t: 'offline.put', account: checkedAccount, keep: recent, chats: [] });
}

export function forgetOfflineChat(chat: string): void {
  if (!offlineOptIn.peek() && !recent.includes(chat)) return;
  denied.add(chat);
  versions.delete(chat);
  clearRead();
  recent = recent.filter((id) => id !== chat);
  offlineTopics.value = recent;
  const account = accountOf(session.peek());
  if (account) saveRecent(account);
  sendNative({ t: 'offline.drop', chat });
}

async function refreshChat(chat: string): Promise<void> {
  const account = checkedAccount;
  if (!checkedPhoneSession.peek() || !account || !offlineOptIn.peek()?.on || !offlineAllowed() || rpc.status.peek() !== 'open' || !recent.includes(chat) || denied.has(chat)) return;
  const epoch = generation;
  const version = (versions.get(chat) ?? 0) + 1;
  versions.set(chat, version);
  const current = () => epoch === generation && versions.get(chat) === version && !denied.has(chat) && recent.includes(chat);
  try {
    const page = await rpc.call('messages.offlineList', { conversationId: chat });
    if (!checkedPhoneSession.peek() || !current() || !offlineAllowed() || !offlineOptIn.peek()?.on || rpc.status.peek() !== 'open') return;
    sendNative({ t: 'offline.put', account, keep: recent, chats: [{
      id: chat, openedAt: recent.length - recent.indexOf(chat), loadedAt: Date.now(), lines: page,
    }] });
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (current() && (code === 'forbidden' || code === 'not_found')) forgetOfflineChat(chat);
  }
}

/** Immediately invalidate on edit/delete, then ask for a new page. A replay can never extend a chat's age. */
export function changedOfflineChat(chat: string, invalidated: boolean): void {
  if (invalidated && (offlineOptIn.peek()?.on || recent.includes(chat))) sendNative({ t: 'offline.drop', chat });
  if (!recent.includes(chat)) return;
  void refreshChat(chat);
}

function remember(chat: string | null): void {
  if (!chat || !checkedAccount || !offlineOptIn.peek()?.on || !offlineAllowed() || denied.has(chat)) return;
  recent = recentChats(recent, chat);
  offlineTopics.value = recent;
  saveRecent(checkedAccount);
  if (rpc.status.peek() === 'open') { keepOnly(); void refreshChat(chat); }
}


/** Called only after session.info and account-switch cleanup, not when a socket merely opens. */
export function confirmOfflineSession(): void {
  if (!isAndroidApp()) return;
  if (!offlineAllowed()) { disable(); return; }
  const account = accountOf(session.peek());
  if (!account) return;
  checkedAccount = account;
  denied.clear();
  recent = readRecent(account);
  sendNative({ t: 'offline' });
}

function mayRead(): boolean {
  return pageStoreReady() && offlineAllowed() && !!offlineOptIn.peek()?.on && !!offlineOptIn.peek()?.secure &&
    rpc.status.peek() !== 'open' && rpc.refused.peek() === null && document.visibilityState === 'visible';
}

function restore(): void {
  const account = accountOf(session.peek());
  if (!account || !mayRead() || requested) return;
  lastRead = Date.now();
  requested = sendNative({ t: 'offline.get', account, request: ++readId });
}

export function startOfflineMessages(): void {
  if (!isAndroidApp()) return;
  onNative('port', () => {
    offlineOptIn.value = null;
    clearRead();
    if (rpc.refused.peek() === 4403) disable();
    else sendNative({ t: 'offline' });
  });
  onNative('offline', (status) => {
    offlineOptIn.value = { on: status.on === true, secure: status.secure === true };
    if (!status.on || !status.secure) { offlineTopics.value = []; clearRead(); return; }
    if (checkedAccount && rpc.status.peek() === 'open') {
      remember(activeConversationId.peek());
      offlineTopics.value = recent;
      for (const chat of recent) void refreshChat(chat);
    }
    restore();
  });
  onNative('offline.copy', (message) => {
    if (message.request !== readId || !requested || !mayRead()) return;
    const copies = Array.isArray(message.chats) ? message.chats as Copy[] : [];
    const now = Date.now();
    restoredChats.value = new Map(copies.filter((chat) => !denied.has(chat.id) && chat.loadedAt <= now &&
      now - chat.loadedAt < AGE).map((chat) => [chat.id, chat]));
  });
  effect(() => { const chat = activeConversationId.value; remember(chat); });
  effect(() => {
    void [rpc.status.value, rpc.refused.value, session.value, checkedPhoneSession.value];
    clearRead();
    if (rpc.refused.peek() === 4403) { disable(); return; }
    if (!checkedPhoneSession.peek()) {
      checkedAccount = null;
      generation++;
      versions.clear();
      if (rpc.status.peek() !== 'open') restore();
    }
  });
  rpc.on('phone.offlineInvalidated', ({ removed }) => {
    generation++;
    checkedAccount = null;
    versions.clear();
    offlineTopics.value = [];
    const current = session.peek();
    if (current) session.value = { ...current, offlineMessages: 'no' };
    clearRead();
    if (removed) disable();
    else sendNative({ t: 'offline.drop' });
  });
  rpc.on('phone.offlineRule', ({ allowed }) => {
    const current = session.peek();
    if (!current || current.offlineMessages === (allowed ? 'yes' : 'no')) return;
    session.value = { ...current, offlineMessages: allowed ? 'yes' : 'no' };
    if (!allowed) disable();
    else if (checkedPhoneSession.peek()) confirmOfflineSession();
  });
  document.addEventListener('visibilitychange', () => {
    clearRead();
    if (document.visibilityState === 'visible') sendNative({ t: 'offline' });
  });
  setInterval(() => {
    if (!requested) return;
    const now = Date.now();
    if (now < lastRead) {
      // The vault sees the same backward jump after every successful read; fail closed here too.
      clearRead();
      sendNative({ t: 'offline.drop' });
      return;
    }
    lastRead = now;
    const held = restoredChats.peek();
    if ([...held.values()].some((chat) => now - chat.loadedAt >= AGE))
      restoredChats.value = new Map([...held].filter(([, chat]) => now - chat.loadedAt < AGE));
  }, 1000);
}
