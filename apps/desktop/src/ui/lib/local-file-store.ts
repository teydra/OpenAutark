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

export interface Picked { blob: Blob; name: string; conversationId?: string; media?: boolean }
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
const ownPrefix = () => prefix + encodeURIComponent(pickedScope()) + '/';
export function ownFiles(files: readonly { fileId: string }[]): boolean {
  return files.every(({ fileId }) => !isLocalFile(fileId) || fileId.startsWith(ownPrefix()));
}

export function keepPicked(pick: Picked): string {
  const file: Scoped = { ...pick, scope: pickedScope() };
  const id = ownPrefix() + newId('up');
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
    if (kept?.scope === pickedScope() && kept.blob instanceof Blob) return true;
  }
  if (live.get(id) !== entry || entry.file.scope !== pickedScope()) return false;
  // A full store may have room by the next Send. Share the retry with simultaneous callers.
  if (entry.saved === previous) entry.saved = persistPicked(id, entry);
  return entry.saved;
}

/** The name of a pick whose bytes the browser could not read, after the last savedPicked: gone, changed since, or never readable. */
export function unreadPicked(id: string): string | undefined {
  const entry = live.get(id);
  return entry?.unread ? entry.file.name : undefined;
}

/**
 * A restored draft holds its files itself: this page can write the bytes again (savedPicked) after another one let go of them.
 * Call it inside the picked-files lock, before the draft shows.
 */
export async function pinPicked(id: string): Promise<void> {
  if (!isLocalFile(id) || live.has(id)) return;
  const file = await pageStorage?.get(id) as Scoped | undefined;
  if (live.has(id) || file?.scope !== pickedScope() || !(file.blob instanceof Blob)) return;
  live.set(id, { file, saved: Promise.resolve(true), snapped: true });
}

export async function readPicked(id: string): Promise<Picked | undefined> {
  if (!isLocalFile(id)) return;
  const current = live.get(id);
  const kept = current?.file ?? await pageStorage?.get(id) as Scoped | undefined;
  if (kept?.scope === pickedScope() && kept.blob instanceof Blob && typeof kept.name === 'string') return kept;
}

/** Its chat took another id (lib/moved-ids.ts): a pick goes up only for the chat it was made in. */
export async function movePicked(id: string, conversationId: string): Promise<void> {
  if (!isLocalFile(id)) return;
  const entry = live.get(id);
  if (entry) entry.file.conversationId = conversationId;
  await entry?.saved;
  const file = await pageStorage?.get(id) as Scoped | undefined;
  if (file?.scope === pickedScope() && file.blob instanceof Blob) await pageStorage?.set(id, { ...file, conversationId });
}

export async function localFileBlob(id: string): Promise<Blob | undefined> {
  return (await readPicked(id))?.blob;
}

/** A remove that races a write goes last. */
export async function forgetPicked(id: string): Promise<void> {
  if (!isLocalFile(id)) return;
  const entry = live.get(id);
  live.delete(id);
  await entry?.saved;
  await pageStorage?.remove(id).catch(() => undefined);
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
