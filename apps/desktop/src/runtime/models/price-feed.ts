// Keyless list prices (B-078, D16): every six hours at most, with a full catalog refresh of the running app (models/catalog.ts), one GET of
// OpenRouter's public model list (https://openrouter.ai/api/v1/models – no key needed, USD per token as strings) is turned
// into "$ per 1M tokens" per model and kept in kv ('prices', 'openrouter'). The catalog uses these prices only for models
// the curated priors (resources/model-priors.json) do not price; the priors always win. A model is matched by its bare id
// with '.', '_' and ':' read as '-' ("anthropic/claude-opus-5.5" = "claude-opus-5-5"). A failed or odd answer is logged and
// skipped – the stored list stays as it was.
// 23.12.2026 (13.1.5, Stanislaus): the same list names each model's release day and says in a sentence what it is for, from the
// day it appears. Both are kept beside the price, so a new model has a date and a description before anyone rated it
// (catalog-merge.ts noteFor), and nobody has to write one.
// Owns: the fetch, the parse, the key rule and the stored list. Never: overrides a curated price, sends a key or polls
// (the catalog's refresh cycle asks, at most every six hours).

import type { Db } from '../db/database.ts';
import type { Clock, Logger } from '../contracts.ts';
import { KvRepo } from '../store/kv.ts';

export const PRICE_FEED_URL = 'https://openrouter.ai/api/v1/models';
/** One fetch in six hours at most: a new model is described the day it appears. */
export const PRICE_FEED_MS = 6 * 60 * 60_000;
/** After a failure, the next try waits at least this long (no retry storm on a flaky network). */
const RETRY_MS = 60 * 60_000;
/**
 * Nobody waits for this answer, so it may take its time. Every step of a download waits for the runtime's one thread, and with
 * many turns at work that is late: on 24.12.2026 a 0.1 MB file took 15 s in the app and under 1 s beside it, and the 1 MB
 * list ran into the 20 s this limit used to be (13.1.5).
 */
const TIMEOUT_MS = 120_000;
const MAX_ENTRIES = 3000;
const MAX_PRICE_PER_M = 10_000;
/** Longest description kept: it stands in one cell of the table every agent reads. */
const ABOUT_MAX = 200;
const KV = { ns: 'prices', key: 'openrouter' } as const;

/** What the list says of one model: its price, its release day ("2026-12-21") and its first sentence on what it is for. */
export interface FeedModel { inputPerM: number; outputPerM: number; released?: string; about?: string }
/** The list by feedKey. */
export type FeedPrices = ReadonlyMap<string, FeedModel>;

/** A list stored before 23.12.2026 holds pairs: prices without day and description. */
interface Stored { at: number; tried?: number; prices: Record<string, [number, number, string?, string?]> }

/** A model id as both sides compare it: the bare id (no vendor prefix), lower case, '.', '_', ':' and spaces as '-'. */
export function feedKey(model: string): string {
  return model.slice(model.lastIndexOf('/') + 1).trim().toLowerCase().replace(/[._:\s]+/g, '-');
}

/** USD per token (a string or number) → USD per 1M; undefined when missing, negative ("-1" = varies) or absurd. */
function perMillion(value: unknown): number | undefined {
  const number = typeof value === 'string' ? Number(value) : value;
  if (typeof number !== 'number' || !Number.isFinite(number) || number < 0) return undefined;
  const perM = Math.round(number * 1_000_000 * 10_000) / 10_000;
  return perM <= MAX_PRICE_PER_M ? perM : undefined;
}

/** The list's `created` (seconds) as a day; undefined when missing or absurd. */
function dayOf(value: unknown): string | undefined {
  return typeof value === 'number' && value > 1_500_000_000 && value < 4_000_000_000 ? new Date(value * 1000).toISOString().slice(0, 10) : undefined;
}

/**
 * A description's first sentence as one plain line, at most ABOUT_MAX characters; one that is cut off ends after a whole word with
 * "…". It is a stranger's text in every agent's prompt: no address, no hidden character, no mark that formats or ends a quote.
 */
export function aboutText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\b(?:https?:\/\/|www\.)\S+/gi, '').replace(/[\p{Cf}*`<>"“”]+/gu, '').replace(/[\p{Cc}\s|]+/gu, ' ').trim().replace(/(?:\.{3}|…)$/, '…');
  const sentence = /^.*?[.!?](?= \p{Lu}|$)/u.exec(text)?.[0] ?? text;
  if (sentence.length <= ABOUT_MAX) return sentence || undefined;
  return `${sentence.slice(0, ABOUT_MAX - 1).replace(/\s+\S*$/, '')}…`;
}

/** OpenRouter's /models answer → prices, release days and descriptions by feedKey (the first entry of a key wins; ':free' variants keep their own key). */
export function parseFeed(json: unknown): Map<string, FeedModel> {
  const out = new Map<string, FeedModel>();
  const data = json && typeof json === 'object' ? (json as { data?: unknown }).data : undefined;
  if (!Array.isArray(data)) return out;
  for (const item of data) {
    if (out.size >= MAX_ENTRIES) break;
    if (!item || typeof item !== 'object') continue;
    const entry = item as { id?: unknown; created?: unknown; description?: unknown; pricing?: { prompt?: unknown; completion?: unknown } };
    if (typeof entry.id !== 'string' || !entry.id.trim() || entry.id.length > 200) continue;
    const inputPerM = perMillion(entry.pricing?.prompt);
    const outputPerM = perMillion(entry.pricing?.completion);
    if (inputPerM === undefined || outputPerM === undefined) continue;
    const key = feedKey(entry.id), released = dayOf(entry.created), about = aboutText(entry.description);
    if (!out.has(key)) out.set(key, { inputPerM, outputPerM, ...(released ? { released } : {}), ...(about ? { about } : {}) });
  }
  return out;
}

function stored(db: Db): Stored | undefined {
  try {
    const value = new KvRepo(db).get<Stored>(KV.ns, KV.key);
    return value && typeof value.at === 'number' && value.prices && typeof value.prices === 'object' ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The stored list (empty without one). */
export function storedFeed(db: Db): FeedPrices {
  const value = stored(db);
  const out = new Map<string, FeedModel>();
  for (const [key, item] of Object.entries(value?.prices ?? {})) {
    if (!Array.isArray(item) || typeof item[0] !== 'number' || typeof item[1] !== 'number') continue;
    const [inputPerM, outputPerM, released, about] = item;
    out.set(key, { inputPerM, outputPerM, ...(released ? { released } : {}), ...(about ? { about } : {}) });
  }
  return out;
}

/** Is a fetch due now (the last good list is older than PRICE_FEED_MS and the last failure lies an hour back)? A list stored without days and descriptions counts as old. */
export function feedDue(db: Db, now: number): boolean {
  const value = stored(db);
  if (!value) return true;
  const bare = Object.values(value.prices).every((item) => item.length < 3);
  return (bare || now - value.at >= PRICE_FEED_MS) && now - (value.tried ?? 0) >= RETRY_MS;
}

export interface FeedDeps {
  db: Db;
  clock: Pick<Clock, 'now'>;
  log: Pick<Logger, 'warn' | 'info'>;
  /** The GET; tests pass their own. */
  fetch?: (url: string, init: { signal: AbortSignal; headers: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
}

/** Fetches and stores the list when it is due; true when the stored prices changed. Never throws. */
export async function refreshFeed(deps: FeedDeps): Promise<boolean> {
  const now = deps.clock.now();
  if (!feedDue(deps.db, now)) return false;
  const kv = new KvRepo(deps.db);
  const before = stored(deps.db);
  try {
    const get = deps.fetch ?? ((url, init) => fetch(url, init));
    const response = await get(PRICE_FEED_URL, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const prices = parseFeed(await response.json());
    if (!prices.size) throw new Error('no prices in the answer');
    const record: Stored = { at: now, prices: Object.fromEntries([...prices].map(([key, value]) => [key, [value.inputPerM, value.outputPerM, value.released ?? '', value.about ?? '']])) };
    kv.set(KV.ns, KV.key, record, now);
    deps.log.info('model list prices refreshed', { models: prices.size });
    return JSON.stringify(before?.prices ?? {}) !== JSON.stringify(record.prices);
  } catch (error) {
    deps.log.warn('model list prices skipped', { error: error instanceof Error ? error.message : String(error) });
    try { kv.set(KV.ns, KV.key, { at: before?.at ?? 0, tried: now, prices: before?.prices ?? {} }, now); } catch { /* the next refresh tries again */ }
    return false;
  }
}
