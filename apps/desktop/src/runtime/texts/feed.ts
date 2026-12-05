// The text feed (KI-Texte 02.12.2026, owner: "diese Dateien auf GitHub … dann werden diese Texte geladen von dort
// automatisch durch die App … ein leichter Fallback, wenn Git nicht connected ist oder das gelöscht wird"): one GET of
// texts.json on GitHub main – the same manifest the app ships (texts/manifest.ts) – and its detached signature texts.json.sig, then one GET per text that is newer
// there than here. GitHub is not trusted by itself (texts/trust.ts): the manifest's exact bytes must carry an Ed25519 signature of a key pinned in the app, checked before the manifest is parsed;
// its sequence must not be lower than the watermark of what this app shipped or accepted (also after a restart) nor equal with another digest; the watermark is stored before any text is taken, and the same signed manifest is accepted again to finish a look that stopped half way. With no key pinned nothing is taken.
// A text counts only when ALL of this holds: its path is one the shipped manifest already knows and the
// feed may bring (standard.ts FEED_TEXTS: an explicit list: skills and one work-style fragment, no full prompts, security texts or tasks), its version is higher than
// the one in use, it is written for this app's version, its answer is a plain 200 from the feed's own address (no redirect),
// it stays inside the byte limits, it is valid UTF-8 and its sha256 matches the manifest's.
// Its bytes (normalised: no byte order mark, LF line ends) are put immutably under their own sum in <data>/feed/objects/
// (standard.ts) and only then named in the feed state – a state that could not be stored leaves the state before it, and so
// the last good texts, in force. The cache is bounded (standard.ts FEED_CACHE_LIMITS): when a new object does not fit, only unused
// own objects are removed (Standards.reclaim), and when that is not enough the look takes nothing more ("feed cache is full").
// Every request ends at its own deadline whatever an injected fetch or stream does, and every byte that arrives is charged to the
// look – also those of an answer that is refused or cut.
// Anything else – no network, an odd answer, a deleted file, a wrong sum – is logged (path, version, sum, plain reason; never
// a text's content) and skipped: what is here stays in use.
// Budget of one look: FEED_LIMITS (bytes of one answer, bytes and number of texts, seconds in all); what does not fit waits
// for the next look.
// Owns: the URLs, the bounded downloads and their checks, the writes of the objects and of the state's texts.
// Never: decides when to look (texts/service.ts), reads a company's own texts, follows a redirect, or sends anything about this company.

import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Logger } from '../contracts.ts';
import { digestOf, checkReplay, FEED_KEYS, MAX_SIGNATURE_BYTES, SIGNATURE_FILE, verifyManifest, type FeedKey } from './trust.ts';
import { fitsApp, MANIFEST_FILE, MAX_MANIFEST_BYTES, MAX_TEXT_BYTES, parseManifest, sha256, type Manifest, type TextEntry } from './manifest.ts';
import { strictText, type FeedState, type Standards, type StandardText } from './standard.ts';

/** The feed: the resources folder of the app on GitHub main (public), where texts.json and every text lie. */
import { parseWorkStyle, WORK_STYLE_PATH } from './work-style.ts';

export const FEED_URL = 'https://raw.githubusercontent.com/teydra/OpenAutark/main/apps/desktop/resources/';

export const FEED_LIMITS = {
  /** One request. */
  requestMs: 15_000,
  /** All requests of one look, the manifest included. */
  totalMs: 45_000,
  /** All bytes of one look, the manifest included. */
  totalBytes: 1024 * 1024,
  /** Texts one look takes at most. */
  texts: 24,
};

export interface FeedResponse {
  ok: boolean;
  status: number;
  /** Where the answer came from (when the fetch tells): it must be the requested address. */
  url?: string;
  redirected?: boolean;
  headers?: { get(name: string): string | null };
  body?: ReadableStream<Uint8Array> | null;
}

export type FeedFetch = (url: string, init: { signal: AbortSignal; headers: Record<string, string>; redirect: 'error' }) => Promise<FeedResponse>;

export interface FeedDeps {
  standards: Standards;
  app: string;
  now: () => number;
  log: Pick<Logger, 'warn' | 'info'>;
  /** The GET; tests pass their own. */
  fetch?: FeedFetch;
  /** The public keys that may sign the manifest (default: the app's pinned FEED_KEYS – none until the owner pins one; tests pass their own). */
  keys?: readonly FeedKey[];
  /** The feed's base URL (tests; https only). */
  url?: string;
  /** Smaller limits (tests). */
  limits?: Partial<typeof FEED_LIMITS>;
  /** Ends the look at once (the service's stop): the request in flight is aborted and not waited for. */
  signal?: AbortSignal;
}

/** A text whose standard changed with this pull: what it was and what it is now. */
export interface ChangedText { rel: string; before: StandardText | undefined; after: StandardText }

export interface PullResult {
  changed: ChangedText[];
  /** Paths of the tasks this pull brought (tasks/…): none yet, the feed does not take tasks in this round. */
  tasks: string[];
}

/** What one look has spent so far. */
interface Budget { startedAt: number; bytes: number; limits: typeof FEED_LIMITS }

/** A reason fit for the log: one short line, no content of an answer. */
function reasonOf(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/\s+/g, ' ').slice(0, 160);
}

function baseOf(deps: FeedDeps): URL {
  const base = new URL(deps.url ?? FEED_URL);
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash || !base.pathname.endsWith('/')) throw new Error('the feed address is not a plain https folder');
  return base;
}

/**
 * Reads a stream up to `max` bytes (throws at the first byte above). Every byte that arrives is charged to the look
 * (`spend`), whether the answer is taken or not, and the read ends with `ended` (a timeout or stop) even when the stream
 * never answers. A stream that does not cooperate with cancel() is let go of, never waited for.
 */
async function readLimited(stream: ReadableStream<Uint8Array>, max: number, ended: Promise<never>, spend: (bytes: number) => void): Promise<Buffer> {
  const reader = stream.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), ended]);
      if (done) break;
      spend(value.byteLength);
      size += value.byteLength;
      if (size > max) throw new Error('answer too large');
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
  } catch (error) {
    void Promise.resolve().then(() => reader.cancel()).catch(() => undefined); // not awaited: a stream that ignores cancel must not hold the look
    throw error;
  }
  return Buffer.concat(chunks, size);
}

async function get(deps: FeedDeps, budget: Budget, rel: string, max: number): Promise<Buffer> {
  const left = budget.limits.totalMs - (deps.now() - budget.startedAt);
  if (left <= 0) throw new Error('time budget of this look is spent');
  const room = budget.limits.totalBytes - budget.bytes;
  if (room <= 0) throw new Error('byte budget of this look is spent');
  if (deps.signal?.aborted) throw new Error('stopped');
  const url = new URL(rel, baseOf(deps));
  const base = baseOf(deps);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) throw new Error('unexpected address');
  const fetcher = deps.fetch ?? ((address, init) => fetch(address, init));
  // One deadline for the whole request – the fetch, the headers and the body. It aborts the signal the fetch gets AND ends our wait, so
  // an injected fetch or stream that ignores the signal cannot hold the look longer than the timeout (or a stop of the service).
  const controller = new AbortController();
  const { signal } = controller;
  let fail: (error: Error) => void = () => undefined;
  const ended = new Promise<never>((_, reject) => { fail = reject; });
  ended.catch(() => undefined);
  const timer = setTimeout(() => { fail(new Error('timed out')); controller.abort(); }, Math.max(1, Math.min(budget.limits.requestMs, left)));
  const stop = () => { fail(new Error('stopped')); controller.abort(); };
  deps.signal?.addEventListener('abort', stop, { once: true });
  try {
    const request = Promise.resolve().then(() => fetcher(url.href, { signal, headers: { 'Cache-Control': 'no-cache' }, redirect: 'error' }));
    request.catch(() => undefined); // a late answer or failure after the deadline is nobody's
    const response = await Promise.race([request, ended]);
    if (response.redirected || (response.url && response.url !== url.href)) throw new Error('redirected');
    if (response.status !== 200 || !response.ok) throw new Error(`HTTP ${response.status}`);
    if (!response.body) throw new Error('no body');
    const cap = Math.min(max, room);
    const tooLarge = () => new Error(room < max ? 'byte budget of this look is spent' : 'answer too large'); // over the budget, not over the answer's own limit
    const declared = Number(response.headers?.get('content-length'));
    if (Number.isFinite(declared) && declared > cap) { void Promise.resolve().then(() => response.body!.cancel()).catch(() => undefined); throw tooLarge(); }
    try {
      return await readLimited(response.body, cap, ended, (bytes) => { budget.bytes += bytes; }); // charged as it arrives: a failed or cut answer counts too
    } catch (error) {
      throw error instanceof Error && error.message === 'answer too large' ? tooLarge() : error;
    }
  } finally {
    clearTimeout(timer);
    deps.signal?.removeEventListener('abort', stop);
  }
}

let counter = 0;

/** Puts `text` under its sum when no good object lies there; the old file is never replaced by anything but the same bytes. */
function putObject(standards: Standards, sha: string, text: string, fresh: ReadonlySet<string>): void {
  if (standards.objectBytes(sha)) return;
  const file = standards.objectFile(sha);
  if (!file) throw new Error('not a sha256');
  const size = Buffer.byteLength(text, 'utf8');
  if (!standards.hasRoomFor(sha, size)) {
    standards.reclaim(fresh); // only unused own objects, never what this look just wrote
    if (!standards.hasRoomFor(sha, size)) throw new Error('feed cache is full');
  }
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${counter++}.part`;
  try {
    writeFileSync(temp, text, 'utf8');
    renameSync(temp, file);
  } catch (error) {
    if (!standards.objectBytes(sha)) throw error; // a racing writer may have put the same bytes there
  } finally {
    rmSync(temp, { force: true }); // our own temp file
  }
}

/** The remote manifest once its signature held and its sequence passed the replay rule. */
export interface SignedManifest {
  manifest: Manifest;
  sequence: number;
  /** sha256 of the manifest's exact bytes. */
  digest: string;
  /** The pinned key that signed it. */
  keyId: string;
}

/**
 * The remote manifest, trusted (throws when it cannot be had, is not signed by a pinned key, is older than one already seen or
 * is not of our format). The signature is checked over the exact bytes BEFORE they are decoded or parsed; nothing is stored here.
 */
export async function signedManifest(deps: FeedDeps, budget?: Budget): Promise<SignedManifest> {
  const spent = budget ?? { startedAt: deps.now(), bytes: 0, limits: { ...FEED_LIMITS, ...deps.limits } };
  const bytes = await get(deps, spent, MANIFEST_FILE, MAX_MANIFEST_BYTES).catch((error: unknown) => {
    throw error instanceof Error && error.message === 'HTTP 404' ? new Error('no text manifest on GitHub main yet (HTTP 404)') : error;
  });
  const signature = await get(deps, spent, SIGNATURE_FILE, MAX_SIGNATURE_BYTES).catch((error: unknown) => {
    throw error instanceof Error && error.message === 'HTTP 404' ? new Error('the text manifest is not signed (no signature file, HTTP 404)') : error;
  });
  const keyId = verifyManifest(bytes, signature, deps.keys ?? FEED_KEYS);
  const text = strictText(bytes);
  if (text === undefined) throw new Error('the manifest is not valid UTF-8');
  let json: unknown;
  try { json = JSON.parse(text.replace(/^﻿/, '')); } catch { throw new Error('the manifest is not valid JSON'); }
  const manifest = parseManifest(json);
  if (!manifest) throw new Error('not a text manifest of format 1');
  const digest = digestOf(bytes);
  checkReplay({ sequence: manifest.sequence ?? 0, digest }, deps.standards.watermark());
  return { manifest, sequence: manifest.sequence!, digest, keyId };
}

/** The remote manifest (see signedManifest). */
export async function remoteManifest(deps: FeedDeps, budget?: Budget): Promise<Manifest> {
  return (await signedManifest(deps, budget)).manifest;
}

/** The remote texts to fetch: known to the shipped manifest, feedable, higher in version, written for this app. */
function wanted(deps: FeedDeps, manifest: Manifest): Array<[string, TextEntry]> {
  const { standards } = deps;
  const shipped = standards.manifest().texts;
  const lower = new Map<string, number>();
  for (const rel of Object.keys(manifest.texts)) lower.set(rel.toLowerCase(), (lower.get(rel.toLowerCase()) ?? 0) + 1);
  return Object.entries(manifest.texts)
    .filter(([rel, entry]) => {
      if (!Object.hasOwn(shipped, rel) || !standards.feedPath(rel)) return false; // a path the release did not name is no feed path
      if ((lower.get(rel.toLowerCase()) ?? 0) > 1) { deps.log.warn('feed text skipped', { text: rel, error: 'two paths differ only in case' }); return false; }
      if (!fitsApp(entry, deps.app)) return false;
      return entry.v > standards.version(rel); // a damaged copy reads as the app's version, so it is fetched again
    })
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * One look at the feed: takes every text newer there than here (and written for this app) whose bytes match and are valid.
 * Throws when the manifest itself cannot be had or the state cannot be stored; a text that fails is skipped and logged.
 */
export async function pullFeed(deps: FeedDeps): Promise<PullResult> {
  const { standards } = deps;
  const budget: Budget = { startedAt: deps.now(), bytes: 0, limits: { ...FEED_LIMITS, ...deps.limits } };
  const signed = await signedManifest(deps, budget);
  const { manifest } = signed;
  // The watermark is stored BEFORE anything is taken: an older manifest can never come in after this one, also after a restart. The same
  // signed manifest passes the replay rule again, so a look that stops half way (budget, a failed text, a full cache) is finished by the next.
  try {
    standards.saveWatermark({ sequence: signed.sequence, digest: signed.digest });
  } catch (error) {
    throw new Error(`feed watermark not stored: ${reasonOf(error)}`);
  }
  const newer = wanted(deps, manifest);
  if (newer.length > budget.limits.texts) deps.log.warn('feed texts left for the next look', { texts: newer.length - budget.limits.texts });
  const taken: Array<{ rel: string; entry: TextEntry }> = [];
  const fresh = new Set<string>();
  for (const [rel, entry] of newer.slice(0, budget.limits.texts)) {
    try {
      const bytes = await get(deps, budget, rel, MAX_TEXT_BYTES);
      const text = strictText(bytes);
      if (text === undefined) throw new Error('its bytes are not valid UTF-8 text');
      if (!text.trim()) throw new Error('it is empty');
      if (rel === WORK_STYLE_PATH && !parseWorkStyle(text)) throw new Error('invalid work-style format');
      if (sha256(bytes) !== entry.sha256) throw new Error('its bytes do not match the manifest');
      putObject(standards, entry.sha256, text.replace(/^﻿/, '').replace(/\r\n?/g, '\n'), fresh);
      fresh.add(entry.sha256);
      taken.push({ rel, entry });
    } catch (error) {
      deps.log.warn('feed text skipped', { text: rel, v: entry.v, sha256: entry.sha256, error: reasonOf(error) });
      if (/budget|stopped|cache is full/.test(reasonOf(error))) break; // the rest waits for the next look (a full cache or a stop ends this one)
    }
  }
  if (!taken.length) return { changed: [], tasks: [] };
  const before = new Map<string, StandardText | undefined>(taken.map(({ rel }) => [rel, standards.get(rel)] as const));
  const state: FeedState = standards.state(); // a copy: the stored one changes only when saveState succeeds
  for (const { rel, entry } of taken) state.texts[rel] = entry;
  try {
    standards.saveState(state);
  } catch (error) {
    deps.log.warn('feed state not stored, the last good state stands', { texts: taken.map(({ rel, entry }) => `${rel}@${entry.v}:${entry.sha256}`), error: reasonOf(error) });
    throw new Error(`feed state not stored: ${reasonOf(error)}`);
  }
  standards.invalidate();
  const changed: ChangedText[] = [];
  for (const { rel } of taken) {
    const after = standards.get(rel);
    const was = before.get(rel);
    if (after && after.from === 'feed' && after.text !== was?.text) changed.push({ rel, before: was, after });
  }
  if (changed.length) deps.log.info('feed texts taken', { texts: changed.map((item) => `${item.rel}@${item.after.v}:${state.texts[item.rel]!.sha256}`) });
  return { changed, tasks: [] };
}
