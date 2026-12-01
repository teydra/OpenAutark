// FCMX0UP4 C : what this page keeps on the device goes whole when the phone leaves the company or the
// account it was kept for – a phone the PC removed (4403, on Android, iPhone and in a browser alike;
// offline-cache.ts watchOfflineCopy) and another account on the same origin (a new pairing with the same PC keeps port
// and storage; checkAccount after session.info, lib/store.ts loadAll). Whole means: this origin's IndexedDB store (the
// offline copy, the outbox 'chat-out:*', unsent takes, the For-you snapshot), its localStorage (a removed phone keeps its
// token and revoked mark, so its own screen stays true after a reload; another account keeps its new pairing) and the
// Android app's encrypted copy of recent messages ({t:'offline.drop'}). The account switch also empties what memory
// still holds of the old account: drafts, loaded lines and lines waiting to be sent – with a notice when there were any.
// Unsent text goes only here: the Forget dialog says it before (MainActivity.confirmForget), the removed screen after.
// Owns: the wipe and the account mark ('wf.account': 'owner' or 'person:<id>', never a token). Never: decides when the
// phone was removed or forgotten, or wipes another company's origin.

import { batch, signal } from '@preact/signals';
import type { SessionInfo } from '../../shared/api/methods.ts';
import { invalidateHeldRestore, pendingSends, removePending } from '../chat/pending-sends.ts';
import { takeStore } from '../lib/take-store.ts';
import { pushToast } from '../lib/toasts.ts';
import { draftFiles, drafts, historyComplete, messages, secretDrafts } from '../lib/store.ts';
import { idbClear } from './idb.ts';
import { sendNative } from './native-port.ts';

export type WipeReason = 'forget' | 'removed' | 'account';

export const checkedPhoneSession = signal(false);

export const ACCOUNT_KEY = 'wf.account';

/** The removed screen's line (AccessRequest.tsx): what went with the removal, so nothing unsent goes unsaid. */
export const REMOVED_WIPED_TEXT = 'Messages not sent yet, drafts and the saved copy were deleted from this phone.';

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
  native: (msg: { t: string } & Record<string, unknown>) => boolean;
}

function pageStorage(): WipeStorage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

const DEFAULTS: WipeDeps = { clear: idbClear, storage: pageStorage, native: sendNative };

/** The localStorage keys a wipe for `reason` keeps: none on Forget; the removed screen's token and mark; the new pairing. */
export function keptKeys(reason: WipeReason): readonly string[] {
  if (reason === 'forget') return [];
  if (reason === 'removed') return ['wf.token', 'wf.revoked', 'wf.person']; // person-access.ts: a removed person's own screen
  return ['wf.token', 'wf.person', 'wf.join', ACCOUNT_KEY];
}

/** Deletes everything this page keeps on the device for `reason`; account switches require a successful IndexedDB clear. */
export async function wipeLocalData(reason: WipeReason, deps: WipeDeps = DEFAULTS): Promise<void> {
  deps.native({ t: 'offline.drop', reason }); // the Android app's encrypted copy of this company (no port: nothing there)
  try {
    const storage = deps.storage();
    if (storage) {
      const keep = new Set(keptKeys(reason));
      const keys: string[] = [];
      for (let i = 0; i < storage.length; i++) { const key = storage.key(i); if (key !== null && !keep.has(key)) keys.push(key); }
      for (const key of keys) storage.removeItem(key);
    }
  } catch { /* storage blocked: nothing kept there */ }
  if (reason === 'account') await deps.clear();
  else await deps.clear().catch(() => undefined);
}

/** The account a session's data belongs to: a person by id, else the owner (the owner's PC window or paired phone). */
export function accountOf(info: Pick<SessionInfo, 'kind' | 'person'> | null): string | null {
  if (!info) return null;
  if (info.kind === 'person') return info.person?.id ? `person:${info.person.id}` : null;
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
    messages.clear();
    historyComplete.clear();
  });
  return unsent.length > 0;
}

/**
 * After session.info: the account this page's data was kept for. Another one than before wipes it all first (true);
 * the first answer only notes it. A session that names no account changes nothing.
 */
export async function checkAccount(info: Pick<SessionInfo, 'kind' | 'person'> | null, deps: WipeDeps = DEFAULTS, memory: () => boolean = forgetMemory): Promise<boolean> {
  const account = accountOf(info);
  if (!account) return false;
  let before: string | null = null;
  try { before = deps.storage()?.getItem(ACCOUNT_KEY) ?? null; } catch { /* blocked */ }
  if (before === account) return false;
  if (before !== null) {
    const hadUnsent = memory();
    await wipeLocalData('account', deps);
    if (hadUnsent) pushToast({ title: 'Unsent messages deleted', body: 'This phone now belongs to another account; what the previous one had not sent yet was deleted here.', tone: 'info' }, 8000);
  }
  try { deps.storage()?.setItem(ACCOUNT_KEY, account); } catch { /* blocked: asked again next time */ }
  return before !== null;
}
