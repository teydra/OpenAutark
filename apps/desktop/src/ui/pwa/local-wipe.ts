// FCMX0UP4 C : what this page keeps on the device goes whole when the phone leaves the company or the
// account it was kept for – a phone the PC removed (4403, on Android, iPhone and in a browser alike;
// offline-cache.ts watchOfflineCopy) and another account on the same origin (a new pairing with the same PC keeps port
// and storage; checkAccount after session.info, lib/store.ts loadAll). Whole means: this origin's IndexedDB store (the
// offline copy, the outbox 'chat-out:*', unsent takes, the For-you snapshot), its localStorage (a removed phone keeps its
// token and revoked mark, so its own screen stays true after a reload; another account keeps its new pairing) and the
// Android app's encrypted copy of recent messages ({t:'offline.drop'}). The account switch also empties what memory
// still holds of the old account: drafts, loaded lines and lines waiting to be sent – with a notice when there were any.
// Unsent text goes only here: the Forget dialog says it before (MainActivity.confirmForget), the removed screen after.
// Owns: the wipe and the account mark ('wf.account': 'owner', 'person:<id>' or, where the PC names no account,
// 'unnamed:<fingerprint of the token>', never a token). Never: decides when the
// phone was removed or forgotten, or wipes another company's origin.

import { batch, signal } from '@preact/signals';
import type { SessionInfo } from '../../shared/api/methods.ts';
import { invalidateHeldRestore, pendingSends, removePending } from '../chat/pending-sends.ts';
import { takeStore } from '../lib/take-store.ts';
import { pushToast } from '../lib/toasts.ts';
import { accounts, activity, agents, archivedAgents, cachedAt, conversations, loaded, settings, systemInfo, tasks, todos, usage, draftFiles, drafts, historyComplete, messages, secretDrafts } from '../lib/store.ts';
import { calendarWindow } from '../lib/day-store.ts';
import { idbClear } from './idb.ts';
import { wipeNativeCopy } from './native-wipe.ts';
import { connectionMark } from '../lib/rpc-token.ts';
import { ACCOUNT_KEY, UNNAMED_ACCOUNT, WIPE_KEY, offlineStorageReady } from './wipe-marker.ts';
import { setPageWipe } from './idb.ts';
export { ACCOUNT_KEY } from './wipe-marker.ts';

export type WipeReason = 'forget' | 'removed' | 'account';

export { checkedPhoneSession } from './phone-session-gate.ts';
import { invalidatePhoneContent } from './phone-session-gate.ts';

export const removedWipeConfirmed = signal(false);

/** The removed screen's line (AccessRequest.tsx): what went with the removal, so nothing unsent goes unsaid. */
export const REMOVED_WIPED_TEXT = 'Messages not sent yet, drafts and the saved copy were deleted from this phone.';

/** The notice when unsent text could not be matched to this connection's account (another one, or none to compare). */
const UNSENT_DELETED = 'What was not sent yet could not be matched to the account this phone is connected with, so it was deleted here.';

/** The few Storage members used (localStorage in the app, a fake in tests). */
export interface WipeStorage {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface WipeDeps {
  clear: () => Promise<void>;
  storage: () => WipeStorage | null;
  native: (reason: WipeReason) => Promise<void>;
}

function pageStorage(): WipeStorage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

const DEFAULTS: WipeDeps = { clear: idbClear, storage: pageStorage, native: wipeNativeCopy };

/** The localStorage keys a wipe for `reason` keeps: none on Forget; the removed screen's token and mark; the new pairing. */
export function keptKeys(reason: WipeReason): readonly string[] {
  if (reason === 'forget') return [];
  if (reason === 'removed') return ['wf.token', 'wf.revoked', 'wf.person']; // person-access.ts: a removed person's own screen
  return ['wf.token', 'wf.person', 'wf.join'];
}

/** Deletes everything this page keeps on the device for `reason`; account switches require a successful IndexedDB clear. */
export async function wipeLocalData(reason: WipeReason, deps: WipeDeps = DEFAULTS): Promise<void> {
  // Keep the intent until both stores and localStorage acknowledged the wipe. // the Android app's encrypted copy of this company (no port: nothing there)
  setPageWipe(true);
  try {
    let storage: WipeStorage | null = null;
    let storageError: unknown = null;
    try {
      storage = deps.storage();
      if (!storage) throw new Error('Account storage unavailable');
      storage.setItem(WIPE_KEY, reason);
      const keep = new Set([...keptKeys(reason), WIPE_KEY]);
      const keys: string[] = [];
      for (let i = 0; i < storage.length; i++) { const key = storage.key(i); if (key !== null && !keep.has(key)) keys.push(key); }
      for (const key of keys) storage.removeItem(key);
    } catch (error) { storageError = error; }
    // A broken localStorage must not prevent us from trying to erase the two other stores.
    const results = await Promise.allSettled([deps.clear(), deps.native(reason)]);
    for (const result of results) if (result.status === 'rejected') throw result.reason;
    if (storageError || !storage) throw storageError ?? new Error('Account storage unavailable');
    if (storage.getItem(WIPE_KEY) !== reason) throw new Error('Another local wipe is pending');
    storage.removeItem(WIPE_KEY);
  } finally { setPageWipe(false); }
}

/** The account a session's data belongs to: a person by id, else the owner (the owner's PC window or paired phone). */
export function accountOf(info: Pick<SessionInfo, 'kind' | 'person'> | null): string | null {
  if (!info) return null;
  if (info.kind === 'person') return typeof info.person?.id === 'string' && info.person.id ? `person:${info.person.id}` : null;
  return 'owner';
}

/** What memory still holds of the old account; true when lines waiting to be sent went with it. */
export function forgetMemory(): boolean {
  invalidateHeldRestore();
  takeStore.clearMemory();
  const unsent = pendingSends.peek().map((line) => line.clientId);
  batch(() => {
    for (const clientId of unsent) removePending(clientId);
    drafts.value = {};
    secretDrafts.value = {};
    draftFiles.value = {};
    for (const lines of messages.values()) lines.value = [];
    messages.clear();
    conversations.value = [];
    agents.value = [];
    archivedAgents.value = [];
    tasks.value = [];
    todos.value = [];
    activity.value = [];
    accounts.value = [];
    usage.value = [];
    settings.value = null;
    systemInfo.value = null;
    calendarWindow.value = null;
    cachedAt.value = null;
    loaded.value = false;
    historyComplete.clear();
    invalidatePhoneContent();
  });
  return unsent.length > 0;
}

let wipeQueue: Promise<void> = Promise.resolve();
export function serializeWipe<T>(job: () => Promise<T>): Promise<T> {
  const next = wipeQueue.then(job);
  wipeQueue = next.then(() => undefined, () => undefined);
  return next;
}

/** The account this page's memory was last checked for – another tab may have switched the stored mark since. */
let memoryAccount: string | null = null;

/**
 * Missing/unknown identity is not proof of an empty origin. Clean it before a first adoption. A PC that names no account
 * (an older one) still chats: once everything kept here is wiped, the mark is this connection's token (`device`), which
 * keeps the storage closed (wipe-marker.ts memoryOnly). Without a token nothing tells two accounts apart: refused.
 */
export async function checkAccount(
  info: Pick<SessionInfo, 'kind' | 'person'> | null, deps: WipeDeps = DEFAULTS, memory: () => boolean = forgetMemory, device: string = connectionMark(),
): Promise<boolean> {
  const named = accountOf(info);
  if (!named && !device) throw new Error('Account could not be verified');
  const account = named ?? UNNAMED_ACCOUNT + device;
  const storage = deps.storage();
  if (!storage) throw new Error('Account storage unavailable');
  const before = storage.getItem(ACCOUNT_KEY);
  const pending = storage.getItem(WIPE_KEY);
  const kept = before === account && pending === null && storage.getItem('wf.revoked') === null;
  if (kept && (memoryAccount ?? account) === account) { memoryAccount = account; return false; }
  const hadUnsent = memory();
  if (!kept) {
    // Preserve a fresh pairing token while settling an older removal debt.
    await wipeLocalData('account', deps);
    storage.setItem(ACCOUNT_KEY, account);
  }
  memoryAccount = account;
  if (hadUnsent) pushToast({ title: 'Unsent messages deleted', body: UNSENT_DELETED, tone: 'info' }, 8000);
  return before !== null || pending !== null;
}

export function canRestoreLocal(): boolean { return offlineStorageReady(pageStorage()); }
