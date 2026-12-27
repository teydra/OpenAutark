// The two files the store publishes, as this PC knows them: plugins.json (what there is, each at one fixed version) and
// out.json (what was taken out, and why). The last good one of each lies in the database and stays until a better one comes: a
// list that is empty, unreadable, of an unknown format or of an earlier run changes nothing. An out.json that cannot be read
// changes nothing either, but nothing is installed until it can be. An entry that breaks a rule is left out alone. What was
// taken out is no entry, whatever plugins.json says. As long as there never was a list, the store is not open yet: that is
// remembered too, so that it is no error for anybody, also while this PC is offline.
// Owns: reading and keeping these two files, and how old they may be. Never: a plugin's own files, or what follows from a line.

import { WorkforceError } from '../../../shared/errors.ts';
import type { PluginStoreInfo } from '../../../shared/api/methods-plugin-store.ts';
import { cleanText } from '../../../shared/text/clean.ts';
import type { KvRepo } from '../../store/kv.ts';
import { line } from '../folder.ts';
import { fetchRaw, listUrl, outUrl, type Fetched } from './fetch.ts';
import { isDeviceName, pathFits, STORE_LIMITS } from './files-list.ts';

export const STORE_NS = 'plugin-store';
const LIST = 'list';
const OUT = 'out';
const MAX_LIST = 8 * 1024 * 1024;
const MAX_OUT = 1024 * 1024;
/** Opening the store again soon after asks nobody. GitHub itself serves a file this long before it looks for a newer one. */
const FRESH_MS = 5 * 60_000;
/** After a look that failed, the copy at hand does for this long. */
const FAILED_MS = 60_000;

export interface StoreEntry {
  id: string;
  repo: string;
  path: string;
  commit: string;
  hash: string;
  files: number;
  bytes: number;
  title: string;
  about?: string;
  icon?: string;
  dashboard: boolean;
  program: boolean;
  internet: boolean;
  listed: string;
  since: string;
  next?: string;
  installs: number;
  stars?: number;
  votes: number;
}

export interface StoreList { run: number; at: string; plugins: StoreEntry[] }
export interface TakenOut { why: NonNullable<PluginStoreInfo['out']>; since: string }

/** `<owner>.<name>`: the dot keeps it apart from every id of the public library. */
export const STORE_ID = /^[a-z0-9-]{1,39}\.[a-z0-9-]{1,40}$/;
const REPO = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Its last part, which becomes its folder. */
export const nameOf = (id: string): string => id.slice(id.indexOf('.') + 1);
export const ownerOf = (repo: string): string => repo.slice(0, repo.indexOf('/'));
export const isStoreId = (id: unknown): id is string => typeof id === 'string' && STORE_ID.test(id) && !isDeviceName(nameOf(id));
const isRepo = (value: unknown): value is string => typeof value === 'string' && REPO.test(value) && !/(?:\.git|\/\.{1,2})$/i.test(value);
const isDay = (value: unknown): value is string => typeof value === 'string' && DAY.test(value);
const isCount = (value: unknown, max: number, min = 0): value is number => Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The author's words on one line, without signs that hide or turn letters, cut as folder.ts cuts them. */
function words(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return line(cleanText(value), max);
}

/** One entry under the contract's rules, or undefined when it breaks one. */
export function readEntry(row: unknown): StoreEntry | undefined {
  if (!isRecord(row)) return undefined;
  const { id, repo, path, commit, hash, files, bytes, dashboard, program, internet, listed, since } = row;
  if (!isStoreId(id) || !isRepo(repo) || typeof path !== 'string' || (path !== '' && !pathFits(path))) return undefined;
  if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit) || typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) return undefined;
  if (!isCount(files, STORE_LIMITS.files, 1) || !isCount(bytes, STORE_LIMITS.bytes)) return undefined;
  if (typeof dashboard !== 'boolean' || typeof program !== 'boolean' || typeof internet !== 'boolean') return undefined;
  const title = words(row.title, 60);
  if (!title || !isDay(listed) || !isDay(since)) return undefined;
  const about = words(row.about, 200);
  const icon = typeof row.icon === 'string' && /^[a-z0-9-]{1,40}$/i.test(row.icon) ? row.icon : undefined;
  const stars = typeof row.stars === 'number' && row.stars >= 1 && row.stars <= 5 ? row.stars : undefined;
  return {
    id, repo, path, commit, hash, files, bytes, title, ...(about ? { about } : {}), ...(icon ? { icon } : {}), dashboard, program, internet,
    listed, since, ...(isDay(row.next) ? { next: row.next } : {}),
    installs: isCount(row.installs, Number.MAX_SAFE_INTEGER) ? row.installs : 0, ...(stars === undefined ? {} : { stars }),
    votes: isCount(row.votes, Number.MAX_SAFE_INTEGER) ? row.votes : 0,
  };
}

function parsed(text: string): Record<string, unknown> | undefined {
  try {
    const json: unknown = JSON.parse(text);
    return isRecord(json) && json.v === 1 ? json : undefined;
  } catch { return undefined; }
}

/** plugins.json; undefined: it says nothing that could replace a list at hand. */
export function readList(text: string): StoreList | undefined {
  const json = parsed(text);
  if (!json || !isCount(json.run, Number.MAX_SAFE_INTEGER) || !isDay(json.at) || !Array.isArray(json.plugins)) return undefined;
  const plugins = new Map<string, StoreEntry>();
  for (const row of json.plugins) {
    const entry = readEntry(row);
    if (entry && !plugins.has(entry.id)) plugins.set(entry.id, entry);
  }
  return plugins.size ? { run: json.run, at: json.at, plugins: [...plugins.values()] } : undefined;
}

/** The right format without a single plugin. */
function hasNone(text: string): boolean {
  const plugins = parsed(text)?.plugins;
  return Array.isArray(plugins) && !plugins.length;
}

/** out.json. An empty one is a good one: nothing is taken out. A reason nobody here knows still takes out. */
export function readOut(text: string): Map<string, TakenOut> | undefined {
  const json = parsed(text);
  if (!json || !Array.isArray(json.out)) return undefined;
  const out = new Map<string, TakenOut>();
  for (const row of json.out) {
    if (!isRecord(row) || !isStoreId(row.id)) continue;
    const why = row.why === 'harmful' || row.why === 'broken' || row.why === 'name' ? row.why : 'other';
    out.set(row.id, { why, since: isDay(row.since) ? row.since : '' });
  }
  return out;
}

/** An empty `text`: it was asked for, and there was none yet. */
interface Kept { text: string; etag?: string }
const NOT_OPEN = 'The plugin store is not open yet.';
const OUT_UNREAD = 'What was taken out of the plugin store cannot be read just now, so nothing was installed. Try again later.';
interface Source<T> { key: string; url(): string; max: number; read(text: string): T | undefined; /** Whether `next` may take the place of `now`. */ follows(next: T, now: T): boolean; /** Whether this is the file of a store that has nothing yet. */ nothing?(text: string): boolean; /** Said when a new text cannot be read. Without it, such a text is passed over. */ unread?: string }

/** One published file: the last good one, and when it was asked for last. */
class Published<T> {
  private readonly source: Source<T>;
  private readonly kv: Pick<KvRepo, 'get' | 'set'>;
  private readonly now: () => number;
  private readonly onNew: () => void;
  private good?: { value: T; etag?: string };
  private asked = -Infinity;
  private asking?: Promise<void>;

  constructor(source: Source<T>, kv: Pick<KvRepo, 'get' | 'set'>, now: () => number, onNew: () => void) {
    this.source = source;
    this.kv = kv;
    this.now = now;
    this.onNew = onNew;
  }

  value(): T | undefined {
    if (!this.good) {
      const kept = this.kv.get<Kept>(STORE_NS, this.source.key);
      const value = kept && this.source.read(kept.text);
      if (kept && value) this.good = { value, ...(kept.etag ? { etag: kept.etag } : {}) };
    }
    return this.good?.value;
  }

  /** There was none when it was asked for, and never one before. */
  notYet(): boolean { return this.value() === undefined && this.kv.get<Kept>(STORE_NS, this.source.key)?.text === ''; }

  /** Asks for a newer one, unless that was done `within` the last milliseconds. Throws when it could not be asked. */
  async look(within: number): Promise<void> {
    const since = this.now() - this.asked;
    if (since >= 0 && since < within) return;
    this.asking ??= this.ask().catch((error: unknown) => {
      if (this.value() !== undefined) this.asked = this.now() - FRESH_MS + FAILED_MS;
      throw error;
    }).finally(() => { this.asking = undefined; });
    await this.asking;
  }

  private async ask(): Promise<void> {
    const before = this.value();
    const etag = this.good?.etag;
    const got: Fetched = await fetchRaw(this.source.url(), this.source.max, etag ? { etag } : {});
    const text = got.status === 'new' ? Buffer.from(got.bytes).toString('utf8').replace(/^\ufeff/, '') : '';
    if (before === undefined && this.source.nothing && (got.status === 'missing' || this.source.nothing(text))) {
      this.kv.set(STORE_NS, this.source.key, { text: '' } satisfies Kept, this.now());
      throw new WorkforceError('unavailable', NOT_OPEN);
    }
    if (got.status === 'missing') throw new WorkforceError('unavailable', 'The plugin store cannot be found just now. Try again later.', { details: { answered: 404 } });
    const value = got.status === 'new' ? this.source.read(text) : undefined;
    if (got.status === 'new' && value === undefined && this.source.unread) throw new WorkforceError('unavailable', this.source.unread, { details: { answered: 200 } });
    this.asked = this.now();
    if (got.status !== 'new' || value === undefined || (before !== undefined && !this.source.follows(value, before))) return;
    this.good = { value, ...(got.etag ? { etag: got.etag } : {}) };
    this.kv.set(STORE_NS, this.source.key, { text, ...(got.etag ? { etag: got.etag } : {}) } satisfies Kept, this.asked);
    this.onNew();
  }
}

export class StoreLists {
  private readonly listed: Published<StoreList>;
  private readonly out: Published<Map<string, TakenOut>>;

  /** `onNew`: a newer list or a newer out.json has just taken its place, whoever asked for it. */
  constructor(kv: Pick<KvRepo, 'get' | 'set'>, now: () => number, onNew: () => void) {
    this.listed = new Published({ key: LIST, url: listUrl, max: MAX_LIST, read: readList, follows: (next, before) => next.run >= before.run, nothing: hasNone }, kv, now, onNew);
    this.out = new Published<Map<string, TakenOut>>({ key: OUT, url: outUrl, max: MAX_OUT, read: readOut, follows: () => true, unread: OUT_UNREAD }, kv, now, onNew);
  }

  /** What the store holds, without what was taken out. Undefined: no list was ever read here. */
  list(): StoreList | undefined {
    const list = this.listed.value();
    const out = this.out.value();
    return list && out?.size ? { ...list, plugins: list.plugins.filter((entry) => !out.has(entry.id)) } : list;
  }

  entry(id: string): StoreEntry | undefined { return this.takenOut(id) ? undefined : this.listed.value()?.plugins.find((entry) => entry.id === id); }

  takenOut(id: string): TakenOut | undefined { return this.out.value()?.get(id); }

  /** The store is not open yet: there never was a list. */
  notYet(): boolean { return this.listed.notYet(); }

  /** Asks for newer ones. The last good ones do as long as there is a list at all; without one the reason is thrown. */
  async look(): Promise<void> {
    const [list] = await Promise.allSettled([this.listed.look(FRESH_MS), this.out.look(FRESH_MS)]);
    if (this.listed.value()) return;
    if (this.listed.notYet()) throw new WorkforceError('unavailable', NOT_OPEN);
    throw list.status === 'rejected' ? list.reason : new WorkforceError('unavailable', 'The plugin store cannot be read just now. Try again later.');
  }

  /** Asks for the list however fresh the one at hand is, and throws when it cannot be asked. */
  renew(): Promise<void> { return this.listed.look(0); }

  /** The same for what was taken out: before anything is put into the plugins folder. */
  async lookOut(): Promise<void> {
    await this.out.look(0);
    if (!this.out.value()) throw new WorkforceError('unavailable', OUT_UNREAD);
  }

  /** The daily look: whether both could be asked. */
  async daily(): Promise<boolean> {
    const both = await Promise.allSettled([this.listed.look(FRESH_MS), this.out.look(FRESH_MS)]);
    return both.every((one) => one.status === 'fulfilled');
  }
}
