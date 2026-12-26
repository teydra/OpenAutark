// Which pairing this device's kept copies belong to (24.12.2026). A phone or browser that is paired anew – also by another
// person of the company – keeps its address and with it its storage, and the page shows what is stored before a PC says who is
// there. So the page has a mark that changes with every pairing: the phone apps write it into the page they serve
// (`<meta name="autark-pairing">`, Android relay/UiFiles.java, iPhone Core/UiFiles.swift: a hash of the device's public key), in a
// browser it is the token's fingerprint (lib/refusal.ts tokenMark). It stands there before the first read of the storage.
// The mark last seen is kept beside the data ('wf.pairing'). The same one, or none kept yet (the first start after the
// update): everything as it is, at once. Another one: what the old pairing showed goes first – in one step, and the new mark is
// written only after it, so a start that was cut off does it again. What was never sent stays: the outbox, drafts, recordings.
// The snapshot rows (device-copy.ts) stay too and are only not read (ownRow): the older one, 'offline', alone says whose the
// lines are that an earlier version kept without a name (chat/old-sends.ts). A page without a mark (an older app) works as before.
// Owns: the page's mark, 'wf.pairing', and which rows and entries go with a pairing. Never: a token, seed or key in it or in
// a log, who the person is (the PC says that), or anything unsent.

import { platform } from '../lib/platform.ts';
import { tokenMark } from '../lib/refusal.ts';
import { peekToken } from '../lib/rpc-token.ts';
import { idbForget } from './idb.ts';
import { inNativeApp } from './native.ts';

export const PAIRING_KEY = 'wf.pairing';
/** Storage that has not answered by then counts as failed. */
const DROP_MS = 10_000;

/** What a PC showed here, by the rows' owners (pwa/idb.ts names them): the units, the first screen, a chat's lines and their ticks, pictures, the files of its chats, the device list. */
const ROWS = ['units.pos', 'devices', 'file-ahead'];
const ROWS_UNDER = ['unit:', 'first:', 'chat-lines:', 'ticks:', 'picture:', 'file:', 'file-facts:', 'file-ref:'];
/** The same in localStorage: the last chat, the app tabs, a page's fields, and that a person's access was here (person-access.ts). */
const ENTRIES = ['wf.lastChat', 'wf.workspaceAppTabs', 'wf.workspaceTab', 'wf.person'];
const ENTRIES_UNDER = 'wf.pageState.';

/** `now`: the pairing the kept copies belong to; `first`: the first one seen here, whose are the rows from before there were marks. */
interface Kept { first: string; now: string }

/** The mark of the pairing this page was opened with; undefined: none (the desktop window, an older phone app, a browser not paired). */
export function pageMark(): string | undefined {
  try {
    if (platform === 'desktop') return undefined;
    if (inNativeApp()) {
      const mark = document.querySelector('meta[name="autark-pairing"]')?.getAttribute('content') ?? '';
      return /^[0-9a-f]{32}$/.test(mark) ? mark : undefined;
    }
    const token = peekToken();
    return token ? tokenMark(token) : undefined;
  } catch { return undefined; }
}

/** Read once: a browser tab stays with the pairing it was opened with, also when another tab brings a new one. */
const here = pageMark();

function kept(): Kept | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(PAIRING_KEY) ?? 'null') as Partial<Kept> | null;
    return typeof value?.first === 'string' && typeof value.now === 'string' ? { first: value.first, now: value.now } : undefined;
  } catch { return undefined; }
}

function keep(value: Kept): void {
  try { localStorage.setItem(PAIRING_KEY, JSON.stringify(value)); } catch { /* storage may be blocked */ }
}

/** Whether the copies kept here are this page's: false on a new pairing until ownCopies is through, and in a tab of an earlier one. */
export function holdsCopies(): boolean {
  const now = here && kept()?.now;
  return !now || now === here;
}

/** A stored row (the snapshot) when this page's pairing wrote it, else undefined. One without a mark is the first pairing's. */
export function ownRow(row: unknown): unknown {
  const by = (row as { pairing?: unknown } | null | undefined)?.pairing ?? kept()?.first;
  return !here || !by || by === here ? row : undefined;
}

/** A row to store, with this page's pairing. */
export const marked = <T extends object>(row: T): T => (here ? { ...row, pairing: here } : row);

/** Every row a PC showed here goes, all in one step; what was never sent stays. */
const dropRows = (): Promise<void> => idbForget(ROWS, ROWS_UNDER);

function dropEntries(): void {
  try {
    const under = Array.from({ length: localStorage.length }, (_, at) => localStorage.key(at) ?? '').filter((key) => key.startsWith(ENTRIES_UNDER));
    for (const key of [...ENTRIES, ...under]) localStorage.removeItem(key);
  } catch { /* storage may be blocked: then it held nothing */ }
}

/**
 * Before the first read of the copies (main.tsx): on another pairing than the kept one, what the old one showed goes. Returns
 * whether the copies may be shown. Where they could not be dropped, the next start tries again, and until then a browser starts
 * without them (false); a phone app's page reads those rows themselves, so there it throws and the start says so.
 */
export async function ownCopies(drop: () => Promise<void> = dropRows): Promise<boolean> {
  if (!here) return true;
  const was = kept();
  if (!was) keep({ first: here, now: here });
  if (!was || was.now === here) return true;
  dropEntries();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('This device\'s storage does not answer.')), DROP_MS); });
  try {
    await Promise.race([drop().catch(() => drop()), late]); // a connection that broke off is no answer yet: once more
  } catch (error) {
    if (inNativeApp()) throw error;
    console.warn('[pairing] the copies of the pairing before could not be dropped', error);
    return false;
  } finally { clearTimeout(timer); }
  keep({ first: was.first, now: here });
  return true;
}
