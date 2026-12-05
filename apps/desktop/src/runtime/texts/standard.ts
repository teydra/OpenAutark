// The standard of each AI text (KI-Texte 02.12.2026): the newest good copy of a text the app knows – the one it ships in
// <resources>/<rel>, or a newer one the feed brought (texts/feed.ts). A feed copy counts only while the feed state names it,
// its version is higher than the shipped one, it fits this app's version, the path is on the explicit list of texts the feed may bring (FEED_TEXTS) and
// its bytes still match the sha256 the state names; anything else – a missing, damaged, odd or older copy – falls back to the
// shipped text, so a broken feed can never leave a text empty.
// Feed bytes lie immutable under their own sum: <data>/feed/objects/<sha256>.md. The state (kv 'texts-feed' / 'state') names
// them – an object nobody names is harmless and is never read, so a failed state save leaves the last good state in force.
// A company's own copy (<data>/<rel>) and an agent's own copy (<data>/agents/<id>/<rel>) stand above the standard; their
// readers (context/templates.ts, security/topics.ts) ask here only for the standard.
// prune() only drops state entries the app caught up with; it deletes no file. The cache is small and bounded
// (FEED_CACHE_LIMITS): when a new object does not fit, reclaim() deletes only what is surely ours and unused – exact
// `<sha256>.md` regular files the state names no longer, and cut-off temp files over an hour old – and when that is not enough the
// cache is full and the feed takes nothing more (fail closed). unreferenced() lists the unnamed objects.
// Owns: the shipped manifest, the choice between shipped and feed copy, the state record, the object paths. Never: fetches, or
// reads a company's or an agent's own copy.

import { lstatSync, readdirSync, readFileSync, statSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import type { Logger } from '../contracts.ts';
import type { KvRepo } from '../store/kv.ts';
import { digestOf, watermarkOf, type Watermark } from './trust.ts';
import { EMPTY_MANIFEST, fitsApp, isTextPath, MANIFEST_FILE, MAX_TEXT_BYTES, parseManifest, sha256, type Manifest, type TaskEntry, type TextEntry } from './manifest.ts';

import { parseWorkStyle, WORK_STYLE_PATH } from './work-style.ts';

export const FEED_DIR = 'feed';
export const OBJECT_DIR = 'objects';
export const FEED_NS = 'texts-feed';
const STATE_KEY = 'state';
const WATERMARK_KEY = 'watermark';
const SHA = /^[0-9a-f]{64}$/;
/**
 * The only texts the feed may bring a copy for – an explicit list, exact paths, nothing by folder (Konrad 03.12.2026: skills with
 * rules on accounts, money, phone or security, and security/, stay built in). Except for the separate work-style fragment, prompts/ stays
 * the app's own, as do security/ and tasks/; so do these skills: ai-providers, app-data-model, app-guide, app-settings,
 * bookkeeping-basics, browser-accounts, chats, computer-use-windows, connect-apps, human-minimal-handoff, money, phone-access,
 * phone-adb, representation, research-report, rich-answers, social-posting, system-doctor, system-prompt, telegram-setup,
 * whatsapp-bridge, writing-skills and every other not named below. Only plain craft skills and the work-style fragment are on it.
 * A path joins only by a reviewed change of this list (Noah reviews every change of a standard prompt or skill before it is signed).
 * The match is exact and case-sensitive: a path that differs only in case is not a feed path.
 */
export const FEED_TEXTS: ReadonlySet<string> = new Set([
  WORK_STYLE_PATH,
  'skills/app-look/SKILL.md',
  'skills/briefing/SKILL.md',
  'skills/competing-attempts/SKILL.md',
  'skills/day/SKILL.md',
  'skills/design-together/SKILL.md',
  'skills/ffmpeg-editing/SKILL.md',
  'skills/remotion-video/SKILL.md',
  'skills/writing-style/SKILL.md',
]);
/** What the objects folder may hold: a full cache refuses new texts (the last good ones stay) instead of growing. */
export const FEED_CACHE_LIMITS = { files: 256, bytes: 8 * 1024 * 1024 };
/** A temp file of a cut-off write this old is nobody's any more. */
const PART_STALE_MS = 60 * 60 * 1000;
/** Windows device names: a file of this name (with or without an extension) is not a file there. */
const RESERVED = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\..*)?$/i;

/** What the feed brought and when it looked (kv 'texts-feed' / 'state'). */
export interface FeedState {
  /** Texts taken from the feed: path → its entry (newer than the shipped text when taken); its bytes lie under entry.sha256. */
  texts: Record<string, TextEntry>;
  /** Tasks taken from the feed: path → its entry (delivery follows with texts/tasks.ts). */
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
  /** `has` (optional): tells a stored value that is not JSON from a missing one, which `get` cannot (both read undefined). */
  kv: Pick<KvRepo, 'get' | 'set'> & Partial<Pick<KvRepo, 'has'>>;
  now: () => number;
  log?: Pick<Logger, 'warn' | 'info'>;
  /** Tests only: which paths count as feed paths (default: the explicit list FEED_TEXTS). */
  feedTexts?: { has(rel: string): boolean };
}

/** True for a text path whose parts no Windows file system turns into a device or drops a trailing dot or space from. */
export function isPortableTextPath(rel: string): boolean {
  if (!isTextPath(rel)) return false;
  return !rel.split('/').some((part) => RESERVED.test(part) || /[. ]$/.test(part.replace(/\.md$/i, '')) || /[<>:"|?*\\]/.test(part));
}

/** True for a text path the feed may bring a copy for: a portable path that is on the explicit list FEED_TEXTS (or llowed, tests only). */
export function isFeedPath(rel: string, allowed: { has(rel: string): boolean } = FEED_TEXTS): boolean {
  return allowed.has(rel) && isPortableTextPath(rel);
}

/** Reads a file's bytes when it is no larger than a text may be (undefined: missing, too large or unreadable). */
function bytesOf(file: string): Buffer | undefined {
  try {
    if (statSync(file).size > MAX_TEXT_BYTES) return undefined;
    const bytes = readFileSync(file);
    return bytes.length <= MAX_TEXT_BYTES ? bytes : undefined;
  } catch { return undefined; }
}

/** UTF-8 text without a byte order mark and with LF line ends. */
export const decode = (bytes: Buffer): string => bytes.toString('utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n');

/** The same text as `bytes` but strictly valid UTF-8 (undefined when it is not, or holds a NUL). */
export function strictText(bytes: Uint8Array): string | undefined {
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
    return text.includes('\u0000') ? undefined : text;
  } catch { return undefined; }
}

export class Standards {
  private readonly deps: StandardsDeps;
  private shipped?: Manifest;
  private shippedDigest: string | undefined;
  private readonly cache = new Map<string, StandardText | null>();

  constructor(deps: StandardsDeps) {
    this.deps = deps;
  }

  /** The manifest the app ships (read once; an install without one counts every text as version 0). */
  manifest(): Manifest {
    if (!this.shipped) {
      try {
        const bytes = readFileSync(path.join(this.deps.resources, MANIFEST_FILE));
        this.shippedDigest = digestOf(bytes);
        this.shipped = parseManifest(JSON.parse(bytes.toString('utf8'))) ?? EMPTY_MANIFEST;
      } catch (error) {
        if ((error as { code?: string }).code !== 'ENOENT') this.deps.log?.warn('text manifest unreadable', { error: error instanceof Error ? error.message : 'unreadable' });
        this.shipped = EMPTY_MANIFEST;
        this.shippedDigest = undefined;
      }
    }
    return this.shipped;
  }

  /**
   * The replay watermark: the highest signed manifest this company has accepted (kv 'texts-feed' / 'watermark'), or – when the
   * app itself ships a higher one (an update) – the shipped manifest's sequence. Nothing older than what the app ships or
   * has seen is ever taken from the feed again, also after a restart. A stored record that is not a well-formed one is refused
   * (throws: the look takes nothing), never read as absent; only a missing record means the shipped floor alone; a store that cannot be read throws, so the look fails closed.
   */
  watermark(): Watermark | undefined {
    const raw = this.deps.kv.get<unknown>(FEED_NS, WATERMARK_KEY);
    // A record that exists but is not a well-formed watermark (wrong shape, sequence below 1, a value that is not JSON) is NOT "no
    // watermark": taking it as absent would let a replayed older manifest pass. The look fails closed and says why; nothing is taken
    // until the record is repaired (docs/text-feed-signing.md). Only a record that is not there at all means "nothing seen yet".
    const present = raw !== undefined || this.deps.kv.has?.(FEED_NS, WATERMARK_KEY) === true;
    const stored = watermarkOf(raw);
    if (present && (!stored || stored.sequence < 1)) throw new Error('the stored replay watermark is damaged – the feed takes nothing until it is repaired');
    const shipped = this.manifest();
    const floor: Watermark | undefined = shipped.sequence && this.shippedDigest ? { sequence: shipped.sequence, digest: this.shippedDigest } : undefined;
    if (!stored) return floor;
    return floor && floor.sequence > stored.sequence ? floor : stored;
  }

  /** Stores the watermark (throws when the store fails: the look must then take nothing). Never lowers the stored one. */
  saveWatermark(mark: Watermark): void {
    const current = this.watermark();
    if (current && current.sequence > mark.sequence) return;
    this.deps.kv.set(FEED_NS, WATERMARK_KEY, { sequence: mark.sequence, digest: mark.digest }, this.deps.now());
  }

  /** A copy of the stored state: changing it changes nothing until saveState succeeds. */
  state(): FeedState {
    try {
      const stored = this.deps.kv.get<FeedState>(FEED_NS, STATE_KEY);
      if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
        const copy = structuredClone(stored);
        const plain = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
        return { ...copy, texts: plain(copy.texts) as FeedState['texts'], tasks: plain(copy.tasks) as FeedState['tasks'] };
      }
    } catch { /* a fresh state */ }
    return { texts: {}, tasks: {} };
  }

  /** Stores the state (throws when the store fails: the state before stays as it was). */
  saveState(state: FeedState): void {
    this.deps.kv.set(FEED_NS, STATE_KEY, state, this.deps.now());
  }

  /** The folder of the feed's immutable objects. */
  objectDir(): string {
    return path.join(this.deps.data, FEED_DIR, OBJECT_DIR);
  }

  /** Where the feed keeps the bytes whose normalised sum is `sha` (undefined for anything but 64 hex digits). */
  objectFile(sha: string): string | undefined {
    return SHA.test(sha) ? path.join(this.objectDir(), `${sha}.md`) : undefined;
  }

  /** The version a text has here now: the higher of the shipped one and a usable feed copy. */
  version(rel: string): number {
    return this.get(rel)?.v ?? this.manifest().texts[rel]?.v ?? 0;
  }

  /** The text's standard (undefined when neither the app nor the feed has it). */
  get(rel: string): StandardText | undefined {
    if (!isPortableTextPath(rel)) return undefined;
    if (!this.cache.has(rel)) this.cache.set(rel, this.read(rel) ?? null);
    return this.cache.get(rel) ?? undefined;
  }

  /** Forgets what was read (after the feed brought texts, or an app update). */
  invalidate(): void {
    this.cache.clear();
  }

  /**
   * Drops the state's names of feed copies the app's own texts caught up with (an update shipped them as new or newer),
   * those this app version is not written for any more, those the feed may not bring and those whose bytes no longer match;
   * returns their paths. No file is deleted.
   */
  prune(): string[] {
    const state = this.state();
    const gone: string[] = [];
    for (const [rel, entry] of Object.entries(state.texts)) {
      if (this.usable(rel, entry)) continue;
      delete state.texts[rel];
      gone.push(rel);
    }
    if (gone.length) {
      this.saveState(state);
      this.invalidate();
      this.deps.log?.info('feed texts the app caught up with dropped from the state', { texts: gone.length });
    }
    return gone;
  }

  /** Objects in the feed folder the state names no longer: their count and bytes (nothing is deleted). */
  unreferenced(): { files: string[]; bytes: number } {
    const named = new Set([...Object.values(this.state().texts), ...Object.values(this.state().tasks)].map((entry) => entry.sha256));
    const files: string[] = [];
    let bytes = 0;
    try {
      for (const name of readdirSync(this.objectDir())) {
        const sha = /^([0-9a-f]{64})\.md$/.exec(name)?.[1];
        if (!sha || named.has(sha)) continue;
        files.push(name);
        try { bytes += statSync(path.join(this.objectDir(), name)).size; } catch { /* gone meanwhile */ }
      }
    } catch { /* no folder: nothing lies there */ }
    return { files, bytes };
  }

  /**
   * What lies in the objects folder that is ours: `<sha256>.md` objects and the `<sha256>.md.<pid>.<n>.part` files a write
   * leaves when it is cut off – regular files only (a link, a folder or any other name is not ours: not counted, never touched).
   */
  private ownFiles(): Array<{ name: string; sha: string; part: boolean; bytes: number; at: number }> {
    const out: Array<{ name: string; sha: string; part: boolean; bytes: number; at: number }> = [];
    let names: string[] = [];
    try { names = readdirSync(this.objectDir()); } catch { return out; }
    for (const name of names) {
      const match = /^([0-9a-f]{64})\.md(\.\d+\.\d+\.part)?$/.exec(name);
      if (!match) continue;
      try {
        const info = lstatSync(path.join(this.objectDir(), name));
        if (info.isFile()) out.push({ name, sha: match[1]!, part: Boolean(match[2]), bytes: info.size, at: info.mtimeMs });
      } catch { /* gone meanwhile */ }
    }
    return out;
  }

  /** Whether an object of `bytes` more fits the cache (FEED_CACHE_LIMITS; an object already there needs no room). */
  hasRoomFor(sha: string, bytes: number): boolean {
    const files = this.ownFiles();
    if (files.some((file) => !file.part && file.sha === sha)) return true;
    return files.length < FEED_CACHE_LIMITS.files && files.reduce((sum, file) => sum + file.bytes, 0) + bytes <= FEED_CACHE_LIMITS.bytes;
  }

  /**
   * Makes room: deletes the objects the state names no longer (they can be fetched again) except `keep` (objects just written
   * and not yet named), and temp files of a cut-off write older than an hour. Only exact own file names, regular files; returns how many.
   */
  reclaim(keep: ReadonlySet<string> = new Set()): number {
    const state = this.state();
    const named = new Set([...Object.values(state.texts), ...Object.values(state.tasks)].map((entry) => entry.sha256));
    let gone = 0;
    for (const file of this.ownFiles()) {
      const stale = file.part ? this.deps.now() - file.at > PART_STALE_MS : !named.has(file.sha) && !keep.has(file.sha);
      if (!stale) continue;
      try { unlinkSync(path.join(this.objectDir(), file.name)); gone += 1; } catch { /* in use or gone: left */ }
    }
    if (gone) this.deps.log?.info('feed cache: unused objects removed', { files: gone });
    return gone;
  }

  /** The size of the cache: its objects (not temp files) and bytes, for the status. */
  cacheSize(): { files: number; bytes: number } {
    const files = this.ownFiles().filter((file) => !file.part);
    return { files: files.length, bytes: files.reduce((sum, file) => sum + file.bytes, 0) };
  }

  /** The bytes of a stored feed object when they are still what its name says. */
  objectBytes(sha: string): Buffer | undefined {
    const file = this.objectFile(sha);
    const bytes = file ? bytesOf(file) : undefined;
    return bytes && strictText(bytes) !== undefined && sha256(bytes) === sha ? bytes : undefined;
  }

  /** Whether the feed may bring a copy of rel here. */
  feedPath(rel: string): boolean {
    return isFeedPath(rel, this.deps.feedTexts);
  }

  private textObject(rel: string, hash: string): Buffer | undefined {
    const bytes = this.objectBytes(hash);
    if (bytes && rel === WORK_STYLE_PATH && !parseWorkStyle(decode(bytes))) return undefined;
    return bytes;
  }

  private usable(rel: string, entry: TextEntry): boolean {
    return this.feedPath(rel) && entry.v > (this.manifest().texts[rel]?.v ?? 0) && fitsApp(entry, this.deps.app) && this.textObject(rel, entry.sha256) !== undefined;
  }

  private read(rel: string): StandardText | undefined {
    const shippedEntry = this.manifest().texts[rel];
    const fed = this.state().texts[rel];
    if (fed && this.feedPath(rel) && typeof fed.v === 'number' && fed.v > (shippedEntry?.v ?? 0) && fitsApp(fed, this.deps.app)) {
      const bytes = this.textObject(rel, fed.sha256);
      if (bytes) return { text: decode(bytes), v: fed.v, from: 'feed' };
      this.deps.log?.warn('feed text not usable, the app\'s own stands', { text: rel, sha256: fed.sha256 });
    }
    const bytes = bytesOf(path.join(this.deps.resources, ...rel.split('/')));
    return bytes ? { text: decode(bytes), v: shippedEntry?.v ?? 0, from: 'app' } : undefined;
  }
}
