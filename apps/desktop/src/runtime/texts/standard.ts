// The standard of each AI text (KI-Texte 02.12.2026): the newest good copy of a text the app knows – the one it ships in
// <resources>/<rel>, or a newer one the signed feed brought (texts/feed.ts). A feed copy counts while its version is higher
// than the shipped one, it fits this app (fits() below) and its bytes still match its sha256; anything else – a missing,
// damaged or older copy – falls back to the shipped text, so a broken feed can never leave a text empty.
// A company's own copy (<data>/<rel>) and an agent's own copy (<data>/agents/<id>/<rel>) stand above the standard; their
// readers (context/templates.ts, security/topics.ts) ask here only for the standard.
// State: kv 'texts-feed' / 'state' (FeedState) – what the feed brought and under which signature, when it last looked, and
// since when this company reads tasks. Files: <data>/feed/texts/<sha256>.md, one per text version, so the copy in use stays
// whole until the next one is here; <data>/feed/skills/<name>/ – each built-in skill the feed changed as a whole folder
// (texts/feed-skills.ts), which the skill library reads. settle() keeps both true; nothing else lies in <data>/feed.
// Owns: the shipped manifest, the choice between shipped and feed copy, the state record, the feed's folder. Never: fetches,
// or reads a company's or an agent's own copy.
//
// Signed (19.12.2026, after Felix #404): what the feed brought counts only while its signature is of a key this app trusts
// (texts/feed-keys.ts) – held() below is the one door to it. So a copy an app before the signature brought (0.3.29, 0.3.30)
// never counts, and a key taken out of the app takes its texts with it. Without any trusted key the feed is off (`on`): no look
// (texts/service.ts, texts/feed.ts), the shipped text is the standard, no skill and no task from the feed – and nothing in
// <data>/feed is touched.

import { readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { Logger } from '../contracts.ts';
import type { KvRepo } from '../store/kv.ts';
import { buildFeedSkills } from './feed-skills.ts';
import { FEED_FLOOR, FEED_KEYS } from './feed-keys.ts';
import { EMPTY_MANIFEST, feedCarries, fitsApp, isTextPath, MANIFEST_FILE, MAX_TEXT_BYTES, parseManifest, placeholdersOf, sha256, type Manifest, type TaskEntry, type TextEntry } from './manifest.ts';
import { keyId } from './signature.ts';

/** Why the feed is off, for Settings › AI and for a call that would look at it – a state, not a failed look (3.1.234: it read
 *  as "The last check did not work" with nothing to do); only an app update turns it on. */
export const FEED_OFF = 'The app\'s own AI texts are in use. Updates from GitHub stay off until they are signed – an app update turns them on, nothing to do here.';

const FEED_DIR = 'feed';
export const FEED_NS = 'texts-feed';
const STATE_KEY = 'state';

/** What the feed brought and when it looked (kv 'texts-feed' / 'state'). */
export interface FeedState {
  /** Texts taken from the feed: path → its entry (newer than the shipped text when taken). */
  texts: Record<string, TextEntry>;
  /** Tasks taken from the feed: path → its entry. */
  tasks: Record<string, TaskEntry>;
  /** The signed manifest they come from: its serial and the id of the key that signed it (absent: from before the signature). */
  signed?: { serial: number; key: string };
  /** The last look at the feed, the last good one, and why the last one failed. */
  checkedAt?: number;
  okAt?: number;
  error?: string;
  /** The day this company began reading tasks (YYYY-MM-DD): an older task is never given here. */
  since?: string;
}

/** What the feed brought that this app trusts. */
export type Held = Pick<FeedState, 'texts' | 'tasks' | 'signed'>;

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
  /** The public keys trusted (default: the app's own, texts/feed-keys.ts; tests pass a throwaway one). */
  keys?: readonly string[];
  /** The oldest serial taken (default: the one this app was built with, texts/feed-keys.ts). */
  floor?: number;
  /** Whether this app has a tool (absent: it has none, so a feed text that names one is not taken). */
  knows?: (tool: string) => boolean;
}

/** Reads a file's bytes when it is no larger than a text may be (undefined: missing, too large or unreadable). */
function bytesOf(file: string): Buffer | undefined {
  try {
    const bytes = readFileSync(file);
    return bytes.length <= MAX_TEXT_BYTES ? bytes : undefined;
  } catch { return undefined; }
}

/** UTF-8 text without a byte order mark and with LF line ends. */
export const decode = (bytes: Buffer): string => bytes.toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

export class Standards {
  readonly keys: readonly string[];
  readonly floor: number;
  private readonly deps: StandardsDeps;
  private shipped?: Manifest;
  private readonly cache = new Map<string, StandardText | null>();
  private settled = false; // the feed's skills folder is read only once settle() made it true (a key gone or another app's copies)

  constructor(deps: StandardsDeps) {
    this.deps = deps;
    this.keys = deps.keys ?? FEED_KEYS;
    this.floor = deps.floor ?? FEED_FLOOR;
  }

  /** Whether texts from the feed may be fetched and applied: only with a key to check them by. */
  get on(): boolean {
    return this.keys.length > 0;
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

  /** The record as it lies, trusted or not – for its times and `since`; its texts and tasks are read through held(). */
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

  /** What the feed brought under a signature this app trusts (nothing while the feed is off), never a security text. */
  held(): Held {
    const { texts, tasks, signed } = this.state();
    if (!signed || !this.keys.some((key) => keyId(key) === signed.key)) return { texts: {}, tasks: {} };
    return { texts: Object.fromEntries(Object.entries(texts).filter(([rel]) => feedCarries(rel))), tasks, signed };
  }

  /** Where the feed's copy of a text version lies. */
  feedFile(entry: Pick<TextEntry, 'sha256'>): string {
    return path.join(this.deps.data, FEED_DIR, 'texts', `${entry.sha256}.md`);
  }

  /** The feed's copy of a text version, when it is here and whole. */
  copy(entry: Pick<TextEntry, 'sha256'>): Buffer | undefined {
    const bytes = bytesOf(this.feedFile(entry));
    return bytes && sha256(bytes) === entry.sha256 ? bytes : undefined;
  }

  /**
   * Whether a feed text is written for this app: its version window, every tool it names is one this app has, and every
   * placeholder is one the app's own copy of that text holds (only then does its reader fill it; else it would stand empty).
   */
  fits(rel: string, entry: TextEntry): boolean {
    if (!fitsApp(entry, this.deps.app)) return false;
    const uses = entry.uses ?? [];
    const filled = uses.some((use) => use.startsWith('{{')) ? placeholdersOf(this.own(rel) ?? '') : [];
    return uses.every((use) => (use.startsWith('{{') ? filled.includes(use) : this.deps.knows?.(use) === true));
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

  /** The folder the skill library reads the feed's skills from (undefined while the feed is off, and before the first settle()). */
  skillsDir(): string | undefined {
    return this.on && this.settled ? path.join(this.deps.data, FEED_DIR, 'skills') : undefined;
  }

  /**
   * Makes the state and the feed's folder true, at the start and after each look: entries the app's own texts caught up with
   * (an update shipped them as new or newer), that do not fit this app, are damaged or not trusted leave the state; files no
   * entry names go, and so do the copies of an app before the signature; the skills' folders are built anew. Returns the
   * paths that left the state.
   */
  settle(): string[] {
    if (!this.on) return []; // off: what lies there stays as it lies
    this.invalidate();
    const state = this.state();
    const held = this.held();
    const gone: string[] = [];
    for (const kind of ['texts', 'tasks'] as const) {
      for (const [rel, entry] of Object.entries(state[kind])) {
        if (held[kind][rel] && entry.v > (this.manifest()[kind][rel]?.v ?? 0) && this.fits(rel, entry) && this.copy(entry)) continue;
        delete state[kind][rel];
        gone.push(rel);
      }
    }
    if (gone.length) {
      if (!held.signed) delete state.signed;
      this.saveState(state);
      this.deps.log?.info('feed texts no longer used removed', { texts: gone.length });
    }
    this.sweep(new Set([...Object.values(state.texts), ...Object.values(state.tasks)].map((entry) => `${entry.sha256}.md`)));
    const skills = Object.keys(state.texts).filter((rel) => rel.startsWith('skills/')).map((rel) => ({ rel, copy: this.feedFile(state.texts[rel]!) }));
    try {
      buildFeedSkills(this.deps.resources, path.join(this.deps.data, FEED_DIR, 'skills'), skills);
      this.settled = true;
    } catch (error) {
      this.settled = false; // a folder half built is not read: the shipped skills stand
      this.deps.log?.warn('feed skills not built', { error: String(error) });
    }
    return gone;
  }

  /** Removes what no entry names from <data>/feed, the app's own folder. */
  private sweep(named: ReadonlySet<string>): void {
    const root = path.join(this.deps.data, FEED_DIR);
    const names = (dir: string): string[] => { try { return readdirSync(dir); } catch { return []; } };
    const old = [...names(root).filter((name) => name !== 'texts' && name !== 'skills').map((name) => path.join(root, name)),
      ...names(path.join(root, 'texts')).filter((name) => !named.has(name)).map((name) => path.join(root, 'texts', name))];
    for (const file of old) {
      try { rmSync(file, { recursive: true, force: true }); } catch { /* in use: the next start tries again */ }
    }
  }

  /** The app's own copy of a text. */
  private own(rel: string): string | undefined {
    const bytes = bytesOf(path.join(this.deps.resources, ...rel.split('/')));
    return bytes ? decode(bytes) : undefined;
  }

  private read(rel: string): StandardText | undefined {
    const shipped = this.manifest().texts[rel]?.v ?? 0;
    const fed = this.held().texts[rel];
    if (fed && fed.v > shipped && this.fits(rel, fed)) {
      const bytes = this.copy(fed);
      if (bytes) return { text: decode(bytes), v: fed.v, from: 'feed' };
      this.deps.log?.warn('feed text not usable, the app\'s own stands', { text: rel });
    }
    const text = this.own(rel);
    return text !== undefined ? { text, v: shipped, from: 'app' } : undefined;
  }
}
