// The text feed (KI-Texte 02.12.2026, owner: "diese Dateien auf GitHub … dann werden diese Texte geladen von dort
// automatisch durch die App … ein leichter Fallback, wenn Git nicht connected ist oder das gelöscht wird"): one GET of
// texts.json on GitHub main – the same manifest the app ships (texts/manifest.ts) – then one GET per text that is newer
// there than here and written for this app version, and per task not seen yet. A file counts only when its bytes match the
// manifest's sha256; it is written into <data>/feed/<rel> (kept on this device, never synced – each device reads the feed
// itself) and recorded in the feed state. Anything else – no network, an odd answer, a deleted file, a wrong sum – is
// logged and skipped: what is here stays in use.
// Owns: the URLs, the downloads and their checks, the writes into <data>/feed and the state's texts and tasks.
// Never: decides when to look (texts/service.ts), reads a company's own texts, or sends anything about this company.

import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Logger } from '../contracts.ts';
import { fitsApp, MANIFEST_FILE, MAX_MANIFEST_BYTES, MAX_TEXT_BYTES, parseManifest, sha256, type Manifest } from './manifest.ts';
import { FEED_OFF, FEED_TEXTS_APPLY, type FeedState, type Standards, type StandardText } from './standard.ts';

/** The feed: the resources folder of the app on GitHub main (public), where texts.json and every text lie. */
export const FEED_URL = 'https://raw.githubusercontent.com/teydra/OpenAutark/main/apps/desktop/resources/';
const TIMEOUT_MS = 15_000;

export type FeedFetch = (url: string, init: { signal: AbortSignal; headers: Record<string, string> }) => Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }>;

export interface FeedDeps {
  standards: Standards;
  app: string;
  now: () => number;
  log: Pick<Logger, 'warn' | 'info'>;
  /** The GET; tests pass their own. */
  fetch?: FeedFetch;
  /** The feed's base URL (tests). */
  url?: string;
}

/** A text whose standard changed with this pull: what it was and what it is now. */
export interface ChangedText { rel: string; before: StandardText | undefined; after: StandardText }

export interface PullResult {
  changed: ChangedText[];
  /** Paths of the tasks this pull brought (tasks/…). */
  tasks: string[];
}

async function get(deps: FeedDeps, rel: string, max: number): Promise<Buffer> {
  // The feed's one GET – off until signed (texts/standard.ts), whoever calls: pullFeed fails at the manifest, nothing is written.
  if (!FEED_TEXTS_APPLY) throw new Error(FEED_OFF);
  const fetcher = deps.fetch ?? ((url, init) => fetch(url, init));
  const response = await fetcher(`${deps.url ?? FEED_URL}${rel}`, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'Cache-Control': 'no-cache' } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > max) throw new Error('answer too large');
  return bytes;
}

/** Writes bytes so a reader sees the old file or the new one, never a part. */
function writeBytes(file: string, bytes: Buffer): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.part`;
  try {
    writeFileSync(temp, bytes);
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

/** The remote manifest (throws when it cannot be read or is not of our format). */
export async function remoteManifest(deps: FeedDeps): Promise<Manifest> {
  const bytes = await get(deps, MANIFEST_FILE, MAX_MANIFEST_BYTES).catch((error: unknown) => {
    throw error instanceof Error && error.message === 'HTTP 404' ? new Error('no text manifest on GitHub main yet (HTTP 404)') : error;
  });
  const manifest = parseManifest(JSON.parse(bytes.toString('utf8')));
  if (!manifest) throw new Error('not a text manifest of format 1');
  return manifest;
}

/**
 * One look at the feed: takes every text newer there than here (and written for this app), and every task not seen yet,
 * whose bytes match. Throws only when the manifest itself cannot be had; a file that fails is skipped and logged.
 */
export async function pullFeed(deps: FeedDeps): Promise<PullResult> {
  const { standards } = deps;
  const manifest = await remoteManifest(deps);
  const taken: Array<{ rel: string; bytes: Buffer }> = [];
  const state: FeedState = standards.state();
  const newer: Array<[string, Manifest['texts'][string]]> = Object.entries(manifest.texts)
    .filter(([rel, entry]) => entry.v > standards.version(rel) && fitsApp(entry, deps.app)); // a damaged copy reads as the app's version, so it is fetched again
  const tasks = Object.entries(manifest.tasks).filter(([rel, entry]) => entry.v > (state.tasks[rel]?.v ?? 0));
  for (const [rel, entry] of [...newer, ...tasks]) {
    try {
      const bytes = await get(deps, rel, MAX_TEXT_BYTES);
      if (sha256(bytes) !== entry.sha256) throw new Error('its bytes do not match the manifest');
      taken.push({ rel, bytes });
    } catch (error) {
      deps.log.warn('feed text skipped', { text: rel, error: error instanceof Error ? error.message : String(error) });
    }
  }
  const before = new Map(newer.map(([rel]) => [rel, standards.get(rel)]));
  const brought: string[] = [];
  for (const { rel, bytes } of taken) {
    try {
      writeBytes(standards.feedFile(rel), bytes);
      if (rel.startsWith('tasks/')) { state.tasks[rel] = manifest.tasks[rel]!; brought.push(rel); } else state.texts[rel] = manifest.texts[rel]!;
    } catch (error) {
      deps.log.warn('feed text not stored', { text: rel, error: String(error) });
    }
  }
  standards.saveState(state);
  standards.invalidate();
  const changed: ChangedText[] = [];
  for (const [rel] of newer) {
    const after = standards.get(rel);
    const was = before.get(rel);
    if (after && after.text !== was?.text) changed.push({ rel, before: was, after });
  }
  if (changed.length || brought.length) deps.log.info('feed texts taken', { texts: changed.map((item) => `${item.rel}@${item.after.v}`), tasks: brought });
  return { changed, tasks: brought };
}
