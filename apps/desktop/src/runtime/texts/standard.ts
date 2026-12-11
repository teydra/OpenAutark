// The standard of each AI text (KI-Texte 02.12.2026): the newest good copy of a text the app knows – the one it ships in
// <resources>/<rel>, or a newer one the feed brought into <data>/feed/<rel> (texts/feed.ts). A feed copy counts while its
// version is higher than the shipped one, it fits this app's version and its bytes still match its sha256; anything else –
// a missing, damaged or older copy – falls back to the shipped text, so a broken feed can never leave a text empty.
// A company's own copy (<data>/<rel>) and an agent's own copy (<data>/agents/<id>/<rel>) stand above the standard; their
// readers (context/templates.ts, security/topics.ts) ask here only for the standard.
// State: kv 'texts-feed' / 'state' (FeedState) – what the feed brought, when it last looked, and since when this company reads
// tasks. prune() removes feed copies an app update made old (the shipped one is as new or newer).
// Owns: the shipped manifest, the choice between shipped and feed copy, the state record. Never: fetches, or reads a company's
// or an agent's own copy.
//
// Off until signed (Felix #404, 05.12.2026): the feed's texts.json only names sha256 sums from the same unsigned source as the
// texts, so whoever can write to GitHub main could change every installation's prompts, security agreements, skills and the
// Manager's tasks. Until the feed carries a signature this app checks, FEED_TEXTS_APPLY is false and is the one switch every
// reader asks: no look at the feed (texts/service.ts, texts/feed.ts), the shipped text is the standard (read() below), the
// feed's skill folder is not read (skills/service.ts) and no task from the feed is given (texts/tasks.ts). Copies an earlier
// version already brought stay in <data>/feed with their state, untouched – prune() deletes nothing while the switch is off.
// A company's or an agent's own copy is not the feed's and stands as before.

import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { Logger } from '../contracts.ts';
import type { KvRepo } from '../store/kv.ts';
import { EMPTY_MANIFEST, fitsApp, isTextPath, MANIFEST_FILE, MAX_TEXT_BYTES, parseManifest, sha256, type Manifest, type TaskEntry, type TextEntry } from './manifest.ts';

/** Whether texts from the feed may be fetched and applied – false until the feed is signed (see the header). */
export const FEED_TEXTS_APPLY: boolean = false;
/** Why the feed is off, for Settings › AI and for a call that would look at it – a state, not a failed look (3.1.234: it read
 *  as "The last check did not work" with nothing to do); only an app update turns it on. */
export const FEED_OFF = 'The app\'s own AI texts are in use. Updates from GitHub stay off until they are signed – an app update turns them on, nothing to do here.';

export const FEED_DIR = 'feed';
export const FEED_NS = 'texts-feed';
const STATE_KEY = 'state';

/** What the feed brought and when it looked (kv 'texts-feed' / 'state'). */
export interface FeedState {
  /** Texts taken from the feed: path → its entry (newer than the shipped text when taken). */
  texts: Record<string, TextEntry>;
  /** Tasks taken from the feed: path → its entry; their files lie in <data>/feed/tasks/. */
  tasks: Record<string, TaskEntry>;
  /** The last look at the feed, the last good one, and why the last one failed. */
  checkedAt?: number;
  okAt?: number;
  error?: string;
  /** The day this company began reading tasks (YYYY-MM-DD): an older task is never given here. */
  since?: string;
}

export interface StandardText {
  text: string;
  /** The text's version (0: the app ships it without a manifest entry). */
  v: number;
  from: 'app' | 'feed';
}

export interface StandardsDeps {
  resources: string;
  data: string;
  /** This app's version (host.app.version). */
  app: string;
  kv: Pick<KvRepo, 'get' | 'set'>;
  now: () => number;
  log?: Pick<Logger, 'warn' | 'info'>;
}

/** Reads a file's bytes when it is no larger than a text may be (undefined: missing, too large or unreadable). */
function bytesOf(file: string): Buffer | undefined {
  try {
    const bytes = readFileSync(file);
    return bytes.length <= MAX_TEXT_BYTES ? bytes : undefined;
  } catch { return undefined; }
}

/** UTF-8 text without a byte order mark and with LF line ends. */
export const decode = (bytes: Buffer): string => bytes.toString('utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n');

export class Standards {
  private readonly deps: StandardsDeps;
  private shipped?: Manifest;
  private readonly cache = new Map<string, StandardText | null>();

  constructor(deps: StandardsDeps) {
    this.deps = deps;
  }

  /** The manifest the app ships (read once; an install without one counts every text as version 0). */
  manifest(): Manifest {
    if (!this.shipped) {
      try {
        this.shipped = parseManifest(JSON.parse(readFileSync(path.join(this.deps.resources, MANIFEST_FILE), 'utf8'))) ?? EMPTY_MANIFEST;
      } catch (error) {
        if ((error as { code?: string }).code !== 'ENOENT') this.deps.log?.warn('text manifest unreadable', { error: String(error) });
        this.shipped = EMPTY_MANIFEST;
      }
    }
    return this.shipped;
  }

  state(): FeedState {
    try {
      const stored = this.deps.kv.get<FeedState>(FEED_NS, STATE_KEY);
      if (stored && typeof stored === 'object') return { ...stored, texts: stored.texts ?? {}, tasks: stored.tasks ?? {} };
    } catch { /* a fresh state */ }
    return { texts: {}, tasks: {} };
  }

  saveState(state: FeedState): void {
    this.deps.kv.set(FEED_NS, STATE_KEY, state, this.deps.now());
  }

  /** Where the feed keeps its copy of `rel`. */
  feedFile(rel: string): string {
    return path.join(this.deps.data, FEED_DIR, ...rel.split('/'));
  }

  /** The version a text has here now: the higher of the shipped one and a usable feed copy. */
  version(rel: string): number {
    return this.get(rel)?.v ?? this.manifest().texts[rel]?.v ?? 0;
  }

  /** The text's standard (undefined when neither the app nor the feed has it). */
  get(rel: string): StandardText | undefined {
    if (!isTextPath(rel)) return undefined;
    if (!this.cache.has(rel)) this.cache.set(rel, this.read(rel) ?? null);
    return this.cache.get(rel) ?? undefined;
  }

  /** Forgets what was read (after the feed brought texts, or an app update). */
  invalidate(): void {
    this.cache.clear();
  }

  /**
   * Removes the feed copies the app's own texts caught up with (an update shipped them as new or newer), those this app
   * version is not written for any more and those whose bytes no longer match; returns their paths.
   */
  prune(): string[] {
    if (!FEED_TEXTS_APPLY) return []; // off until signed: what an earlier version brought stays as it lies
    const state = this.state();
    const gone: string[] = [];
    for (const [rel, entry] of Object.entries(state.texts)) {
      const bytes = bytesOf(this.feedFile(rel)); // a damaged copy goes too (skills are read from the folder as they lie)
      if (entry.v > (this.manifest().texts[rel]?.v ?? 0) && fitsApp(entry, this.deps.app) && bytes && sha256(bytes) === entry.sha256) continue;
      delete state.texts[rel];
      try { rmSync(this.feedFile(rel), { force: true }); } catch { /* the state no longer names it */ }
      gone.push(rel);
    }
    if (gone.length) {
      this.saveState(state);
      this.invalidate();
      this.deps.log?.info('feed texts the app caught up with removed', { texts: gone.length });
    }
    return gone;
  }

  private read(rel: string): StandardText | undefined {
    const shippedEntry = this.manifest().texts[rel];
    const fed = FEED_TEXTS_APPLY ? this.state().texts[rel] : undefined; // off until signed: a feed copy is never read
    if (fed && fed.v > (shippedEntry?.v ?? 0) && fitsApp(fed, this.deps.app)) {
      const bytes = bytesOf(this.feedFile(rel));
      if (bytes && sha256(bytes) === fed.sha256) return { text: decode(bytes), v: fed.v, from: 'feed' };
      this.deps.log?.warn('feed text not usable, the app\'s own stands', { text: rel });
    }
    const bytes = bytesOf(path.join(this.deps.resources, ...rel.split('/')));
    return bytes ? { text: decode(bytes), v: shippedEntry?.v ?? 0, from: 'app' } : undefined;
  }
}
