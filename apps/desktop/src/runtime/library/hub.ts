// The public library's two ends (DESIGN-2 §4, owner 04.12.2026: "I don't want a library server, and if we need anything, we
// do it with Firebase"). What every Autark reads: the index – the branch library-index of teydra/OpenAutark on GitHub
// (catalog-meta.json, notes/<id>.json, shared/<kind>/<id>/…) –, the catalogue the meta names (a release asset) and each
// entry's own files at the commit the index pinned, all from GitHub. What an Autark sends: one signed Firestore row per
// rating or use (libsig) and per share (libshare), created through the REST API with the project's public key
// (resources/feedback/receiver.json, as usage/service.ts does) and a server-time `at`; a GitHub Action reads those rows into
// the index once a day (services/library intake.mjs).
// Owns: the URLs, the reads and their limits, the catalogue's format, the hash check of a SKILL.md and the two creates.
// Never: retries a send (each changes the library), sends the words of a search, or keeps anything.
// 04.12.2026: first version of this shape – it replaces every call of the former library server and its installation id.
// 04.12.2026 (owner asked about 100,000 skills): the catalogue is catalog.json.gz, an asset of the release library-catalog
// (release assets have no bandwidth limit; files of the repository do), built once a day. readCatalog reads the tiny
// catalog-meta.json of the index and downloads the asset only when the meta's sha256 is not the one held; the gz must
// match that sha256 before it is unpacked; limits on the gz (MAX_CATALOG_GZ) and on what it unpacks to (MAX_CATALOG). Every
// read stops as soon as an answer passes its limit. The If-None-Match path is gone.

import { createHash, randomUUID } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import type { RuntimeServices } from '../contracts.ts';
import { CATALOG_ASSET, CATALOG_META, GITHUB_RAW, hashForm, LIBRARY_CATALOG_URL, LIBRARY_INDEX_URL, type CatalogRow, type LibraryKind, type LibraryNote } from '../../shared/model/library.ts';
import { stripInvisible } from '../../shared/text/external.ts';
import { documentsUrl } from '../../shared/feedback.ts';
import { readReceiver } from '../feedback/receiver.ts';
import { request } from '../feedback/transport.ts';
import { libraryKey, shareText, signalText } from './key.ts';

const READ_MS = 20_000;
const CATALOG_MS = 60_000;
/** The catalogue as it comes and as it unpacks: 20,000 entries (build.mjs MAX_ENTRIES) are about 12 MB of JSON, 3 MB gzipped. */
export const MAX_CATALOG_GZ = 16 * 1024 * 1024;
export const MAX_CATALOG = 64 * 1024 * 1024;
const MAX_META = 4096;
const MAX_TEXT = 1_000_000;
const MAX_NOTES = 100_000;
const ENTRY_ID = /^[A-Za-z0-9._-]{1,80}$/;
const REPO = /^(?!\.{1,2}\/)(?!.*\/\.{1,2}$)[\w.-]{1,100}\/[\w.-]{1,100}$/;
const PLAIN = /^[\w.-]+(?:\/[\w.-]+)*$/;
const HASH = /^[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{7,64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

type SendServices = Pick<RuntimeServices, 'db' | 'clock' | 'paths' | 'host'>;

/** The index's base URL, ending in '/'. */
export const indexUrl = (): string => (process.env.AUTARK_LIBRARY_URL?.trim() || LIBRARY_INDEX_URL).replace(/\/*$/, '/');

/** The catalogue: the release asset, or beside the meta when AUTARK_LIBRARY_URL points a test at one base. */
const catalogUrl = (): string => (process.env.AUTARK_LIBRARY_URL?.trim() ? `${indexUrl()}${CATALOG_ASSET}` : LIBRARY_CATALOG_URL);

/** One GET of a public file (a redirect is followed: a release asset lies on objects.githubusercontent.com): its bytes. An
 *  answer over `max` bytes fails as soon as it passes `max`, not after it was all read. */
async function getBytes(url: string, max: number, ms: number): Promise<Buffer> {
  const notAnswered = (error: unknown) => new Error(`GitHub did not answer: ${(error as Error).message}`);
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(ms) });
  } catch (error) {
    throw notAnswered(error);
  }
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  if (Number(response.headers.get('content-length')) > max) { await response.body?.cancel(); throw new Error('the answer is too large'); }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  while (reader) {
    const read = await reader.read().catch((error: unknown) => { throw notAnswered(error); });
    if (read.done) break;
    size += read.value.length;
    if (size > max) { await reader.cancel(); throw new Error('the answer is too large'); }
    chunks.push(read.value);
  }
  return Buffer.concat(chunks);
}

const getText = async (url: string, max: number, ms: number): Promise<string> => (await getBytes(url, max, ms)).toString('utf8');

const plain = (value: string): boolean => PLAIN.test(value) && !value.split('/').some((part) => part === '.' || part === '..');
const textOf = (value: unknown, max: number): string => (typeof value === 'string' ? value.slice(0, max) : '');
const countOf = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);

/** One entry of the catalogue, checked: what builds a URL must be plain, a hash 64 hex; an entry that fails is left out. */
export function rowOf(value: unknown): CatalogRow | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const id = textOf(v.id, 81);
  const repo = textOf(v.repo, 202);
  const path = textOf(v.path, 300);
  const commit = textOf(v.commit, 65);
  const hash = textOf(v.hash, 65);
  if (!ENTRY_ID.test(id) || (v.kind !== 'skill' && v.kind !== 'note') || !HASH.test(hash)) return undefined;
  if (repo && (!REPO.test(repo) || !COMMIT.test(commit) || (path !== '' && !plain(path)))) return undefined;
  const files = Array.isArray(v.files) ? v.files.filter((file): file is string => typeof file === 'string' && file.length <= 300 && plain(file) && !/^skill\.md$/i.test(file)) : [];
  const owner = textOf(v.owner, 64);
  const updated = textOf(v.updated, 10);
  return {
    id, kind: v.kind, name: textOf(v.name, 80) || id, description: textOf(v.description, 1024), license: textOf(v.license, 80), author: textOf(v.author, 120),
    repo, path: repo ? path : '', commit: repo ? commit : '', hash, files, ghStars: countOf(v.ghStars), stars: countOf(v.stars),
    votes: Math.floor(countOf(v.votes)), uses: Math.floor(countOf(v.uses)), updated: DAY.test(updated) ? updated : '', ...(owner ? { owner } : {}),
  };
}

export type CatalogRead = { changed: false } | { changed: true; sha256: string; rows: CatalogRow[] };

/** catalog-meta.json, checked: format 1, the gz's sha256 as 64 hex, its size within MAX_CATALOG_GZ. */
function metaOf(text: string): { sha256: string } {
  let meta: Record<string, unknown> | null;
  try { meta = JSON.parse(text) as typeof meta; } catch { throw new Error(`${CATALOG_META} is no JSON`); }
  const bytes = meta?.bytes;
  if (meta?.v !== 1 || typeof meta.sha256 !== 'string' || !HASH.test(meta.sha256) || typeof bytes !== 'number' || !Number.isInteger(bytes) || bytes <= 0) {
    throw new Error(`${CATALOG_META} is not of format 1`);
  }
  if (bytes > MAX_CATALOG_GZ) throw new Error('the catalogue is too large');
  return { sha256: meta.sha256 };
}

/**
 * The catalogue when it is not the one held: the index's catalog-meta.json, and only when its sha256 is not `held` the asset
 * it names – checked against that sha256, then unpacked. Throws in words when either cannot be read, the asset does not match
 * (it is being replaced: the next try reads it again), is too large, or is not of format 1.
 */
export async function readCatalog(held: string): Promise<CatalogRead> {
  const meta = metaOf(await getText(`${indexUrl()}${CATALOG_META}`, MAX_META, READ_MS));
  if (meta.sha256 === held) return { changed: false };
  const gz = await getBytes(catalogUrl(), MAX_CATALOG_GZ, CATALOG_MS);
  if (createHash('sha256').update(gz).digest('hex') !== meta.sha256) throw new Error('the catalogue does not match its meta (it is being replaced)');
  let json: Buffer;
  try {
    json = gunzipSync(gz, { maxOutputLength: MAX_CATALOG });
  } catch (error) {
    throw new Error((error as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE' ? 'the catalogue is too large' : 'the catalogue is no gzip');
  }
  let file: { v?: unknown; entries?: unknown };
  try { file = JSON.parse(json.toString('utf8')) as typeof file; } catch { throw new Error('the catalogue is no JSON'); }
  if (file?.v !== 1 || !Array.isArray(file.entries)) throw new Error('the catalogue is not of format 1');
  return { changed: true, sha256: meta.sha256, rows: file.entries.flatMap((value) => rowOf(value) ?? []) };
}

/** The raw URL of a file of an entry: its repository at the pinned commit, or the index branch for an entry a team shared. */
export function fileUrl(entry: Pick<CatalogRow, 'id' | 'kind' | 'repo' | 'path' | 'commit'>, file: string): string {
  const parts = (text: string) => text.split('/').filter(Boolean).map(encodeURIComponent);
  return entry.repo
    ? `${GITHUB_RAW}${[...parts(entry.repo), entry.commit, ...parts(entry.path), ...parts(file)].join('/')}`
    : `${indexUrl()}${['shared', entry.kind, ...parts(entry.id), ...parts(file)].join('/')}`;
}

/** One file of an entry as it is at its source (SKILL.md when no file is named). */
export async function readText(entry: Pick<CatalogRow, 'id' | 'kind' | 'repo' | 'path' | 'commit'>, file = 'SKILL.md'): Promise<string> {
  return getText(fileUrl(entry, file), MAX_TEXT, READ_MS);
}

/** sha256 of a SKILL.md as the index hashes it: a BOM dropped, every whitespace run one space (services/library crawl.mjs normalise). */
export const textHash = (text: string): string => createHash('sha256').update(hashForm(text)).digest('hex');

/** An entry's SKILL.md at its commit without hidden characters; refused when it is not the text the index read. */
export async function readSkill(entry: CatalogRow): Promise<{ text: string; removed: number }> {
  const text = await readText(entry);
  if (textHash(text) !== entry.hash) throw new Error(`Entry ${entry.id} changed at its source since the index read it; the next index run brings it back.`);
  return stripInvisible(text);
}

/** What those who used it wrote (the newest five); none for an unrated entry, and none when they cannot be read – an extra. */
export async function readNotes(entry: Pick<CatalogRow, 'id' | 'votes'>): Promise<LibraryNote[]> {
  if (!entry.votes) return [];
  try {
    const list = JSON.parse(await getText(`${indexUrl()}notes/${encodeURIComponent(entry.id)}.json`, MAX_NOTES, READ_MS)) as unknown;
    if (!Array.isArray(list)) return [];
    return list.flatMap((item: Record<string, unknown> | null) => {
      const stars = Number(item?.stars);
      return Number.isInteger(stars) && stars >= 1 && stars <= 5 && typeof item?.note === 'string'
        ? [{ stars, note: item.note.slice(0, 300), day: DAY.test(String(item.day)) ? String(item.day) : '' }] : [];
    }).slice(0, 5);
  } catch {
    return [];
  }
}

type Value = { stringValue: string } | { integerValue: string };
const str = (value: string): Value => ({ stringValue: value });
const int = (value: number): Value => ({ integerValue: String(Math.trunc(value)) });

/** Creates one row of `collection` – create only, `at` the server's time – and throws in words when it was not taken. */
async function create(services: SendServices, collection: 'libsig' | 'libshare', fields: Record<string, Value>, implicit: boolean): Promise<void> {
  const receiver = readReceiver(services);
  if (!receiver) throw new Error('Sending to the public library is not set up in this version.');
  if (implicit && !services.host.app.packaged && !receiver.endpoint) return; // a use is counted only by a packaged build, as the usage count
  const name = `projects/${receiver.project}/databases/(default)/documents/${collection}/${randomUUID()}`;
  const body = JSON.stringify({ writes: [{ update: { name, fields }, currentDocument: { exists: false }, updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }] }] });
  let status: number;
  try {
    status = (await request(fetch, `${documentsUrl(receiver)}:commit?key=${encodeURIComponent(receiver.apiKey)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body }, 0)).status;
  } catch (error) {
    throw new Error(`The public library could not be reached (${(error as Error).message}).`);
  }
  if (status !== 200) throw new Error(`The public library did not take it (HTTP ${status}).`);
}

/** One rating or use as a signed libsig row (a use leaves only a packaged build). */
export async function sendSignal(services: SendServices, row: { t: 'rate' | 'use'; entry: string; stars?: number; note?: string }): Promise<void> {
  const ts = services.clock.now();
  const key = libraryKey(services.db, ts);
  const rated = row.t === 'rate' ? { stars: int(row.stars ?? 0), ...(row.note ? { note: str(row.note) } : {}) } : {};
  const signed = signalText({ t: row.t, entry: row.entry, ...(row.t === 'rate' ? { stars: row.stars, note: row.note } : {}), ts });
  await create(services, 'libsig', { v: int(1), t: str(row.t), entry: str(row.entry), ...rated, pub: str(key.pub), sig: str(key.sign(signed)), ts: int(ts) }, row.t === 'use');
}

/** One share as a signed libshare row; answers the key16 that owns it. */
export async function sendShare(services: SendServices, entry: { kind: LibraryKind; name: string; description: string; body: string }): Promise<{ key16: string }> {
  const ts = services.clock.now();
  const key = libraryKey(services.db, ts);
  const signed = shareText({ ...entry, ts });
  await create(services, 'libshare', { v: int(1), kind: str(entry.kind), name: str(entry.name), description: str(entry.description), body: str(entry.body), pub: str(key.pub), sig: str(key.sign(signed)), ts: int(ts) }, false);
  return { key16: key.key16 };
}
