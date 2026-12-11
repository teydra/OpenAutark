// Meaning as a ranking inside the one word search (Quests 20.11.2026; owner 01.11.: vectors are the search, 20.11.: "intelligente
// Wortsuche … so einfach wie möglich"; 11.12.2026: "standardmäßig ist immer eine intelligente Wortsuche drin … keine einfache
// Wortabgleichung"). A search finds by its words (knowledge/words.ts); while an embedding model is on (models/embeddings.ts – by
// default this PC's own, vectors/local-catalog.ts), rank() embeds only the query and fuses each text's word score and cosine
// (fuse): both sides scaled 0..1 over their best FUSE_TOP texts, meaning weighted MEANING_WEIGHT, words the rest – so a text the
// words missed comes by its meaning, and a text the words rank first keeps its lead unless meaning clearly disagrees.
// Measured 11.12.2026 (126 questions over 1,178 real memory notes, right note first / in the top 5): words alone 41/54, the old raw
// sum of word score and cosine with MiniLM 46/64, this fusion with bekko-embedding-v1-a8m 62-66/87-91 (the raw sum and rank fusion
// throw most of that gain away). Without a model nothing here runs and the words stand alone.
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
/** The share of meaning in the fused score; the words keep the rest. Bench (126 queries, 1,178 notes) for Standard: 0.7 = 62/89 with 3 first places lost to the words, 0.85 = 64/91 with 4; a model can name its own (Small: 0.5). */
export const MEANING_WEIGHT = 0.7;
/** Each side counts its best texts only, scaled from its worst of them (0) to its best (1). */
export const FUSE_TOP = 50;
const RETRY_MS = 5 * 60_000;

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

/** The best FUSE_TOP of `list` (best first) scaled from the worst of them (0) to the best (1); all equal: all 1. */
function scaled(list: ReadonlyArray<readonly [string, number]>): Map<string, number> {
  const top = list.slice(0, FUSE_TOP);
  const high = top[0]?.[1] ?? 0;
  const low = top[top.length - 1]?.[1] ?? 0;
  return new Map(top.map(([key, value]) => [key, high > low ? (value - low) / (high - low) : 1]));
}

/**
 * Words and meaning fused: a text's score is (1 - weight) × its word score + weight × its cosine, each scaled over its side's best
 * FUSE_TOP texts (0 where a text is not among them); a text the words missed comes by its cosine alone; a word hit without a vector
 * yet counts the average meaning of the word hits that have one (0 while none has). Scores relative to the best.
 */
export function fuse(words: RankInput['words'], meaning: ReadonlyMap<string, number>, limit: number, weight = MEANING_WEIGHT): RankedHit[] {
  const byWords = scaled([...words].sort((a, b) => b.score - a.score).map((hit) => [hit.key, hit.score] as const));
  const byMeaning = scaled([...meaning].sort((a, b) => b[1] - a[1]));
  const known = [...byWords.keys()].flatMap((key) => (meaning.has(key) ? [byMeaning.get(key) ?? 0] : []));
  const neutral = known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : 0;
  const scores = new Map<string, { score: number; byMeaning?: true }>();
  for (const [key, value] of byWords) scores.set(key, { score: (1 - weight) * value + weight * (meaning.has(key) ? byMeaning.get(key) ?? 0 : neutral) });
  for (const [key, value] of byMeaning) if (!scores.has(key)) scores.set(key, { score: weight * value, byMeaning: true });
  const ranked = [...scores].sort((a, b) => b[1].score - a[1].score || (a[0] < b[0] ? -1 : 1)).slice(0, Math.max(1, limit));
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
  /** A rest after each batch of the background queue, so the embedding works beside the person's own work (default none). */
  paceMs?: number;
}

export class Meaning {
  private readonly deps: MeaningDeps;
  private readonly now: () => number;
  private readonly pending = new Set<string>();
  private draining?: Promise<void>;
  private pausedUntil = 0;
  private queryPauseUntil = 0;
  private stopped = false;

  constructor(deps: MeaningDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
  }

  available(): boolean {
    return Boolean(this.embedder());
  }

  /** The word hits re-ranked by meaning (see blend); without a model, or while its query cannot be embedded, the words as they are. */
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
    return { hits: fuse(input.words, meaning, input.limit, embedder.weight) };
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

  /** One batch at a time until nothing waits; a failing model pauses the queue (the next need after RETRY_MS goes on). */
  private drain(): void {
    if (this.draining || this.stopped || !this.pending.size || this.now() < this.pausedUntil) return;
    this.draining = (async () => {
      while (this.pending.size && !this.stopped) {
        const embedder = this.embedder();
        if (!embedder) return;
        const keys = [...this.pending].slice(0, embedder.batch);
        const texts = keys.flatMap((key) => this.deps.store.text(key) ?? []);
        if (texts.length < keys.length) for (const key of keys) if (!texts.some((text) => text.key === key)) this.pending.delete(key);
        if (!texts.length) continue;
        let vectors: Float32Array[];
        try {
          vectors = await inTime(embedder.embed(texts.map((text) => text.text), 'document'), BATCH_WAIT_MS);
        } catch (error) {
          this.pausedUntil = this.now() + RETRY_MS;
          this.deps.log?.warn('embedding failed; the queue waits', { error: String(error) });
          return;
        }
        texts.forEach((text, index) => {
          if (vectors[index]) this.deps.store.setVector(text.key, text.version, embedder.id, toInt8(vectors[index]));
          this.pending.delete(text.key);
        });
        if (this.deps.paceMs) await new Promise((resolve) => setTimeout(resolve, this.deps.paceMs).unref?.());
      }
    })().catch((error: unknown) => {
      this.deps.log?.warn('the embedding queue stopped', { error: String(error) });
    }).finally(() => { this.draining = undefined; });
  }
}

/** The work's answer, or a rejection when it takes longer than `ms` (the work goes on; a late failure is nobody's error). */
function inTime<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('The embedding model did not answer in time.')), ms); (timer as { unref?: () => void }).unref?.(); });
  work.catch(() => undefined);
  return Promise.race([work, late]).finally(() => { if (timer) clearTimeout(timer); });
}
