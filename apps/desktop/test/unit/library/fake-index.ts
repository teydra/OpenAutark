// Fixtures for the library tests (DESIGN-2 §4, no server of ours): catalogue rows, a stand-in of GitHub (raw files, the
// catalogue's meta and its release asset) and of the Firestore commit endpoint behind globalThis.fetch (every request kept),
// and a data folder with a loopback receiver, a migrated database and the services the library code reads.
// 04.12.2026 (owner asked about 100,000 skills): the catalogue is served as catalog-meta.json + catalog.json.gz (the asset).
// Owns: fixtures only. Never: imported by production code, or reaches the network.

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { closeCatalogs } from '../../../src/runtime/library/catalog.ts';
import { textHash } from '../../../src/runtime/library/hub.ts';
import { generateReceiverKeys } from '../../../src/runtime/feedback/seal.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { CATALOG_ASSET, CATALOG_META, LIBRARY_CATALOG_URL, LIBRARY_INDEX_URL, type CatalogRow } from '../../../src/shared/model/library.ts';
import { ManualClock } from '../fakes.ts';

export const COMMIT = 'a'.repeat(40);
export const RAW = 'https://raw.githubusercontent.com/';

export function row(over: Partial<CatalogRow> & { id: string }): CatalogRow {
  return { kind: 'skill', name: over.id, description: '', license: 'MIT', author: '', repo: '', path: '', commit: '', hash: textHash(`# ${over.id}`), files: [], ghStars: 0, stars: 0, votes: 0, uses: 0, updated: '2026-12-01', ...over };
}

export interface Call { url: string; method: string; headers: Record<string, string>; body?: string }
export interface Commit { writes: Array<{ update: { name: string; fields: Record<string, Record<string, string>> }; currentDocument: unknown; updateTransforms: unknown }> }

/**
 * GitHub and Firestore behind globalThis.fetch. `catalog` is what the catalogue holds (a string is gzipped as it is); the meta
 * names its gz unless `meta` is set; `asset` replaces the bytes the asset URL serves (one being replaced, or a huge one);
 * `files` maps a URL to its text. `base` stands for AUTARK_LIBRARY_URL: meta and asset both beside it.
 */
export function fakeNet(options: { base?: string } = {}) {
  const calls: Call[] = [];
  const commits: Commit[] = [];
  const state = { catalog: { v: 1, built: 1, entries: [] } as unknown, meta: undefined as unknown, asset: undefined as Buffer | undefined, down: '', files: new Map<string, string>(), status: 200 };
  const metaUrl = `${options.base ?? LIBRARY_INDEX_URL}${CATALOG_META}`;
  const assetUrl = options.base ? `${options.base}${CATALOG_ASSET}` : LIBRARY_CATALOG_URL;
  let packed = { of: undefined as unknown, gz: Buffer.alloc(0) };
  const gz = (): Buffer => {
    if (packed.of !== state.catalog) packed = { of: state.catalog, gz: gzipSync(typeof state.catalog === 'string' ? state.catalog : JSON.stringify(state.catalog)) };
    return packed.gz;
  };
  const meta = () => state.meta ?? {
    v: 1, built: 1, sha256: createHash('sha256').update(gz()).digest('hex'), bytes: gz().length,
    count: (state.catalog as { entries?: unknown[] })?.entries?.length ?? 0,
  };
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    calls.push({ url, method: init?.method ?? 'GET', headers, ...(typeof init?.body === 'string' ? { body: init.body } : {}) });
    if (state.down) throw new Error(state.down);
    if (url.includes(':commit')) { commits.push(JSON.parse(String(init?.body)) as Commit); return new Response('{}', { status: state.status }); }
    if (url === metaUrl) return new Response(typeof state.meta === 'string' ? state.meta : JSON.stringify(meta()), { status: 200 });
    if (url === assetUrl) return new Response(new Uint8Array(state.asset ?? gz()), { status: 200 });
    const text = state.files.get(url);
    return text === undefined ? new Response('404: Not Found', { status: 404 }) : new Response(text, { status: 200 });
  }) as typeof fetch;
  return {
    calls, commits, state,
    /** The requests for the meta and for the catalogue itself. */
    metaCalls: () => calls.filter((call) => call.url === metaUrl),
    assetCalls: () => calls.filter((call) => call.url === assetUrl),
    entries: (rows: CatalogRow[]) => { state.catalog = { v: 1, built: 1, entries: rows }; },
    restore: () => { globalThis.fetch = before; },
  };
}

/** A data folder, a migrated database, a receiver (with a loopback endpoint unless `endpoint: false`) and the services the library code reads. */
export function world(options: { packaged?: boolean; endpoint?: boolean } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'library-'));
  const resources = path.join(dir, 'res');
  mkdirSync(path.join(resources, 'feedback'), { recursive: true });
  const receiver = { publicKey: generateReceiverKeys().publicKey, project: 'autark-test', apiKey: 'AIzaTestKeyTestKeyTestKey000', ...(options.endpoint === false ? {} : { endpoint: 'http://127.0.0.1:9' }) };
  writeFileSync(path.join(resources, 'feedback', 'receiver.json'), JSON.stringify(receiver));
  const clock = new ManualClock(Date.UTC(2026, 11, 4));
  const db = new Db(':memory:');
  migrate(db);
  const raw = { paths: { data: path.join(dir, 'data'), resources, workspace: path.join(dir, 'ws') }, clock, db, host: { app: { packaged: options.packaged ?? false } } };
  return {
    dir, clock, db, raw, services: raw as never,
    done: () => { closeCatalogs(); try { db.close(); } catch { /* closed */ } rmSync(dir, { recursive: true, force: true }); },
  };
}
