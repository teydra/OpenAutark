// 3.1.91 (Felix's CALLS-PAGE.md): this device's copy of the Calls page's list – the newest calls of every chat
// (calls.recent through call-live-store.ts loadRecent), loaded when the page shows and again whenever a call starts, rings
// or ends (calls.live changes) – and when this device last showed the page (local storage, per device), which the tab's
// missed-calls badge counts from. A first start counts from then, so old missed calls never light the badge.
// Owns: that list, the seen time and the badge count. Never: groups or words the list (calls-list-model.ts).

import { computed, effect, signal } from '@preact/signals';
import type { RecentCall } from '../../shared/model/call-live.ts';
import { liveCalls } from '../chat/call/call-notices.ts';
import { loadRecent } from './call-live-store.ts';
import { missedCount } from './calls-list-model.ts';

/** calls.recent's most: the list covers the newest 100 calls (an older PC takes no more). */
const LIST_SIZE = 100;
const SEEN_KEY = 'wf.callsSeenAt';

/** The newest calls (null until the first load); `note` says why there are none – an older PC, or the runtime's words. */
export const recentCalls = signal<RecentCall[] | null>(null);
export const recentNote = signal<string | undefined>(undefined);

function readSeen(): number {
  try {
    const kept = Number(localStorage.getItem(SEEN_KEY));
    if (kept > 0) return kept;
    const now = Date.now();
    localStorage.setItem(SEEN_KEY, String(now));
    return now;
  } catch {
    return Date.now(); // storage blocked: no badge rather than an old one
  }
}

/** When this device last showed the Calls page. */
export const callsSeenAt = signal<number>(typeof localStorage === 'undefined' ? 0 : readSeen());

/** The page shows: its missed calls count as seen on this device. */
export function markCallsSeen(): void {
  const now = Date.now();
  callsSeenAt.value = now;
  try { localStorage.setItem(SEEN_KEY, String(now)); } catch { /* storage may be blocked */ }
}

let loading: Promise<void> | null = null;
let again = false;
/** Loads the list (one load at a time; asked again meanwhile, it loads once more after). */
export function loadCalls(): Promise<void> {
  if (loading) { again = true; return loading; }
  loading = loadRecent(LIST_SIZE).then((answer) => {
    recentCalls.value = answer.calls;
    recentNote.value = answer.note;
  }).finally(() => {
    loading = null;
    if (again) { again = false; void loadCalls(); }
  });
  return loading;
}

let watching = false;
/** Keeps the list fresh while the app runs: once now, then on every change of the calls that ring or run (idempotent). */
export function watchCalls(): void {
  if (watching) return;
  watching = true;
  let last = '';
  effect(() => {
    const now = liveCalls.value.map((call) => `${call.callId}:${call.state}`).join(',');
    if (now === last && recentCalls.peek() !== null) return;
    last = now;
    void loadCalls();
  });
}

/** The Calls tab's and rail item's badge: missed calls not yet shown on this device. */
export const missedBadge = computed(() => missedCount(recentCalls.value ?? [], callsSeenAt.value, Date.now()));
