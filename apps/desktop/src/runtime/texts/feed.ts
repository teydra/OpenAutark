// The text feed (KI-Texte 02.12.2026, owner: "diese Dateien auf GitHub … dann werden diese Texte geladen von dort
// automatisch durch die App … ein leichter Fallback, wenn Git nicht connected ist oder das gelöscht wird"): one GET of
// feed.json on the branch `texts-feed` – the manifest of the texts on GitHub main with a signature over it (texts/signature.ts;
// scripts/texts-feed.mjs release publishes it from the maker's signing PC) – then one GET per text that is newer there than
// here and fits this app, and per task. Nothing of feed.json counts before its signature holds, and one with a lower serial
// than the one here – or than the one this app was built with, for an app that holds none yet – is refused, so an old signed
// manifest put back brings nothing back. A security text in it is passed over (manifest.ts feedCarries). A text's file is named by its sha256
// and counts only when its bytes match it; it is written into <data>/feed/texts (kept on this device, never synced – each
// device reads the feed itself) and recorded in the feed state. Anything else – no network, an odd answer, a deleted file, a
// wrong sum – is logged and skipped: what is here stays in use. A text the signed manifest no longer names is taken back: the
// app's own stands again. One whose new version does not fit this app keeps the last version that did.
// Owns: the URLs, the downloads and their checks, the state's texts, tasks and signature.
// Never: decides when to look (texts/service.ts), reads a company's own texts, or sends anything about this company.

import type { Logger } from '../contracts.ts';
import { writeWhole } from './feed-skills.ts';
import { feedCarries, MAX_MANIFEST_BYTES, MAX_TEXT_BYTES, parseManifest, sha256, type Manifest, type TaskEntry, type TextEntry } from './manifest.ts';
import { openFeed, SIGNED_FILE } from './signature.ts';
import { FEED_OFF, type Held, type Standards, type StandardText } from './standard.ts';

/** The feed: the branch the signed manifest and its texts are published to (public). */
export const FEED_URL = 'https://raw.githubusercontent.com/teydra/OpenAutark/texts-feed/';
const TIMEOUT_MS = 15_000;
const AT_ONCE = 6;

export type FeedFetch = (url: string, init: { signal: AbortSignal; headers: Record<string, string> }) => Promise<Pick<Response, 'ok' | 'status' | 'body'>>;

export interface FeedDeps {
  standards: Standards;
  log: Pick<Logger, 'warn' | 'info'>;
  /** The GET; tests pass their own. */
  fetch?: FeedFetch;
  /** The feed's base URL (tests). */
  url?: string;
}

/** A text whose standard changed with this pull: what it was and what it is now (undefined: only the feed had it, and took it back). */
export interface ChangedText { rel: string; before: StandardText | undefined; after: StandardText | undefined }

export interface PullResult {
  changed: ChangedText[];
  /** Paths of the tasks this pull brought (tasks/…). */
  tasks: string[];
}

/** GitHub has no signed file: nothing was published yet – or, once one was read here, it is gone (texts/service.ts tells the two apart). */
export class NoFeedYet extends Error {}

/** An answer's bytes; what is larger than `max` is not read to its end. */
async function bytesOf(body: Response['body'], max: number): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of body ?? []) { // leaving the loop ends the download
    size += part.byteLength;
    if (size > max) throw new Error('answer too large');
    parts.push(part);
  }
  return Buffer.concat(parts);
}

async function get(deps: FeedDeps, rel: string, max: number): Promise<Buffer> {
  // The feed's one GET – off without a trusted key (texts/standard.ts), whoever calls: pullFeed fails at the manifest, nothing is written.
  if (!deps.standards.on) throw new Error(FEED_OFF);
  const fetcher = deps.fetch ?? ((url, init) => fetch(url, init));
  const response = await fetcher(`${deps.url ?? FEED_URL}${rel}`, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'Cache-Control': 'no-cache' } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return bytesOf(response.body, max);
}

/** The signed manifest on GitHub and the id of the key that signed it (throws when it cannot be read or no trusted key signed it). */
export async function remoteManifest(deps: FeedDeps): Promise<{ manifest: Manifest & { serial: number }; key: string }> {
  // the manifest's base64 and the signature around it: half as much again
  const bytes = await get(deps, SIGNED_FILE, MAX_MANIFEST_BYTES * 1.5).catch((error: unknown) => {
    throw error instanceof Error && error.message === 'HTTP 404' ? new NoFeedYet('no signed texts on GitHub yet (HTTP 404)') : error;
  });
  const { payload, key } = openFeed(bytes, deps.standards.keys);
  const manifest = parseManifest(JSON.parse(payload.toString('utf8')));
  if (!manifest?.serial) throw new Error('the signed file holds no text manifest of format 1 with a serial');
  return { manifest: manifest as Manifest & { serial: number }, key };
}

type Wanted = { kind: 'texts' | 'tasks'; rel: string; entry: TextEntry };

/** Downloads each text (a few at a time) and writes it; returns those that are here now. */
async function download(deps: FeedDeps, wanted: readonly Wanted[]): Promise<Wanted[]> {
  const here: Wanted[] = [];
  const queue = [...wanted];
  const worker = async (): Promise<void> => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      try {
        if (!deps.standards.copy(item.entry)) {
          const bytes = await get(deps, `texts/${item.entry.sha256}.md`, MAX_TEXT_BYTES);
          if (sha256(bytes) !== item.entry.sha256) throw new Error('its bytes do not match the manifest');
          writeWhole(deps.standards.feedFile(item.entry), bytes);
        }
        here.push(item);
      } catch (error) {
        deps.log.warn('feed text skipped', { text: item.rel, error: error instanceof Error ? error.message : String(error) });
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return here;
}

/**
 * One look at the feed: what is held becomes what the signed manifest names, as far as it is newer than the app's own, fits
 * this app and could be had whole. Throws only when the manifest itself cannot be had or is not to be trusted – then nothing
 * here changed; a text that fails is skipped and logged.
 */
export async function pullFeed(deps: FeedDeps): Promise<PullResult> {
  const { standards } = deps;
  const { manifest, key } = await remoteManifest(deps);
  const held = standards.held();
  if (manifest.serial < Math.max(standards.floor, held.signed?.serial ?? 0)) throw new Error('the signed texts on GitHub are older than the ones here – nothing taken');
  const next: Required<Held> = { texts: {}, tasks: {}, signed: { serial: manifest.serial, key } };
  const put = ({ kind, rel, entry }: Wanted): void => { if (kind === 'tasks') next.tasks[rel] = entry as TaskEntry; else next.texts[rel] = entry; };
  const wanted: Wanted[] = [];
  for (const kind of ['texts', 'tasks'] as const) {
    for (const [rel, entry] of Object.entries(manifest[kind])) {
      if (!feedCarries(rel)) continue;
      if (entry.v <= (standards.manifest()[kind][rel]?.v ?? 0)) continue; // the app's own is as new
      const here = held[kind][rel];
      // the version here stands until the new one is – not one another key signed, which may be taken out of the app
      if (here && (here.sha256 === entry.sha256 || held.signed?.key === key)) put({ kind, rel, entry: here });
      if (standards.fits(rel, entry)) wanted.push({ kind, rel, entry });
    }
  }
  const rels = [...new Set([...Object.keys(held.texts), ...Object.keys(manifest.texts)])];
  const before = new Map(rels.map((rel) => [rel, standards.get(rel)]));
  const taken = await download(deps, wanted);
  for (const item of taken) put(item);
  standards.saveState({ ...standards.state(), ...next }); // read anew: `since` may have been set while the texts came
  standards.settle();
  const changed = rels.map((rel) => ({ rel, before: before.get(rel), after: standards.get(rel) })).filter((item) => item.after?.text !== item.before?.text);
  const tasks = taken.filter((item) => item.kind === 'tasks' && held.tasks[item.rel]?.sha256 !== item.entry.sha256).map((item) => item.rel);
  if (changed.length || tasks.length) deps.log.info('feed texts taken', { serial: manifest.serial, texts: changed.map((item) => `${item.rel}@${item.after?.v ?? 'gone'}`), tasks });
  return { changed, tasks };
}
