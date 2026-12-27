// Picked files for the composer and task line. Only the small chip goes into the draft and outbox;
// the bytes have one key in this device's store across the handover from draft to sent line.
// Owns: local ids and their bytes, never RPC or the decision to remove a file.
import { effect } from '@preact/signals';
import type { SessionInfo } from '../../shared/api/methods.ts';
import { newId } from '../../shared/ids.ts';
import { inNativeApp } from '../pwa/native.ts';
import { pageStorage } from './outbox.ts';
import { tokenMark } from './refusal.ts';
import { session } from './session.ts';

export interface Picked { blob: Blob; name: string; conversationId?: string; chatRef?: string; media?: boolean }
type Scoped = Picked & { scope: string };
interface Live { file: Scoped; saved: Promise<boolean>; snapped?: boolean; /** The browser cannot read it: nothing to store or send. */ unread?: boolean }
const live = new Map<string, Live>();
const prefix = 'picked/';
export const isLocalFile = (id: string): boolean => id.startsWith(prefix);

// A picker may give a temporary path or content URI. Keep a snapshot, not a handle to it. Never read a whole movie into JS.
async function snapshot(blob: Blob): Promise<Blob> {
  const parts: Blob[] = [];
  const chunk = 4 * 1024 * 1024;
  for (let at = 0; at < blob.size; at += chunk) parts.push(new Blob([await blob.slice(at, at + chunk).arrayBuffer()]));
  return new Blob(parts, { type: blob.type });
}

/** A phone may still be writing the photo it has just given: how long to wait before each further read. */
const READ_AGAIN = [300, 1000];
async function readBytes(blob: Blob, waits: readonly number[]): Promise<Blob> {
  for (const wait of waits) {
    try { return await snapshot(blob); } catch { await new Promise((done) => setTimeout(done, wait)); }
  }
  return snapshot(blob);
}

// Device copies restore the last session offline. A different pairing or company member must never
// be able to read a previous session's pick, even on a page using the same browser store.
// An older PC names no device (SessionInfo.device), and a company's PCs may differ in version: what this page itself knows of
// its pairing keeps the scope the same then. Without such a proof only the device id counts, so a doubt separates.
function scopeOf(who: SessionInfo | null): string {
  if (!who || who.kind === 'owner') return 'owner';
  const base = who.kind === 'person' ? 'person:' + (who.person?.id ?? '') : 'device';
  const strict = base + ':' + (who.device ?? '');
  if (base === 'person:') return strict; // nobody named: never one scope for two people
  try {
    if (inNativeApp()) return appScope(base, strict, who.device);
    const token = localStorage.getItem('wf.token'); // lib/rpc-token.ts: a browser's pairing is its token; only a mark of it is used
    return token ? base + ':~' + tokenMark(token) : strict;
  } catch { return strict; } // storage blocked or full
}

// A phone app's page has no token, but an origin of its own per company: one pairing, until another device id shows a new one.
function appScope(base: string, strict: string, device: string | undefined): string {
  const key = 'wf.pairing/' + base;
  const kept = JSON.parse(localStorage.getItem(key) ?? 'null') as { device?: string; scope: string } | null;
  const same = kept !== null && (!kept.device || !device || kept.device === device);
  const scope = same ? kept.scope : strict;
  if (!same || (device && !kept.device)) localStorage.setItem(key, JSON.stringify({ device, scope }));
  return scope;
}

// Taken as a session arrives and kept until the next one: a token another tab stores meanwhile is not this session's.
let taken: { who: SessionInfo | null; scope: string } = { who: null, scope: 'owner' };
export function pickedScope(): string {
  const who = session.peek();
  if (who !== taken.who) taken = { who, scope: scopeOf(who) };
  return taken.scope;
}
effect(() => { void session.value; pickedScope(); });

// The chip carries its scope too: a stale outbox item cannot even display the name to a later user.
const ownPrefix = (chatRef?: string) => prefix + encodeURIComponent(pickedScope()) + '/' + (chatRef ? 'ref/' + encodeURIComponent(chatRef) + '/' : '');
export function ownPick(id: string, chatRef?: string): boolean {
  return (chatRef === undefined || (typeof chatRef === 'string' && !!chatRef)) && id.startsWith(ownPrefix(chatRef) + 'up_');
}
export function ownFiles(files: readonly { fileId: string }[], chatRef?: string): boolean {
  return files.every(({ fileId }) => !isLocalFile(fileId) || ownPick(fileId, chatRef));
}

// Tasks have neither address nor reference. An older chat pick with just a number stays separate even from a task.
function belongs(id: string, file: Scoped, chatRef?: string): boolean {
  return file.scope === pickedScope() && file.chatRef === chatRef && ownPick(id, chatRef)
    && (chatRef ? typeof file.conversationId === 'string' && !!file.conversationId : file.conversationId === undefined);
}

export function keepPicked(pick: Picked): string {
  if ((pick.conversationId !== undefined || pick.chatRef !== undefined) && (!pick.conversationId || !pick.chatRef)) {
    throw new Error('Waiting for this chat to reconnect.');
  }
  const file: Scoped = { ...pick, scope: pickedScope() };
  const id = ownPrefix(file.chatRef) + newId('up');
  const entry: Live = { file, saved: Promise.resolve(false) };
  live.set(id, entry);
  entry.saved = persistPicked(id, entry);
  return id;
}

async function persistPicked(id: string, entry: Live): Promise<boolean> {
  if (!entry.snapped) {
    try { entry.file.blob = await readBytes(entry.file.blob, entry.unread ? [] : READ_AGAIN); } catch { entry.unread = true; return false; }
    entry.snapped = true;
    entry.unread = false;
  }
  try {
    if (live.get(id) !== entry || !pageStorage) return false;
    await pageStorage.set(id, entry.file);
    return true;
  } catch { return false; }
}

export async function savedPicked(id: string): Promise<boolean> {
  const entry = live.get(id);
  if (!entry) return !!(await readPicked(id));
  if (entry.file.scope !== pickedScope()) return false;
  const previous = entry.saved;
  if (await previous) {
    // Another tab may have removed the same draft since this tab staged it.
    const kept = await pageStorage?.get(id) as Scoped | undefined;
    if (kept && belongs(id, kept, entry.file.chatRef) && kept.blob instanceof Blob) return true;
    if (kept) return false; // never overwrite a row for a different field
  }
  if (live.get(id) !== entry || entry.file.scope !== pickedScope()) return false;
  // A full store may have room by the next Send. Share the retry with simultaneous callers.
  if (entry.saved === previous) entry.saved = persistPicked(id, entry);
  return await entry.saved && live.get(id) === entry && entry.file.scope === pickedScope();
}

/** The name of a pick whose bytes the browser could not read, after the last savedPicked: gone, changed since, or never readable. */
export function unreadPicked(id: string): string | undefined {
  const entry = live.get(id);
  return entry?.unread && entry.file.scope === pickedScope() ? entry.file.name : undefined;
}

/**
 * A restored draft holds its files itself: this page can write the bytes again (savedPicked) after another one let go of them.
 * Call it inside the picked-files lock, before the draft shows.
 */
export async function pinPicked(id: string, chatRef?: string): Promise<void> {
  if (!ownPick(id, chatRef) || live.has(id)) return;
  const file = await pageStorage?.get(id) as Scoped | undefined;
  if (chatRef && !(await import('./chat-target.ts')).resolveChat(chatRef)) return;
  if (live.has(id) || !file || !belongs(id, file, chatRef) || !(file.blob instanceof Blob)) return;
  live.set(id, { file, saved: Promise.resolve(true), snapped: true });
}

/**
 * A pick of 0.3.76-beta.10 names only its chat's number: its bytes under this chat's own id, the same one each time.
 * Undefined: this device no longer has them. It throws while storage cannot take them; the old row stays its caller's.
 */
export async function rebindPicked(id: string, { conversationId, chatRef }: { conversationId: string; chatRef: string }): Promise<string | undefined> {
  if (!ownPick(id)) return;
  const own = ownPrefix(chatRef) + id.slice(id.lastIndexOf('/') + 1);
  if (await readPicked(own)) return own;
  const file = await pageStorage?.get(id) as Scoped | undefined;
  if (!file || file.scope !== pickedScope() || file.chatRef !== undefined || !(file.blob instanceof Blob) || typeof file.name !== 'string') return;
  const entry: Live = { file: { ...file, conversationId, chatRef }, saved: Promise.resolve(false), snapped: true };
  live.set(own, entry);
  entry.saved = persistPicked(own, entry);
  if (await entry.saved) return own;
  if (live.get(own) === entry) live.delete(own);
  throw new Error('This device could not keep the file.');
}

export async function readPicked(id: string): Promise<Picked | undefined> {
  if (!isLocalFile(id)) return;
  const current = live.get(id);
  const kept = current?.file ?? await pageStorage?.get(id) as Scoped | undefined;
  if (kept && belongs(id, kept, kept.chatRef) && kept.blob instanceof Blob && typeof kept.name === 'string') return kept;
}

export async function localFileBlob(id: string): Promise<Blob | undefined> {
  return (await readPicked(id))?.blob;
}

/** A remove that races a write goes last. */
export async function forgetPicked(id: string, chatRef?: string): Promise<void> {
  if (!ownPick(id, chatRef)) return;
  const entry = live.get(id);
  if (entry && !belongs(id, entry.file, chatRef)) return;
  await entry?.saved;
  const kept = await pageStorage?.get(id) as Scoped | undefined;
  // A list can change while storage is reading. Never finish a removal on the strength of the old list.
  if (chatRef && !(await import('./chat-target.ts')).resolveChat(chatRef)) return;
  if (live.get(id) !== entry || !ownPick(id, chatRef) || (kept && !belongs(id, kept, chatRef))) return;
  live.delete(id);
  if (kept) await pageStorage?.remove(id).catch(() => undefined);
}

// Serialize transfers of a reference (draft -> queue) with disposal of the last reference.
// Do not wait for the connection inside the lock. Older web views serialize within the page.
let next: Promise<void> = Promise.resolve();
export function withPickedLock<T>(work: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks) return navigator.locks.request('autark-picked-files', work);
  const result = next.then(work);
  next = result.then(() => undefined, () => undefined);
  return result;
}
