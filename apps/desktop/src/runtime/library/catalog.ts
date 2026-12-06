// The local catalogue of the whole public library (DESIGN 04.12.2026 C4): the light rows of every entry – never their text – in
// its own SQLite file `<data>/library/catalog.sqlite` (tables `catalog` and `catalog_fts(id, name, description)`; the schema
// version is PRAGMA user_version – a mismatch deletes the file and it fills again). A cache of a public index: no migration,
// nothing to sync between devices. Why local: the words of a job (names, customers) never leave this PC to find a skill; it
// works offline, costs no network inside a turn, and lets one finder show public skills beside the local ones.
// It fills lazily: the first open starts one sync in the background when the last one is older than 24 hours (or there never
// was one). One sync = one read of the index's tiny catalog-meta.json (library/hub.ts readCatalog): when it names the
// catalogue held (meta key `sha256`) only the time moves; else the catalogue is downloaded and replaces every row in one
// transaction. A catalogue that cannot be read or does not match its meta keeps the old rows and is tried again after
// againIn(tries, PACE.work).
// Owns: the file, the sync and the local search (ranking is rank.ts). Never: asks the network inside a search, or sends words.
// 04.12.2026 (DESIGN-2 §4, no server of ours): the whole file instead of pages – the cursor, `changed`, `gone`, PAGE_ROWS and
// MAX_PAGES are gone; a row keeps path, commit, hash, files and owner; "has scripts" comes from its file names.
// 04.12.2026 (owner asked about 100,000 skills): the catalogue is a release asset built once a day and named by its meta's
// sha256, which is kept where the ETag was; no If-None-Match. The stored columns did not change, so no schema bump.

import { existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';
import { Db } from '../db/database.ts';
import { PACE, againIn } from '../../shared/flow/again.ts';
import { scriptFiles, type CatalogRow, type LibraryKind } from '../../shared/model/library.ts';
import { readCatalog } from './hub.ts';
import { matchedWords, queryWords, rankScore, textScores } from './rank.ts';

export const CATALOG_VERSION = 2;
const STALE_MS = 24 * 3_600_000;
const CANDIDATES = 200;
const BROWSE_ROWS = 2000;

type Services = Pick<RuntimeServices, 'paths' | 'clock'>;

export interface CatalogHit {
  entry: CatalogRow;
  /** The C2 score. */
  score: number;
  /** How many different query words the name and description carry (0 without words). */
  matched: number;
}

export interface CatalogSearch {
  hits: CatalogHit[];
  /** How many ranked entries there are in all (the candidates, at most 200 with words). */
  total: number;
  /** True when a later page has more. */
  more: boolean;
}

export interface SearchOptions {
  limit?: number;
  /** 1-based. */
  page?: number;
  kind?: LibraryKind;
  noScripts?: boolean;
  /** All the candidates on one page (up to 200) instead of at most 30 – find's bar reads them all (06.12.2026). */
  wide?: boolean;
}

interface Handle {
  db: Db;
  file: string;
  clock: () => number;
  running?: Promise<SyncResult>;
  tries: number;
  timer?: ReturnType<typeof setTimeout>;
}

/** `rows`: the catalogue's rows after the sync; `changed`: false when the meta named the catalogue held (nothing downloaded). */
export type SyncResult = { ok: true; rows: number; changed: boolean } | { ok: false; error: string; retryInMs: number };

const handles = new Map<string, Handle>();

const fileOf = (services: Services): string => path.join(services.paths.data, 'library', 'catalog.sqlite');

function create(db: Db): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS catalog (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL, license TEXT NOT NULL, author TEXT NOT NULL,
      repo TEXT NOT NULL, path TEXT NOT NULL, commit_id TEXT NOT NULL, hash TEXT NOT NULL, files TEXT NOT NULL, scripts INTEGER NOT NULL,
      gh_stars INTEGER NOT NULL, rating_sum REAL NOT NULL, votes INTEGER NOT NULL, uses INTEGER NOT NULL, updated TEXT NOT NULL, owner TEXT NOT NULL);
    CREATE VIRTUAL TABLE IF NOT EXISTS catalog_fts USING fts5(id UNINDEXED, name, description, tokenize = 'unicode61 remove_diacritics 2');
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    PRAGMA user_version = ${CATALOG_VERSION};
  `);
}

function removeFiles(file: string): void {
  for (const suffix of ['', '-wal', '-shm']) rmSync(file + suffix, { force: true });
}

/** Opens the file; a file of another schema version (or one that is not a database) is deleted and made new. */
function openFile(file: string): Db {
  mkdirSync(path.dirname(file), { recursive: true });
  let db: Db | undefined;
  try {
    db = new Db(file);
    const version = Number(db.get<{ user_version: number }>('PRAGMA user_version')?.user_version ?? 0);
    if (version === CATALOG_VERSION) return db;
    if (version === 0 && !db.get("SELECT name FROM sqlite_master WHERE name = 'catalog'")) { create(db); return db; }
    throw new Error('another schema');
  } catch {
    try { db?.close(); } catch { /* being replaced */ }
    removeFiles(file);
    const fresh = new Db(file);
    create(fresh);
    return fresh;
  }
}

const getMeta = (db: Db, key: string): string | undefined => db.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key])?.value;
const setMeta = (db: Db, key: string, value: string): void => { db.run('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, value]); };
const rowCount = (db: Db): number => Number(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM catalog')?.n ?? 0);

/** Every row replaced by the catalogue's, and its sha256 kept, in one transaction (an id twice: the later one). */
function replace(db: Db, rows: readonly CatalogRow[], sha256: string): void {
  db.tx(() => {
    db.run('DELETE FROM catalog');
    db.run('DELETE FROM catalog_fts');
    for (const row of new Map(rows.map((item) => [item.id, item])).values()) {
      const { lastInsertRowid } = db.run(
        `INSERT INTO catalog (id, kind, name, description, license, author, repo, path, commit_id, hash, files, scripts, gh_stars, rating_sum, votes, uses, updated, owner)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [row.id, row.kind, row.name, row.description, row.license, row.author, row.repo, row.path, row.commit, row.hash, JSON.stringify(row.files),
          scriptFiles(row.files).length ? 1 : 0, row.ghStars, row.stars, row.votes, row.uses, row.updated, row.owner ?? '']);
      db.run('INSERT INTO catalog_fts (rowid, id, name, description) VALUES (?, ?, ?, ?)', [lastInsertRowid, row.id, row.name, row.description]);
    }
    setMeta(db, 'sha256', sha256);
  });
}

/** One sync: the whole catalogue when its meta names another; `ok: false` names how long to wait before the next try. */
async function sync(handle: Handle): Promise<SyncResult> {
  try {
    const read = await readCatalog(getMeta(handle.db, 'sha256') ?? '');
    if (read.changed) replace(handle.db, read.rows, read.sha256);
    setMeta(handle.db, 'lastSync', String(handle.clock()));
    handle.tries = 0;
    return { ok: true, rows: rowCount(handle.db), changed: read.changed };
  } catch (error) {
    handle.tries += 1;
    return { ok: false, error: (error as Error).message, retryInMs: againIn(handle.tries, PACE.work) };
  }
}

/** One sync at a time; a failure sets one timer for the next try (it never keeps the process alive). */
function start(handle: Handle): Promise<SyncResult> {
  if (handle.running) return handle.running;
  if (handle.timer) { clearTimeout(handle.timer); handle.timer = undefined; }
  const run = sync(handle).then((result) => {
    handle.running = undefined;
    if (!result.ok && handles.get(handle.file) === handle) {
      handle.timer = setTimeout(() => { handle.timer = undefined; void start(handle); }, result.retryInMs);
      handle.timer.unref?.();
    }
    return result;
  });
  handle.running = run;
  return run;
}

/** The open catalogue of this data folder, when it is open (a prompt may ask without opening). */
export const catalogIfOpen = (services: Services): boolean => handles.has(fileOf(services));

/** Opens the catalogue (the file is made at the first call) and, when the last sync is older than 24 hours, starts one in the background. */
export function openCatalogFile(services: Services): Handle {
  const file = fileOf(services);
  let handle = handles.get(file);
  if (!handle) {
    handle = { db: openFile(file), file, clock: () => services.clock.now(), tries: 0 };
    handles.set(file, handle);
  }
  const last = Number(getMeta(handle.db, 'lastSync') ?? 0) || 0;
  if (!handle.running && !handle.timer && services.clock.now() - last > STALE_MS) void start(handle);
  return handle;
}

/** For the runtime's start (P8): opens the catalogue now so finds can use it and a stale one syncs in the background. Never throws. */
export function warmCatalog(services: Services): void {
  try { openCatalogFile(services); } catch { /* the first library.find tries again */ }
}

/** Waits for the sync that is running (tests, and a caller that wants the rows now); resolves at once when none runs. */
export async function whenSynced(services: Services): Promise<SyncResult | undefined> {
  return handles.get(fileOf(services))?.running;
}

/** Forces a sync now and answers how it went (a person's "refresh", tests). */
export function syncCatalog(services: Services): Promise<SyncResult> {
  return start(openCatalogFile(services));
}

/** The words library.find and the others say when the index could not be read. */
export const notReadable = (why: string): string => `The library index could not be read (${why}).`;

/** The catalogue ready to search: one without rows waits for the sync that fills it (one starts now if none runs). */
export async function catalogReady(services: Services): Promise<{ ok: true } | { ok: false; error: string }> {
  const handle = openCatalogFile(services);
  if (rowCount(handle.db) > 0) return { ok: true };
  const result = await start(handle);
  return result.ok ? { ok: true } : { ok: false, error: result.error };
}

/** Closes every open catalogue and its timer (tests; the runtime's end). */
export function closeCatalogs(): void {
  for (const handle of handles.values()) {
    if (handle.timer) clearTimeout(handle.timer);
    try { handle.db.close(); } catch { /* closed */ }
  }
  handles.clear();
}

export const catalogSize = (services: Services): number => rowCount(openCatalogFile(services).db);

interface Row {
  id: string; kind: LibraryKind; name: string; description: string; license: string; author: string; repo: string; path: string; commit_id: string;
  hash: string; files: string; gh_stars: number; rating_sum: number; votes: number; uses: number; updated: string; owner: string; s?: number;
}

const entryOf = (row: Row): CatalogRow => ({
  id: row.id, kind: row.kind, name: row.name, description: row.description, license: row.license, author: row.author, repo: row.repo, path: row.path,
  commit: row.commit_id, hash: row.hash, files: JSON.parse(row.files) as string[], ghStars: Number(row.gh_stars), stars: Number(row.rating_sum),
  votes: Number(row.votes), uses: Number(row.uses), updated: row.updated, ...(row.owner ? { owner: row.owner } : {}),
});

const facts = (entry: CatalogRow) => ({ ratingSum: entry.stars, places: entry.votes, ghStars: entry.ghStars, uses: entry.uses });

/**
 * A pure local read: the words are ranked by C2 (the 200 best by bm25 – name ×8, description ×4 – then text × the entry's
 * rating, trust and use); without words the best rated and most trusted come first. It never touches the network; the first call
 * only opens the file (and starts the background sync when it is stale).
 */
export function searchCatalog(services: Services, words: string | undefined, options: SearchOptions = {}): CatalogSearch {
  const { db } = openCatalogFile(services);
  const limit = Math.max(1, Math.min(Math.floor(options.limit ?? 10), options.wide ? CANDIDATES : 30));
  const page = Math.max(1, Math.floor(options.page ?? 1));
  const filter = [...(options.kind ? ['c.kind = ?'] : []), ...(options.noScripts ? ['c.scripts = 0'] : [])];
  const filterValues = options.kind ? [options.kind] : [];
  const tokens = queryWords(words ?? '');
  let ranked: CatalogHit[];
  if (tokens.length) {
    const match = tokens.map((token) => `"${token}"${token.length >= 3 ? '*' : ''}`).join(' OR ');
    const rows = db.all<Row>(
      `SELECT c.*, bm25(catalog_fts, 0, 8, 4) AS s FROM catalog_fts JOIN catalog c ON c.rowid = catalog_fts.rowid
       WHERE catalog_fts MATCH ? ${filter.map((part) => `AND ${part}`).join(' ')} ORDER BY s LIMIT ${CANDIDATES}`, [match, ...filterValues]);
    const text = textScores(rows.map((row) => Number(row.s)));
    ranked = rows.map((row, index) => {
      const entry = entryOf(row);
      return { entry, score: rankScore(facts(entry), text[index]), matched: matchedWords(tokens, `${entry.name} ${entry.description}`) };
    });
  } else {
    const rows = db.all<Row>(
      `SELECT c.* FROM catalog c ${filter.length ? `WHERE ${filter.join(' AND ')}` : ''} ORDER BY (c.rating_sum + 15) / (c.votes + 5) DESC, c.gh_stars DESC LIMIT ${BROWSE_ROWS}`, filterValues);
    ranked = rows.map((row) => { const entry = entryOf(row); return { entry, score: rankScore(facts(entry)), matched: 0 }; });
  }
  ranked.sort((a, b) => b.score - a.score || (a.entry.id < b.entry.id ? -1 : 1));
  return { hits: ranked.slice((page - 1) * limit, page * limit), total: ranked.length, more: ranked.length > page * limit };
}

/** One entry by id; an empty catalogue is filled first (throws in words when the index cannot be read). */
export async function catalogEntry(services: Services, id: string): Promise<CatalogRow | undefined> {
  const ready = await catalogReady(services);
  if (!ready.ok) throw new Error(notReadable(ready.error));
  const row = openCatalogFile(services).db.get<Row>('SELECT * FROM catalog WHERE id = ?', [id]);
  return row ? entryOf(row) : undefined;
}

/**
 * How many entries each of these repositories has in the catalogue (06.12.2026: the hit line says "1 of 500 skills in a 51k★
 * collection", because a repository's stars belong to the whole collection, not to one skill). A local read; a repository the
 * catalogue does not hold is left out.
 */
export function repoSizes(services: Services, repos: readonly string[]): Map<string, number> {
  const wanted = [...new Set(repos.filter(Boolean))];
  if (!wanted.length) return new Map();
  const rows = openCatalogFile(services).db.all<{ repo: string; n: number }>(
    `SELECT repo, COUNT(*) AS n FROM catalog WHERE repo IN (${wanted.map(() => '?').join(', ')}) GROUP BY repo`, wanted);
  return new Map(rows.map((row) => [row.repo, Number(row.n)]));
}

/**
 * How much each word says in this catalogue (06.12.2026, find's order among the hits that pass its bar): log(rows ÷ entries
 * that carry it, as a word or a word's start, like the search) – "app" says little, "electron" much. A word no entry carries
 * weighs as one carried once. A local read.
 */
export function wordWeights(services: Services, words: readonly string[]): number[] {
  const { db } = openCatalogFile(services);
  const rows = Math.max(1, rowCount(db));
  return words.map((word) => {
    const n = Number(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM catalog_fts WHERE catalog_fts MATCH ?', [`"${word.replace(/"/g, '')}"${word.length >= 3 ? '*' : ''}`])?.n ?? 0);
    return Math.log((rows + 1) / (Math.min(n, rows) + 1)) + 0.01;
  });
}

export const catalogFileOf = fileOf;
export const catalogFileExists = (services: Services): boolean => existsSync(fileOf(services));
