// Meaning as a ranking inside the one word search (Quests 20.11.2026; owner 01.11.: vectors are the search, 20.11.: "intelligente
// Wortsuche … so einfach wie möglich"; 11.12.2026: "standardmäßig ist immer eine intelligente Wortsuche drin … keine einfache
// Wortabgleichung"). A search finds by its words (knowledge/words.ts); while an embedding model is on (models/embeddings.ts – by
// default this PC's own, vectors/local-catalog.ts), rank() embeds only the query and fuses each text's word score and cosine
// (fuse): both sides as a share of their best (score / best) over their best FUSE_TOP texts, meaning weighted MEANING_WEIGHT, words
// the rest – so a text the words missed comes by its meaning. The rule (Stanislaus 11.12.2026, "never worse than word search alone"; decided
// 11.12.2026 18:30): every note the words rank in their top 5 is still in the list the agent gets (the first 8) – it may move down a
// few places, it never disappears; the words' first hit is not pinned, a strong meaning hit may take first place. It finds everything the words find, plus the connections.
// Measured 11.12.2026 (126 questions over 1,178 real memory notes, right note first / in the top 5): words alone 41/54, the old raw
// sum of word score and cosine with MiniLM 46/64, min-max fusion with bekko-embedding-v1-a8m 62-66/87-91 (the raw sum and rank fusion
// throw most of that gain away; score/best fusion: see the bench note in docs/ARCHITECTURE.md). Without a model nothing here runs and the words stand alone.
// A text gets its vector when a search could return it and has none of the chosen model (need): one queue, one batch at a time,
// in the background – a ranking never waits for a document, a word hit not embedded yet counts the average meaning. A failing
// model pauses the queue for RETRY_MS; a model change finds every text without a vector of the new one and queues it again.
// Owns: the fusion, the query's embedding and the one queue. Never: searches by words, reads files or decides what is searchable.

import { createHash } from 'node:crypto';
import type { MeaningDoc, RankedHit, RankInput, RankResult, StoredText } from '../contracts/vectors.ts';
import { CHUNK_CHARS } from './chunk.ts';
import type { Embedder } from './embedders.ts';
import { cosine, toInt8, type VectorStore } from './store.ts';

export const NO_MODEL = 'Search by meaning is off or its model is not on this PC yet (Settings › Models › Embeddings), so these hits are ranked by their words alone.';
const LOADING = 'The embedding model is still loading or downloading, so these hits are ranked by their words alone this time.';
/** How long a ranking waits for its query's vector (the first use may load the model). */
const QUERY_WAIT_MS = 5_000;
/** After a query that waited in vain: no second wait for this long. */
const QUERY_PAUSE_MS = 60_000;
const BATCH_WAIT_MS = 60_000;
/** The share of meaning in the fused score; the words keep the rest. Bench (126 queries, 1,178 notes) for Standard: 0.7 = 62/89 with 3 first places lost to the words, 0.85 = 64/91 with 4 (min-max fusion; the final bench of score/best fusion decides); a model can name its own (Small: 0.5). */
export const MEANING_WEIGHT = 0.7;
/** Each side counts its best texts only (50), each as its share of the side's best. */
export const FUSE_TOP = 50;
const RETRY_MS = 5 * 60_000;
/** A queue held for memory asks again after this long. */
const HOLD_MS = 10_000;
/** The longest rest after one batch. */
const MAX_REST_MS = 5_000;

/** A 48-bit number from a text's sha256: the version of a text that has no file time. */
export function textStamp(text: string): number {
  return Number.parseInt(createHash('sha256').update(text).digest('hex').slice(0, 12), 16);
}

/** What stands for a note or an entry: the whole text when it is short, else its title and description (owner 06.11.2026). */
export function meaningText(entry: { title: string; description?: string; body?: string }): string {
  const whole = `${entry.title}\n${entry.description ?? ''}${entry.body ? `\n${entry.body}` : ''}`.trim();
  if (whole.length <= CHUNK_CHARS) return whole;
  return `${entry.title}\n${entry.description ?? ''}`.slice(0, CHUNK_CHARS).trim();
}

/** The doc of a text outside the store: its key, the version of its meaning text, and how it is stored when it is embedded. */
export function meaningDoc(key: string, path: string, text: string): MeaningDoc {
  const version = textStamp(text);
  return { key, version, stored: () => ({ key, path, version, text }) };
}

/** The best FUSE_TOP of `list` (best first) as each score's share of the best one (0 for a score below 0); a list whose best is 0: all 0. */
function relative(list: ReadonlyArray<readonly [string, number]>): Map<string, number> {
  const top = list.slice(0, FUSE_TOP);
  const best = top[0]?.[1] ?? 0;
  return new Map(top.map(([key, value]) => [key, best > 0 ? Math.max(0, value) / best : 0]));
}

/** The words' best KEEP_WORDS hits always stay among the first KEEP_WITHIN results (the clamp in fuse – the rule of this file, applied under every WordGuard). */
export const KEEP_WORDS = 5;
export const KEEP_WITHIN = 8;

/**
 * Whether a text the words missed may rank above the words' first hit. 'none' (the default, decided 11.12.2026 18:30): meaning may
 * take the first place – the clamp (KEEP_WORDS in KEEP_WITHIN) is what keeps the words' finds; 'always' (rejected: it gains nothing at
 * first place) never; 'strong' not when that first hit is clearly the answer (it holds every query word, or its score is at least
 * STRONG_LEAD times the second's).
 */
export type WordGuard = 'always' | 'strong' | 'none';
/** The guard of this version – one line to change after the bench (docs/ARCHITECTURE.md, "Search by words and meaning"). */
export const WORD_GUARD: WordGuard = 'none';
/** 'strong': the words' first hit is clearly ahead when its score is this many times the second's. */
export const STRONG_LEAD = 1.5;

export interface FuseOptions {
  /** The share of meaning (default MEANING_WEIGHT; a model brings its own, local-catalog.ts). */
  weight?: number;
  guard?: WordGuard;
}

/**
 * The fused list `all` (best first) cut to `limit`, with the words' best KEEP_WORDS (`wordKeys`, best first) kept inside its first
 * KEEP_WITHIN places (or `limit`, when smaller): each of them that fell below moves up to the last places of that window, in the words'
 * order, and the notes that held those places (not words' top ones, from the end) move right behind the window.
 */
function clamp<T>(all: ReadonlyArray<readonly [string, T]>, wordKeys: readonly string[], limit: number): Array<[string, T]> {
  const window = Math.min(limit, KEEP_WITHIN);
  const keep = new Set(wordKeys.slice(0, Math.min(KEEP_WORDS, window)));
  const fallen = all.slice(window).filter(([key]) => keep.has(key)).sort((a, b) => wordKeys.indexOf(a[0]) - wordKeys.indexOf(b[0]));
  const inside = all.slice(0, window);
  const displaced: Array<readonly [string, T]> = [];
  for (let index = inside.length - 1; index >= 0 && displaced.length < fallen.length; index--) {
    if (keep.has(inside[index][0])) continue;
    displaced.unshift(inside[index]);
    inside.splice(index, 1);
  }
  const moved = new Set(fallen.map(([key]) => key));
  const rest = all.slice(window).filter(([key]) => !moved.has(key));
  return [...inside, ...fallen, ...displaced, ...rest].slice(0, limit).map(([key, value]) => [key, value]);
}

/** Is the words' first hit clearly the answer? `sorted`: the word hits, best first. */
function strongFirst(sorted: RankInput['words']): boolean {
  const [first, second] = sorted;
  if (!first) return false;
  return first.full === true || !second || (second.score > 0 ? first.score >= STRONG_LEAD * second.score : first.score > 0);
}

/**
 * Words and meaning fused: a text's score is (1 - weight) × its word score + weight × its cosine, each as its share of its side's
 * best among the best FUSE_TOP texts (score / best – no min-max, so tiny differences stay tiny: two word hits at 1.00 and 0.99 stay
 * level, a cosine of 0.38 beside 0.45 is 0.84 and not 0); a text the words missed comes by its cosine alone; a word hit without a vector
 * yet counts the average meaning of the word hits that have one (0 while none has). The clamp then keeps the words' top KEEP_WORDS
 * (5) within the first KEEP_WITHIN (8) results – and within `limit` when that is smaller: one that fell lower moves up to the last
 * place of that window (the words' own order among those moved), the notes it displaces move right behind the window. The word guard
 * (WordGuard) is optional on top. Scores relative to the best, never rising down the list.
 */
export function fuse(words: RankInput['words'], meaning: ReadonlyMap<string, number>, limit: number, options: FuseOptions | number = {}): RankedHit[] {
  const { weight = MEANING_WEIGHT, guard = WORD_GUARD } = typeof options === 'number' ? { weight: options } : options;
  const sorted = [...words].sort((a, b) => b.score - a.score).slice(0, FUSE_TOP);
  const byWords = relative(sorted.map((hit) => [hit.key, hit.score] as const));
  const byMeaning = relative([...meaning].sort((a, b) => b[1] - a[1]));
  const known = [...byWords.keys()].flatMap((key) => (meaning.has(key) ? [byMeaning.get(key) ?? 0] : []));
  const neutral = known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : 0;
  const scores = new Map<string, { score: number; byMeaning?: true }>();
  for (const [key, value] of byWords) scores.set(key, { score: (1 - weight) * value + weight * (meaning.has(key) ? byMeaning.get(key) ?? 0 : neutral) });
  const guarded = sorted.length > 0 && (guard === 'always' || (guard === 'strong' && strongFirst(sorted)));
  const ceiling = guarded ? scores.get(sorted[0].key)!.score - 1e-9 : Infinity; // just below the words' first hit
  for (const [key, value] of byMeaning) if (!scores.has(key)) scores.set(key, { score: Math.min(weight * value, ceiling), byMeaning: true });
  const all = [...scores].sort((a, b) => b[1].score - a[1].score || (a[0] < b[0] ? -1 : 1));
  const ranked = clamp(all, sorted.map((hit) => hit.key), Math.max(1, limit));
  // a moved note keeps its place but not a higher score than the one before it (the list stays best first)
  for (let index = 1; index < ranked.length; index++) if (ranked[index][1].score > ranked[index - 1][1].score) ranked[index] = [ranked[index][0], { ...ranked[index][1], score: ranked[index - 1][1].score }];
  const best = ranked[0]?.[1].score ?? 0;
  return ranked.map(([key, value]) => ({ key, score: best > 0 ? Number(Math.max(0, value.score / best).toFixed(3)) : 0, ...(value.byMeaning ? { byMeaning: true as const } : {}) }));
}

export interface MeaningDeps {
  store: VectorStore;
  /** The embedding model now; undefined = none chosen (or the choice cannot serve). */
  embedder: () => Embedder | undefined;
  /** Removes secrets from a stored text and from a query that leaves this PC. */
  redact?: (text: string) => string;
  log?: { warn(message: string, details?: Record<string, unknown>): void };
  now?: () => number;
  /** Ends what the embedder holds (the local model's worker) at the stop. */
  release?: () => void;
  queryWaitMs?: number;
  /** The background queue rests this many times as long as its last batch took (1 = half the CPU), so it works beside the person's own work (default 0). */
  pace?: number;
  /** True while the queue must not start a batch: memory is short (turns wait for it). Queries still run. */
  paused?: () => boolean;
  /** How long a held queue waits before it asks `paused` again (default HOLD_MS). */
  holdMs?: number;
  /** The wait of a rest (default a timer). */
  sleep?: (ms: number) => Promise<void>;
}

export class Meaning {
  private readonly deps: MeaningDeps;
  private readonly now: () => number;
  private readonly pending = new Set<string>();
  private draining?: Promise<void>;
  private pausedUntil = 0;
  private queryPauseUntil = 0;
  private held?: ReturnType<typeof setTimeout>;
  private stopped = false;

  constructor(deps: MeaningDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
  }

  available(): boolean {
    return Boolean(this.embedder());
  }

  /** The word hits re-ranked by meaning (see fuse); without a model, or while its query cannot be embedded, the words as they are. */
  async rank(input: RankInput): Promise<RankResult> {
    const words = input.words.slice(0, Math.max(1, input.limit));
    const embedder = this.embedder();
    if (!embedder) return { hits: words.map(({ key, score }) => ({ key, score })), note: NO_MODEL };
    this.need(input.docs);
    const query = await this.queryVector(input.query, embedder);
    if (!query) return { hits: words.map(({ key, score }) => ({ key, score })), note: LOADING };
    const meaning = new Map<string, number>();
    for (const doc of input.docs) {
      const held = this.deps.store.get(doc.key);
      if (held?.vector && held.model === embedder.id && held.version === doc.version) meaning.set(doc.key, cosine(query, held.vector));
    }
    return { hits: fuse(input.words, meaning, input.limit, { weight: embedder.weight }) };
  }

  /** Texts without a vector of the chosen model get one in the background (the one queue). Returns how many wait. */
  need(docs: readonly MeaningDoc[]): number {
    const embedder = this.embedder();
    if (!embedder || this.stopped) return 0;
    const fresh: StoredText[] = [];
    for (const doc of docs) {
      if (this.pending.has(doc.key)) continue;
      const held = this.deps.store.get(doc.key);
      if (held?.vector && held.model === embedder.id && held.version === doc.version) continue;
      if (held?.version !== doc.version) {
        if (!doc.stored) continue; // a piece that left the store
        const text = doc.stored();
        fresh.push({ ...text, text: this.redact(text.text) });
      }
      this.pending.add(doc.key);
    }
    if (fresh.length) this.deps.store.put(fresh);
    this.drain();
    return this.pending.size;
  }

  /** Is `key` still waiting for its vector? */
  waiting(key: string): boolean {
    return this.pending.has(key);
  }

  /** Resolves when the queue is empty or paused, at the latest after `ms`. */
  async settled(ms = Number.POSITIVE_INFINITY): Promise<void> {
    const until = Date.now() + ms;
    while (this.draining) {
      const left = until - Date.now();
      if (left <= 0) return;
      await (Number.isFinite(left) ? Promise.race([this.draining, new Promise((resolve) => setTimeout(resolve, left).unref?.())]) : this.draining);
    }
  }

  stop(): void {
    this.stopped = true;
    if (this.held) clearTimeout(this.held);
    this.held = undefined;
    this.pending.clear();
    try { this.deps.release?.(); } catch { /* it ends with the process anyway */ }
  }

  private embedder(): Embedder | undefined {
    try { return this.deps.embedder(); } catch { return undefined; }
  }

  private redact(text: string): string {
    return this.deps.redact ? this.deps.redact(text) : text;
  }

  private async queryVector(query: string, embedder: Embedder): Promise<Float32Array | undefined> {
    if (this.now() < this.queryPauseUntil) return undefined;
    const text = embedder.remote ? this.redact(query) : query;
    const vector = await inTime(embedder.embed([text], 'query'), this.deps.queryWaitMs ?? QUERY_WAIT_MS).then((vectors) => vectors[0], () => undefined);
    if (!vector) this.queryPauseUntil = this.now() + QUERY_PAUSE_MS;
    return vector;
  }

  /** Memory is short (turns wait for it): the queue stops here and asks again after holdMs – nothing starts while turns wait. */
  private hold(): boolean {
    let short = false;
    try { short = this.deps.paused?.() === true; } catch { short = false; }
    if (!short) return false;
    if (!this.held) {
      this.held = setTimeout(() => { this.held = undefined; this.drain(); }, this.deps.holdMs ?? HOLD_MS);
      (this.held as { unref?: () => void }).unref?.();
    }
    return true;
  }

  /** One batch at a time until nothing waits; a failing model pauses the queue (the next need after RETRY_MS goes on). */
  private drain(): void {
    if (this.draining || this.stopped || !this.pending.size || this.now() < this.pausedUntil) return;
    this.draining = (async () => {
      while (this.pending.size && !this.stopped) {
        const embedder = this.embedder();
        if (!embedder) return;
        if (this.hold()) return;
        const keys = [...this.pending].slice(0, embedder.batch);
        const texts = keys.flatMap((key) => this.deps.store.text(key) ?? []);
        if (texts.length < keys.length) for (const key of keys) if (!texts.some((text) => text.key === key)) this.pending.delete(key);
        if (!texts.length) continue;
        let vectors: Float32Array[];
        const began = this.now();
        try {
          vectors = await inTime(embedder.embed(texts.map((text) => text.text), 'document'), BATCH_WAIT_MS);
        } catch (error) {
          this.pausedUntil = this.now() + RETRY_MS;
          this.deps.log?.warn('embedding failed; the queue waits', { error: String(error) });
          return;
        }
        texts.forEach((text, index) => {
          if (vectors[index]?.length) this.deps.store.setVector(text.key, text.version, embedder.id, toInt8(vectors[index]));
          this.pending.delete(text.key);
        });
        const rest = Math.min(MAX_REST_MS, Math.max(0, this.now() - began) * (this.deps.pace ?? 0));
        if (rest > 0) await (this.deps.sleep ?? sleep)(rest);
      }
    })().catch((error: unknown) => {
      this.deps.log?.warn('the embedding queue stopped', { error: String(error) });
    }).finally(() => { this.draining = undefined; });
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms).unref?.(); });

/** The work's answer, or a rejection when it takes longer than `ms` (the work goes on; a late failure is nobody's error). */
function inTime<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('The embedding model did not answer in time.')), ms); (timer as { unref?: () => void }).unref?.(); });
  work.catch(() => undefined);
  return Promise.race([work, late]).finally(() => { if (timer) clearTimeout(timer); });
}
