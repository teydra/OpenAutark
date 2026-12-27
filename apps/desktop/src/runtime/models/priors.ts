// Curated model priors (resources/model-priors.json): OUR judgement per model and task category – the one score source
// of routing. Optional curated list prices (`priceInputPerM`/`priceOutputPerM`, USD per 1M tokens; `priceCachedInputPerM` for
// cached input, `priceCacheWritePerM` for input written into the cache) price paid turns whose provider reported no cost (PR9, models/pricing.ts). B-078 (D16): `smarts` – how capable
// a model is overall, 0..100 (curated from public rankings), and relCost derived from both list prices when the entry sets
// none (relCostOfPrices), so price and relative cost never drift apart. An agent may refresh the file from public benchmarks.
// A model newer than every curated version of its family (claude-fable-5-3 while the file knows claude-fable-5-2) takes
// its newest predecessor's entry without its name and prices, its note marked as the predecessor's (forNewer): a provider's new release is scored, tiered and
// routed like the model it follows from the day it appears; the daily price list prices it.
// 14.11. (global model rating): Priors.shipped is the one priors object of the process – the catalog, routing and turn
// pricing hold it –, and a newer global copy from openautark.com (priors-feed.ts) replaces its entries in place (adopt).
// Owns: loading/validating the file, glob matching of model ids, the category list, the price and smarts
// fields, the predecessor lookup and the once-per-process priors object (Priors.shipped).
// Never: the shipped file carries third-party benchmark data; the global copy carries no Artificial Analysis data, only the
// model table's averaged scores and each test's own costs, attributed (scripts/model-priors/generate.mts; 21.12.2026,
// Stanislaus: the feed publishes no AA column). An older copy's aaIndex/aaDetails are ignored.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { COST_TESTS, SCORE_SOURCES, type Effort, type ModelCaps, type ModelInfo, type ModelScores } from '../../shared/model/providers.ts';
import type { Strength } from '../contracts.ts';
import { effortRank, normalizeEffort, normalizeEfforts } from './efforts.ts';
import { compareVersions, familyOf } from '../../shared/model/family.ts';

export interface PriorEntry {
  match: string;
  name?: string;
  tier?: ModelInfo['tier'];
  relCost?: number; // 0..1 relative marginal price
  caps?: ModelCaps;
  efforts?: Effort[];
  defaultEffort?: Effort;
  strengths: Record<string, number>;
  note?: string;
  /** Addition (PR9): curated list price in USD per 1M input/output tokens (only verified prices). */
  priceInputPerM?: number;
  priceOutputPerM?: number;
  /** The list price per 1M cached input tokens (cache reads), only verified ones: the cached part of an attempt's input counts at it (pricing.ts). */
  priceCachedInputPerM?: number;
  /** Package C (17.11.2026): the list price per 1M input tokens written into the cache (Claude: the 1-hour write), only verified ones (pricing.ts). */
  priceCacheWritePerM?: number;
  /** B-078: overall capability 0..100 (curated; a person's request weighs it against the price, routing/person-turn.ts). */
  smarts?: number;
  /** Only from forNewer: the entry is the predecessor's, its note one about that model. */
  newer?: true;
}

/** relCost 1.0 = this blended list price per 1M tokens (Fable 5.1 and GPT-6 Astra). */
const FULL_PRICE_PER_M = 20;

/** Relative cost 0..1 from list prices: (3 × input + output) / 4 per 1M (a typical agent turn reads far more than it writes), $20 = 1. */
export function relCostOfPrices(inputPerM: number, outputPerM: number): number {
  const blended = (3 * inputPerM + outputPerM) / 4;
  return Math.round(Math.max(0, Math.min(1, blended / FULL_PRICE_PER_M)) * 1000) / 1000;
}

export interface PriorsData {
  version: string;
  categories: Record<string, string>;
  models: PriorEntry[];
  /** 20.12.2026: the model table's row per model base (scripts/model-priors/table.mts, written into the feed by generate.mts); only the feed carries it. */
  scores?: Record<string, ModelScores>;
  /** 24.12.2026: what each model is good for per model base, written by a rule from others' measurements (scripts/model-priors/about.mts); only the feed carries it. */
  notes?: Record<string, string>;
}

/** Task categories the router knows (mode files use exactly these strings). */
export const CATEGORIES = [
  'chat', 'manager-planner', 'personal-assistant', 'video-animation', 'frontend-ui', 'computer-use', 'research', 'writing',
  'social-media', 'business-workflows', 'coding', 'cheap-chat', 'decision', 'embeddings',
] as const;

export const TIERS: ReadonlySet<string> = new Set(['local', 'small', 'strong', 'frontier']);

/** A plausible list price per 1M tokens (0 = free), else undefined. */
function price(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 10_000 ? value : undefined;
}

/** Shipped priors per resources folder, read once (PR9: pricing reads them on every turn). */
const shipped = new Map<string, Priors>();

/** Family key without context-length words ("claude-fable-1m" → "claude-fable"): a 1M variant follows the same predecessor. */
function familyKey(model: string): { key: string; version: number[] } {
  const { family, version } = familyOf(model);
  return { key: family.split('-').filter((word) => !/^\d+[km]$/.test(word)).join('-'), version };
}

/** A "-" between two digits also stands for a ".": Anthropic writes claude-opus-5-6, OpenRouter claude-opus-5.6. Not the other way round: qwen3-8b is no qwen3.8. */
function globToRegExp(glob: string): RegExp {
  return new RegExp(`^${glob.toLowerCase().split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/(?<=\d)-(?=\d)/g, '[-.]')).join('.*')}$`);
}

export class Priors {
  data: PriorsData;
  private compiled: Array<{ entry: PriorEntry; pattern: RegExp }>;
  /** Family key → the entry of its newest curated version (patterns "<model id>*" with a version only). */
  private newest: Map<string, { version: number[]; entry: PriorEntry }> | undefined;

  constructor(data: PriorsData) {
    this.data = data;
    this.compiled = data.models.map(entry => ({ entry, pattern: globToRegExp(entry.match) }));
  }

  /**
   * Takes another copy's entries in place, so everyone holding this object reads them from now on (priors-feed.ts). The
   * copy's models are the list; a field it does not carry for one of them stays as it is here (package C, 17.11.2026: the
   * cached-read and cache-write prices of the Claude models survive a copy built before the generator lists them).
   */
  adopt(next: Priors): void {
    const before = new Map(this.data.models.map((entry) => [entry.match, entry]));
    const models = next.data.models.map((entry) => {
      const old = before.get(entry.match);
      if (!old) return entry;
      const merged = { ...entry };
      for (const [field, value] of Object.entries(old)) {
        if (merged[field as keyof PriorEntry] === undefined) (merged as Record<string, unknown>)[field] = value;
      }
      return merged;
    });
    this.data = { ...next.data, models };
    this.compiled = models.map((entry) => ({ entry, pattern: globToRegExp(entry.match) }));
    this.newest = undefined;
  }

  /**
   * The entry of the newest curated version of the model's family when the model is newer than all of them, without the
   * predecessor's name and prices (and the relative cost derived from them), its note marked as the predecessor's;
   * undefined otherwise.
   */
  forNewer(model: string): PriorEntry | undefined {
    if (!this.newest) {
      this.newest = new Map();
      for (const entry of this.data.models) {
        const stem = entry.match.replace(/\*$/, '');
        if (!stem || stem.includes('*') || stem.includes(':')) continue;
        const { key, version } = familyKey(stem);
        const known = this.newest.get(key);
        if (key && version.length && (!known || compareVersions(version, known.version) > 0)) this.newest.set(key, { version, entry });
      }
    }
    const { key, version } = familyKey(model);
    const before = this.newest.get(key);
    if (!before || !version.length || compareVersions(version, before.version) <= 0) return undefined;
    const priced = before.entry.priceInputPerM !== undefined || before.entry.priceOutputPerM !== undefined;
    const inherited: PriorEntry = { ...before.entry, strengths: { ...before.entry.strengths } };
    delete inherited.name;
    delete inherited.priceInputPerM;
    delete inherited.priceOutputPerM;
    delete inherited.priceCachedInputPerM;
    delete inherited.priceCacheWritePerM;
    // Our practice line is about the predecessor: a new model shows it as that, so every model in the list has a description
    // from the day it appears (20.12.2026, "Beschreibungen für die Modelle aus den ganzen Quellen"); what the public list says
    // of the new one comes first (catalog-merge.ts noteFor).
    inherited.newer = true;
    if (before.entry.note) inherited.note = `${before.entry.name ?? before.entry.match.replace(/\*$/, '')} before it: ${before.entry.note}`;
    if (priced) delete inherited.relCost;
    return inherited;
  }

  /** The model table's row of a model (its id as the engine lists it, e.g. "gpt-6.2-sol" or "anthropic/claude-opus-5-5", by its base); undefined when the table has none. */
  scoresOf(model: string): ModelScores | undefined {
    return this.data.scores?.[baseOf(model.slice(model.lastIndexOf('/') + 1))];
  }

  /** What the feed says a model is good for (its id as for scoresOf); undefined when it has no text for it. */
  noteOf(model: string): string | undefined {
    return this.data.notes?.[baseOf(model.slice(model.lastIndexOf('/') + 1))];
  }

  /** Is an entry's note one of the feed's texts? Those speak of the hosted model; the entries carry them for apps from before 24.12.2026. */
  wrote(note: string | undefined): boolean {
    return note !== undefined && Object.values(this.data.notes ?? {}).includes(note);
  }

  /** How strong a model is (routing/stand-in.ts). A version the model table has no row for yet counts as its newest predecessor there: a new release is benchmarked weeks later. */
  strengthOf(model: string): Strength {
    const smarts = (this.forModel(model) ?? this.forNewer(model))?.smarts;
    const overall = (this.scoresOf(model) ?? this.scoresBefore(model))?.overall;
    return { ...(smarts !== undefined ? { smarts } : {}), ...(overall !== undefined ? { overall } : {}) };
  }

  /** The model table's row of the newest older version of the model's family. */
  private scoresBefore(model: string): ModelScores | undefined {
    const { key, version } = familyKey(model);
    let before: { version: number[]; row: ModelScores } | undefined;
    for (const entry of version.length && this.data.scores ? this.data.models : []) {
      const stem = entry.match.replace(/\*$/, '');
      if (stem.includes('*') || stem.includes(':')) continue;
      const other = familyKey(stem);
      if (other.key !== key || !other.version.length || compareVersions(other.version, version) >= 0) continue;
      if (before && compareVersions(other.version, before.version) <= 0) continue;
      const row = this.scoresOf(stem);
      if (row) before = { version: other.version, row };
    }
    return before?.row;
  }

  /** First entry whose pattern matches the provider model id (or `provider:model`). */
  forModel(model: string, id?: string): PriorEntry | undefined {
    const value = model.toLowerCase();
    const full = id?.toLowerCase();
    return this.compiled.find(({ pattern }) => pattern.test(value) || (full !== undefined && pattern.test(full)))?.entry;
  }

  static empty(): Priors {
    return new Priors({ version: 'none', categories: {}, models: [] });
  }

  static parse(json: unknown): Priors {
    const raw = (json ?? {}) as Partial<PriorsData> & { models?: unknown[] };
    const models: PriorEntry[] = [];
    for (const item of Array.isArray(raw.models) ? raw.models : []) {
      const value = item as unknown as Record<string, unknown>;
      if (typeof value.match !== 'string' || !value.match) continue;
      const strengths: Record<string, number> = {};
      for (const [category, strength] of Object.entries((value.strengths ?? {}) as Record<string, unknown>)) {
        if (typeof strength === 'number' && Number.isFinite(strength)) strengths[category] = Math.max(-1, Math.min(1, strength));
      }
      const prices = pricesOf(value);
      const derived = prices.priceInputPerM !== undefined && prices.priceOutputPerM !== undefined ? relCostOfPrices(prices.priceInputPerM, prices.priceOutputPerM) : undefined;
      const smarts = typeof value.smarts === 'number' && Number.isFinite(value.smarts) ? Math.round(Math.max(0, Math.min(100, value.smarts))) : undefined;
      models.push({
        match: value.match,
        name: typeof value.name === 'string' ? value.name : undefined,
        tier: typeof value.tier === 'string' && TIERS.has(value.tier) ? value.tier as ModelInfo['tier'] : undefined,
        relCost: typeof value.relCost === 'number' ? Math.max(0, Math.min(1, value.relCost)) : derived,
        caps: value.caps && typeof value.caps === 'object' ? value.caps as ModelCaps : undefined,
        efforts: Array.isArray(value.efforts) ? normalizeEfforts(value.efforts) : undefined,
        defaultEffort: normalizeEffort(value.defaultEffort),
        strengths,
        note: typeof value.note === 'string' ? withoutInputs(value.note) : undefined, // '' stays: adopt then drops an app's old hand-written text
        ...prices,
        ...(smarts !== undefined ? { smarts } : {}),
      });
    }
    // an older copy's aaIndex/aaDetails (before 21.12.2026) are not read: the app carries no Artificial Analysis column
    const scores: Record<string, ModelScores> = Object.create(null);
    for (const [base, row] of Object.entries(raw.scores && typeof raw.scores === 'object' ? raw.scores : {})) {
      const clean = /^[a-z0-9]{1,80}$/.test(base) ? scoresRow(row) : undefined;
      if (clean) scores[base] = clean;
    }
    const notes: Record<string, string> = Object.create(null);
    for (const [base, value] of Object.entries(raw.notes && typeof raw.notes === 'object' ? raw.notes : {})) {
      const clean = /^[a-z0-9]{1,80}$/.test(base) ? noteText(typeof value === 'string' ? withoutInputs(value) : value) : undefined;
      if (clean) notes[base] = clean;
    }
    return new Priors({
      version: typeof raw.version === 'string' ? raw.version : 'unknown',
      categories: raw.categories && typeof raw.categories === 'object' ? raw.categories as Record<string, string> : {},
      models,
      ...(Object.keys(scores).length ? { scores } : {}),
      ...(Object.keys(notes).length ? { notes } : {}),
    });
  }

  /** `<resources>/model-priors.json`, loaded once per process – the one priors object, a newer global copy adopted into it; no folder (tests) → empty priors. */
  static shipped(resources: string | undefined, onError?: (error: unknown) => void): Priors {
    if (!resources) return Priors.empty();
    let priors = shipped.get(resources);
    if (!priors) shipped.set(resources, (priors = Priors.load(path.join(resources, 'model-priors.json'), onError)));
    return priors;
  }

  /** Loads the file; a missing/broken file yields empty priors (routing still works, without judgement). */
  static load(file: string, onError?: (error: unknown) => void): Priors {
    try {
      return Priors.parse(JSON.parse(readFileSync(file, 'utf8')));
    } catch (error) {
      onError?.(error);
      return Priors.empty();
    }
  }
}

/**
 * What a model tested only below its top effort counts for more in the order, never in a figure shown (24.12.2026, Stanislaus:
 * Fable 5.2, tested at max, stood above the newer Opus 5.6, tested only at high). High to max brought the 11 models of the
 * table with an overall at both a median of 3.5 points and a mean of 4.4; xhigh to max only 1.5 (8 models), so a model
 * tested at xhigh gets nothing.
 */
const HIGH_TO_MAX = 4;
/** The overall the prompt's table is ordered by, and the models' texts go by (scripts/model-priors/about.mts): the best one measured at an effort the route takes, from its rated one up; undefined without one. `untested` 0: the measured score alone. */
export function orderScore(scores: Pick<ModelScores, 'overall' | 'effort' | 'efforts'> | undefined, efforts: readonly Effort[], untested = HIGH_TO_MAX): number | undefined {
  if (scores?.overall === undefined) return undefined;
  const { effort, overall } = scores;
  if (!effort) return overall;
  const higher = efforts.filter((other) => effortRank(other) > effortRank(effort));
  const measured = (scores.efforts ?? []).filter((entry) => higher.includes(entry.effort)).map((entry) => entry.overall);
  if (measured.length) return Math.max(overall, ...measured);
  return overall + (higher.includes('max') && effortRank(effort) <= effortRank('high') ? untested : 0);
}

/** A score on the model table's 0–100 scale: at most 100, below 0 allowed (under the end of the scale), rounded to a tenth. */
function scoreValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= -100 && value <= 100 ? Math.round(value * 10) / 10 : undefined;
}

/** Longest note taken from the feed: it stands in one cell of the table the AI reads. */
export const NOTE_MAX = 300;

/** A feed text without what the maker's API takes (feeds up to 27.12.2026): what reaches the model on its route here can differ, and models/hears.ts says it. */
function withoutInputs(note: string): string {
  return note.split('; ').filter((part) => part.trim() && !/^(?:multimodal \([^)]*\)|text only)$/.test(part)).join('; ');
}

/** An effort note fit for one table cell: one line, no "|", at most NOTE_MAX characters – a longer one ends after its
 *  last whole part that fits (steps apart by " · ", the tests of a step or the boards of a firsts cell by "; "), else
 *  at the limit, then "…"; undefined when nothing is left. */
export function noteText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/[\r\n|]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (text.length <= NOTE_MAX) return text || undefined;
  const head = text.slice(0, NOTE_MAX - 1);
  const cut = Math.max(head.lastIndexOf(' · '), head.lastIndexOf('; '));
  return `${cut > 0 ? head.slice(0, cut) : head}…`;
}

/** One row of the model table as the feed carries it, checked field by field; undefined without an overall score above 0. */
function scoresRow(value: unknown): ModelScores | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const row = value as Record<string, unknown>;
  const overall = scoreValue(row.overall);
  if (overall === undefined || overall <= 0) return undefined;
  const intelligence = scoreValue(row.intelligence), effort = normalizeEffort(row.effort);
  const by: ModelScores['by'] = {};
  for (const id of SCORE_SOURCES) {
    const score = scoreValue((row.by as Record<string, unknown> | undefined)?.[id]);
    if (score !== undefined) by[id] = score;
  }
  const list = (items: unknown) => (Array.isArray(items) ? items : []).filter((item): item is Record<string, unknown> => !!item && typeof item === 'object');
  const costsOf = <Test extends string>(items: unknown, tests: readonly Test[]) => list(items).flatMap((item) => {
    const dollars = price(item.dollars), at = normalizeEffort(item.effort), test = tests.find((id) => id === item.test);
    return dollars === undefined || !test ? [] : [{ test, ...(at ? { effort: at } : {}), dollars }];
  });
  // each test's own dollars; a row from before 21.12.2026 has only `costs`, Arena's – its items marked derived were worked
  // out from DeepSWE and are another scheme, so they are dropped (one column, one scheme)
  const taskCosts = Array.isArray(row.taskCosts)
    ? costsOf(row.taskCosts, COST_TESTS)
    : list(row.costs).flatMap((item): ModelScores['taskCosts'] => {
      const dollars = price(item.dollars), at = normalizeEffort(item.effort);
      return dollars === undefined || item.derived === true ? [] : [{ test: 'arena', ...(at ? { effort: at } : {}), dollars }];
    });
  const solved = costsOf(row.solved, SCORE_SOURCES);
  const guess = (row.estimated ?? {}) as Record<string, unknown>;
  const estimated = { taskCosts: costsOf(guess.taskCosts, COST_TESTS), solved: costsOf(guess.solved, SCORE_SOURCES) };
  const votes = typeof row.votes === 'number' && Number.isFinite(row.votes) && row.votes > 0 && row.votes < 10_000 ? Math.round(row.votes) : undefined;
  const efforts = list(row.efforts).flatMap((item): NonNullable<ModelScores['efforts']> => {
    const at = normalizeEffort(item.effort), score = scoreValue(item.overall), smart = scoreValue(item.intelligence);
    return at && at !== effort && score !== undefined && score > 0 ? [{ effort: at, overall: score, ...(smart !== undefined ? { intelligence: smart } : {}) }] : [];
  });
  const note = noteText(row.note), firsts = noteText(row.firsts);
  return {
    overall, ...(intelligence !== undefined ? { intelligence } : {}), ...(effort ? { effort } : {}), ...(efforts.length ? { efforts } : {}), ...(note ? { note } : {}),
    by, taskCosts, solved, ...(estimated.taskCosts.length || estimated.solved.length ? { estimated } : {}), ...(votes !== undefined ? { votes } : {}), ...(firsts ? { firsts } : {}),
  };
}

function pricesOf(value: Record<string, unknown>): Pick<PriorEntry, 'priceInputPerM' | 'priceOutputPerM' | 'priceCachedInputPerM' | 'priceCacheWritePerM'> {
  const input = price(value.priceInputPerM);
  const output = price(value.priceOutputPerM);
  const cached = price(value.priceCachedInputPerM);
  const write = price(value.priceCacheWritePerM);
  return {
    ...(input !== undefined ? { priceInputPerM: input } : {}), ...(output !== undefined ? { priceOutputPerM: output } : {}),
    ...(cached !== undefined ? { priceCachedInputPerM: cached } : {}), ...(write !== undefined ? { priceCacheWritePerM: write } : {}),
  };
}

// Model names as the benchmark sources write them and as our engines list them, brought to one base (08.12.2026, model
// ratings feed): "GPT-6.2 Sol (Xhigh)", "gpt-6-2-sol-xhigh" and our id "gpt-6.2-sol" are all gpt62sol. The table scripts
// (scripts/model-priors/*) match one model's names across their sources by it and key the feed's model table by it, and
// the app looks a model's row up by it (Priors.scoresOf).
// Owns: the base and the effort word of a name. Never: fetches, or decides what a model is worth.
const EFFORT_WORDS = new Set(['max', 'maximum', 'xhigh', 'x-high', 'high', 'medium', 'low', 'minimal', 'none']);
const NOISE_WORDS = new Set(['fallback', 'reasoning', 'non', 'thinking', 'adaptive', 'with', 'default']);

/** A model's base name: variants in parentheses or brackets and trailing effort, noise and date words dropped, letters and digits only ("GPT-6.1 Sol (xhigh)", "gpt-6-1-sol-xhigh" → gpt61sol). */
export function baseOf(text: string): string {
  const tokens = text.toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').split(/[^a-z0-9]+/).filter(Boolean);
  while (tokens.length > 1 && (EFFORT_WORDS.has(tokens[tokens.length - 1]) || NOISE_WORDS.has(tokens[tokens.length - 1]) || /^\d{4,}$/.test(tokens[tokens.length - 1]))) tokens.pop();
  return tokens.join('');
}

/** The effort a source's model name or slug names: "(max, fallback)" → max, "(Non-reasoning)" → none, "…-xhigh" → xhigh. */
export function effortOf(text: string): Effort | undefined {
  const lower = text.toLowerCase();
  if (/non[-\s]?reasoning/.test(lower)) return 'none';
  for (const group of lower.matchAll(/\(([^)]*)\)/g)) {
    for (const word of group[1].split(/[\s,;/]+/)) if (EFFORT_WORDS.has(word)) return normalizeEffort(word);
  }
  const tokens = lower.split(/[^a-z0-9]+/).filter(Boolean);
  while (tokens.length > 1 && NOISE_WORDS.has(tokens[tokens.length - 1])) tokens.pop();
  return tokens.length > 1 && EFFORT_WORDS.has(tokens[tokens.length - 1]) ? normalizeEffort(tokens[tokens.length - 1]) : undefined;
}
