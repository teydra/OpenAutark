// What the tests of the plugin store share: a small server on this PC in place of GitHub, with a list that is made by the
// contract's rules and not by the app's own code, and the world of code-helpers.ts beside it. Nothing here reaches the internet.
// Owns: fixtures only. Never imported by src/.

import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { TestContext } from 'node:test';
import type { StoreDone, StoreLook } from '../../../src/shared/api/methods-plugin-store.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { world, type World, type WorldOptions } from './code-helpers.ts';

export type Files = Record<string, string | Uint8Array>;
export interface Entry { id: string; repo: string; path: string; commit: string; hash: string; files: number; bytes: number; title: string; dashboard: boolean; program: boolean; internet: boolean; listed: string; since: string; installs: number; votes: number; [more: string]: unknown }

export const LIST = '/teydra/autark-plugins/index/plugins.json';
export const OUT = '/teydra/autark-plugins/main/out.json';
export const PERSON: ClientScope = { kind: 'owner', desktop: true, person: true };

const PIECE = 64 * 1024;
const sha = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');
/** A commit's name made from any words. */
export const commit = (words: string): string => createHash('sha1').update(words).digest('hex');

export interface Shop {
  base: string;
  /** What is served: bytes, or a number for an answer without any. */
  served: Map<string, Uint8Array | string | number>;
  asked: string[];
  /** What was asked for and broken off by the app before all of it was sent. */
  cut: string[];
  entries: Entry[];
  /** Its files under a new commit, and its line in the list (its old one goes). */
  put(id: string, files: Files, more?: Partial<Entry>): Entry;
  /** Writes the list of what is in `entries` now, as a new run. */
  list(patch?: Record<string, unknown>): void;
  out(rows: Array<{ id: string; why: string; since: string }>): void;
  fileAt(entry: Entry, file: string): string;
}

/** A shop with an empty list and nothing taken out. */
export async function shop(t: TestContext): Promise<Shop> {
  const served: Shop['served'] = new Map();
  const asked: string[] = [];
  const cut: string[] = [];
  const server = createServer((request, response) => {
    const url = decodeURIComponent(request.url ?? '');
    asked.push(url);
    const body = served.get(url) ?? 404;
    if (typeof body === 'number') { response.writeHead(body, body === 302 ? { location: `/moved${request.url}` } : {}).end(); return; }
    const bytes = Buffer.from(body as string);
    const etag = `"${sha(bytes)}"`;
    if (request.headers['if-none-match'] === etag) { response.writeHead(304).end(); return; }
    response.writeHead(200, { etag, 'content-type': 'text/plain; charset=utf-8' });
    if (bytes.length <= PIECE) { response.end(bytes); return; }
    // A long one goes out piece by piece: sent at once, this PC would take all of it, read or not.
    let sent = 0;
    const timer = setInterval(() => {
      response.write(bytes.subarray(sent, sent += PIECE));
      if (sent >= bytes.length) { clearInterval(timer); response.end(); }
    }, 5);
    response.on('close', () => { clearInterval(timer); if (sent < bytes.length) cut.push(url); });
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const before = { WORKFORCE_TEST_DATA: process.env.WORKFORCE_TEST_DATA, WORKFORCE_TEST_PLUGIN_STORE: process.env.WORKFORCE_TEST_PLUGIN_STORE };
  Object.assign(process.env, { WORKFORCE_TEST_DATA: '1', WORKFORCE_TEST_PLUGIN_STORE: base });
  t.after(() => {
    for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
    server.closeAllConnections();
    server.close();
  });
  let run = 100;
  const one: Shop = {
    base, served, asked, cut, entries: [],
    put(id, files, more = {}) {
      const [owner, name] = [id.slice(0, id.indexOf('.')), id.slice(id.indexOf('.') + 1)];
      const text = Object.keys(files).sort().map((file) => { const bytes = Buffer.from(files[file] as string); return `${sha(bytes)} ${bytes.length} ${file}\n`; }).join('');
      const has = (pattern: RegExp): boolean => Object.keys(files).some((file) => pattern.test(file));
      const entry: Entry = {
        id, repo: `${owner}/plugins`, path: name, commit: commit(`${id} ${text}`), hash: sha(text), files: Object.keys(files).length,
        bytes: Object.values(files).reduce((sum, file) => sum + Buffer.from(file as string).length, 0), title: name,
        dashboard: has(/^[^/]+\.html$/), program: has(/^plugin\.(ts|js)$/), internet: false, listed: '2026-12-20', since: '2026-12-21', installs: 0, votes: 0, ...more,
      };
      served.set(`/teydra/autark-plugins/index/files/${entry.hash}.txt`, text);
      for (const [file, bytes] of Object.entries(files)) served.set(one.fileAt(entry, file), bytes);
      one.entries = [...one.entries.filter((old) => old.id !== id), entry];
      one.list();
      return entry;
    },
    list(patch = {}) { served.set(LIST, JSON.stringify({ v: 1, run: ++run, at: '2026-12-25', plugins: one.entries, ...patch })); },
    out(rows) { served.set(OUT, JSON.stringify({ v: 1, out: rows })); },
    fileAt: (entry, file) => `/${entry.repo}/${entry.commit}/${entry.path ? `${entry.path}/` : ''}${file}`,
  };
  one.list();
  one.out([]);
  return one;
}

/** A shop and an Autark beside it. */
export async function market(t: TestContext, options: WorldOptions = {}): Promise<{ s: Shop; w: World }> {
  const s = await shop(t);
  return { s, w: world(t, options) };
}

export const CLICK = { person: true, click: true } as const;
export const agentOf = (id: string) => ({ person: false, key: `agent ${id}`, by: id }) as const;

/** The person's first step. */
export async function look(w: World, id: string): Promise<StoreLook> {
  const answer = await w.store.install(id, CLICK);
  if (answer.step !== 'look') throw new Error('It installed without having shown anything.');
  return answer;
}

/** Both steps of the person, with the tick. */
export async function install(w: World, id: string): Promise<string> {
  const { shown } = await look(w, id);
  const done = await w.store.install(id, CLICK, { shown, agreed: true });
  if (done.step !== 'done') throw new Error('It showed the first step again.');
  return (done as StoreDone).plugin.id;
}

/** The plugins folder as it lies there, hidden folders of the store's own too. */
export const inPlugins = (w: World): string[] => (existsSync(w.dir('.')) ? readdirSync(w.dir('.')).sort() : []);
export const read = (w: World, ...parts: string[]): Buffer => readFileSync(path.join(w.dir(parts[0]), ...parts.slice(1)));
