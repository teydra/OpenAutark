// The device's interface files for the iPhone web app (identity-sync P8, 30.11.2026): the shell comes from the website,
// the interface from a device of the company – over the link as calls, never HTTP. phone.ui names every UI file with its
// SHA-256 (F29's list, kept for the service worker: ui-hashes.ts); index.html must carry the hosted marker (store.ts
// pcEntry, else "Update"); every file of the list that the worker's cache lacks with exactly those bytes is fetched in
// pieces (phone.uiPiece, at most 1 MiB each), checked against its hash and put into the cache under the app's scope – the
// worker then serves it from there (sw.ts) and refuses anything else. A device update brings its own list: the files
// that changed are fetched at the next start, the others stay.
// Owns: fetching and checking those files. Never: takes a file whose bytes are not the listed ones, or asks anyone but the
// device on the link.

import { mimeForPath } from '../../shared/files/mime.ts';
import { uiHashesOf } from '../../shared/model/ui-hashes.ts';
import { utf8 } from '../../shared/bytes.ts';
import { pcEntry, type HostedUi } from './store.ts';
import { keepUiHashes, PC_CACHE, sha256Hex, type CacheStore } from './ui-hashes.ts';

/** The calls this needs of the link (link.ts HostedLink). */
export interface UiLink { call(method: string, params?: unknown, options?: { wait?: number; timeoutMs?: number }): Promise<unknown> }

/** A cache with `delete` too (the browser's Cache; a fake in tests). */
type Cache = Awaited<ReturnType<CacheStore['open']>>;

const MAX_FILE = 64 * 1024 * 1024;
/** Files fetched at once. */
const PARALLEL = 4;

/** One UI file's bytes from the device, in pieces. */
async function readFile(link: UiLink, path: string): Promise<Uint8Array<ArrayBuffer>> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for (let offset = 0; ;) {
    const piece = await link.call('phone.uiPiece', { path, offset }, { timeoutMs: 30_000 }) as { data?: unknown; size?: unknown };
    if (typeof piece?.data !== 'string' || typeof piece.size !== 'number' || piece.size > MAX_FILE) throw new Error(`${path} did not come.`);
    const bytes = Uint8Array.from(atob(piece.data), (char) => char.charCodeAt(0));
    parts.push(bytes);
    size += bytes.length;
    offset += bytes.length;
    if (offset >= piece.size || !bytes.length) break;
  }
  const whole = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { whole.set(part, at); at += part.length; }
  return whole;
}

/** Whether the cache holds `key` with exactly the bytes hashing to `hash`. */
async function held(cache: Cache, key: string, hash: string): Promise<boolean> {
  const copy = await cache.match(key).catch(() => undefined);
  return Boolean(copy && await sha256Hex(await copy.arrayBuffer()) === hash);
}

/**
 * The device's interface for the app at `scope`: the entry files (kept list, every file in the cache), 'old' for a device
 * without the hosted marker or the list, undefined when the link failed on the way (the next try asks again).
 */
export async function fetchUi(link: UiLink, store: CacheStore, scope: string): Promise<HostedUi | 'old' | undefined> {
  try {
    const list = uiHashesOf(await link.call('phone.ui'));
    if (!list) return 'old';
    const index = list.get('index.html');
    if (!index) return 'old';
    const cache = await store.open(PC_CACHE);
    let entry: HostedUi | undefined;
    const todo = [...list];
    const one = async (path: string, hash: string) => {
      const key = new URL(path, scope).href;
      if (path !== 'index.html' && await held(cache, key, hash)) return;
      const bytes = await readFile(link, path);
      if (await sha256Hex(bytes.buffer) !== hash) throw new Error(`${path} came with other bytes than listed.`);
      if (path === 'index.html') { entry = pcEntry(new TextDecoder().decode(bytes)); return; }
      await cache.put(key, new Response(bytes, { headers: { 'content-type': mimeForPath(path), 'cache-control': 'no-cache' } }));
    };
    // a few files at once (the first start fetches the whole interface, ~7 MB in ~200 files); any failure ends the try
    await Promise.all(Array.from({ length: PARALLEL }, async () => { for (let next = todo.shift(); next; next = todo.shift()) await one(next[0], next[1]); }));
    if (!entry) return 'old';
    if (!(await keepUiHashes(store, scope, utf8(JSON.stringify({ files: Object.fromEntries(list) }))))) return 'old';
    return entry;
  } catch {
    return undefined;
  }
}
