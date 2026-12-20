// Builds the global model rating that openautark.com serves as /model-priors.json (14.11., Unterbewusstsein v1 point 4;
// the app loads it once a day, apps/desktop/src/runtime/models/priors-feed.ts): our judgement from
// apps/desktop/resources/model-priors.json – tier, strengths, smarts, notes, efforts, caps, unchanged – with the list prices
// of Artificial Analysis' model data (GET /api/v2/language/models/free) for every hosted model AA lists under the same
// name. An AA list price replaces ours (and a hand-set relCost, which the app then derives from the prices); a read
// (cached input) price of ours stays – it is the CLI's own, measured – and AA's fills it only where we have none; our smarts stay
// ours – AA's intelligence index goes beside them as one table `aaIndex` (08.12.2026): model base (priors.ts) → the index of
// its best effort variant, for every model AA rates, so a new model carries it before we rate it (models.list "AA n"); the AA
// models we do not rate yet are listed in the report, so the judgement can follow by hand. Local models (tier 'local') keep their entries: AA's rows are hosted variants.
// Beside them the table scores (20.12.2026): model base → the model table of table.mts (overall score of all sources on AA's
// scale, each open source's score on it, cost per task and per solved task, people's votes) – from --table <table.json>, by
// default the last good model-table.json beside this file; models.list and the prompt's model table show it.
// Run daily by .github/workflows/model-priors.yml (08.12.2026): it builds the file with the AA key (GitHub secret
// ARTIFICIAL_ANALYSIS_API_KEY), puts it into the R2 bucket openautark-feeds as model-priors.json, and the site's worker
// serves that object at https://openautark.com/model-priors.json (apps/website/worker/worker.mjs). By hand, never in tests:
//   ARTIFICIAL_ANALYSIS_API_KEY=… node scripts/model-priors/generate.mts --out <file>
//   node scripts/model-priors/generate.mts --out <file>                             (no key: our judgement alone)
//   node scripts/model-priors/generate.mts --fixture <recorded answer> --out <file> (no network; --out required)
// An AA price more than PRICE_JUMP× away from our own verified price is kept out and reported (a wrong match).
// Owns: the AA fetch, the mapping of AA rows onto our entries, the merge and the written file. Never: prints or writes
// the key (it only goes to AA in the x-api-key header), changes the shipped priors, or deploys.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { SCORE_SOURCES, type Effort, type ModelScores } from '../../apps/desktop/src/shared/model/providers.ts';
import { effortRank, normalizeEffort } from '../../apps/desktop/src/runtime/models/efforts.ts';
import { feedCopy } from '../../apps/desktop/src/runtime/models/priors-feed.ts';
import { baseOf, effortOf, noteText } from '../../apps/desktop/src/runtime/models/priors.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SHIPPED = path.resolve(here, '../../apps/desktop/resources/model-priors.json');
/** The last good model table: a copy of table.mts's table-open.json, without AA's own figures; committed by hand, the workflow builds a fresh table.json. */
export const TABLE = path.resolve(here, 'model-table.json');
export const AA_URL = 'https://artificialanalysis.ai/api/v2/language/models/free';
export const KEY_ENV = 'ARTIFICIAL_ANALYSIS_API_KEY';
export const ATTRIBUTION = 'Model data: Artificial Analysis (https://artificialanalysis.ai)';
const MAX_PAGES = 20;
const TIMEOUT_MS = 20_000;
const MAX_PRICE = 10_000;

/** Our judgement as the shipped file has it (entries kept raw, so every field passes through). */
export interface Judgment { version: string; categories: Record<string, string>; models: Array<Record<string, unknown>> }
/** The file the site serves; aaIndex: AA's intelligence index per model base (priors.ts baseOf), its best effort variant. */
export interface Feed { $source: string; version: string; categories: Record<string, string>; models: Array<Record<string, unknown>>; aaIndex?: Record<string, number>; scores?: Record<string, ModelScores> }
/** One AA row (one effort variant of one model). */
/** `taskCost`: US dollars per task of AA's intelligence index at this effort (its cost to run the index, per task). */
export interface AaRow { name: string; bases: string[]; effort?: Effort; intelligence?: number; input?: number; output?: number; cached?: number; taskCost?: number }
export type AaFetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined; // AA: null = not measured
}

function price(value: unknown): number | undefined {
  const number = num(value);
  return number !== undefined && number > 0 && number <= MAX_PRICE ? number : undefined;
}

/** One page of AA's answer (`{ data: [...] }`) → rows; items without a name or slug are skipped. */
export function parseAaPage(json: unknown): AaRow[] {
  const data = record(json).data;
  return (Array.isArray(data) ? data : []).flatMap((item): AaRow[] => {
    const raw = record(item);
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    const slug = typeof raw.slug === 'string' ? raw.slug.trim() : '';
    if (!name && !slug) return [];
    const pricing = record(raw.pricing);
    const taskCost = price(record(record(raw.artificial_analysis_intelligence_index_cost).cost_per_task).total_cost);
    return [{
      name: name || slug,
      bases: [...new Set([name, slug].filter(Boolean).map(baseOf))],
      effort: effortOf(name) ?? effortOf(slug),
      intelligence: num(record(raw.evaluations).artificial_analysis_intelligence_index),
      input: price(pricing.price_1m_input_tokens),
      output: price(pricing.price_1m_output_tokens),
      cached: price(pricing.price_1m_cache_hit_tokens),
      ...(taskCost !== undefined ? { taskCost } : {}),
    }];
  });
}

/** The base an entry's AA rows must have: its id or its "<id>*" glob; none for globs elsewhere and per-provider entries. */
export function stemOf(match: string): string | undefined {
  const stem = match.endsWith('*') ? match.slice(0, -1) : match;
  return !stem || stem.includes('*') || stem.includes(':') ? undefined : baseOf(stem);
}

/** Rows nearest to the wanted effort first (ties go to the higher effort). */
function byEffort(rows: readonly AaRow[], wanted: Effort): AaRow[] {
  const rank = effortRank(wanted);
  const distance = (row: AaRow) => {
    const delta = effortRank(row.effort ?? 'medium') - rank;
    return Math.abs(delta) - (delta > 0 ? 0.1 : 0);
  };
  return [...rows].sort((a, b) => distance(a) - distance(b));
}

function priceText(entry: Record<string, unknown>): string {
  const input = num(entry.priceInputPerM);
  const output = num(entry.priceOutputPerM);
  if (input === undefined && output === undefined) return '–';
  const cached = num(entry.priceCachedInputPerM);
  return `${input ?? '–'}/${output ?? '–'}${cached !== undefined ? ` (cached ${cached})` : ''}`;
}

/** How far an AA price may move from ours in one step before it counts as a wrong match (a mini or old variant under our name). */
export const PRICE_JUMP = 5;

/** Why an AA price is kept out (more than PRICE_JUMP× above or below our own verified price), else undefined. */
export function offPrice(entry: Record<string, unknown>, row: AaRow): string | undefined {
  for (const [ours, theirs, side] of [[num(entry.priceInputPerM), row.input, 'input'], [num(entry.priceOutputPerM), row.output, 'output']] as const) {
    if (ours === undefined || ours <= 0 || theirs === undefined) continue;
    if (theirs > ours * PRICE_JUMP || theirs < ours / PRICE_JUMP) return `${side} ${theirs} against our ${ours} (more than ${PRICE_JUMP}x apart, ${row.name})`;
  }
  return undefined;
}

/** AA's index per model base: the best effort variant of each (what the model reaches at its strongest setting), so models compare on one footing. */
export function aaIndexTable(rows: readonly AaRow[]): Record<string, number> {
  const table: Record<string, number> = {};
  for (const row of rows) {
    if (row.intelligence === undefined || row.intelligence <= 0 || row.intelligence > 100) continue;
    for (const base of row.bases) if (base && (table[base] ?? -1) < row.intelligence) table[base] = row.intelligence;
  }
  return Object.fromEntries(Object.entries(table).sort(([a], [b]) => a.localeCompare(b)));
}

/** Three significant digits: a small cost never reads as 0. */
const cents = (usd: number) => Number(usd.toPrecision(3));
/** A score to one decimal, as the app keeps it. */
const tenth = (value: number) => Math.round(value * 10) / 10;

/**
 * The model table's rows (table.mts table.json) per model base, as the app reads them (priors.ts scoresOf); a row whose key
 * carries a version beside the base (two snapshots of one model) is left out, as the app could not tell them apart.
 */
export function scoresTable(json: unknown): Record<string, ModelScores> {
  const rows = record(json).rows;
  const table: Record<string, ModelScores> = {};
  for (const raw of Array.isArray(rows) ? rows : []) {
    const row = record(raw);
    const overall = num(row.overall) === undefined ? undefined : tenth(num(row.overall)!);
    if (typeof row.key !== 'string' || !/^[a-z0-9]{1,80}$/.test(row.key) || overall === undefined || overall <= 0) continue;
    const scaled = record(row.scaled), effort = normalizeEffort(row.effort), intelligence = num(row.intelligence) === undefined ? undefined : tenth(num(row.intelligence)!), votes = num(record(row.votes).rating);
    const list = (items: unknown) => (Array.isArray(items) ? items : []).map(record);
    const efforts = list(row.efforts).flatMap((entry) => {
      const at = normalizeEffort(entry.effort), score = num(entry.overall), smart = num(entry.intelligence);
      return at && at !== effort && score !== undefined ? [{ effort: at, overall: tenth(score), ...(smart !== undefined ? { intelligence: tenth(smart) } : {}) }] : [];
    });
    const note = noteText(row.note), firsts = noteText(row.firsts);
    table[row.key] = {
      overall,
      ...(intelligence !== undefined ? { intelligence } : {}),
      ...(effort ? { effort } : {}),
      ...(efforts.length ? { efforts } : {}),
      ...(note ? { note } : {}),
      by:Object.fromEntries(SCORE_SOURCES.flatMap((id) => (num(scaled[id]) !== undefined ? [[id, tenth(num(scaled[id])!)]] : []))),
      costs: list(row.costs).flatMap((cost) => {
        const dollars = price(cost.dollars), at = normalizeEffort(cost.effort);
        const from = Array.isArray(cost.from) ? cost.from : [];
        return dollars === undefined ? [] : [{ ...(at ? { effort: at } : {}), dollars: cents(dollars), ...(from.includes('arena') ? {} : { derived: true as const }) }];
      }),
      solved: list(row.solved).flatMap((entry) => {
        const dollars = price(entry.dollars), at = normalizeEffort(entry.effort), test = SCORE_SOURCES.find((id) => id === entry.test);
        return dollars === undefined || !test ? [] : [{ test, ...(at ? { effort: at } : {}), dollars: cents(dollars) }];
      }),
      ...(votes !== undefined ? { votes: Math.round(votes) } : {}),
      ...(firsts ? { firsts } : {}),
    };
  }
  return Object.fromEntries(Object.entries(table).sort(([a], [b]) => a.localeCompare(b)));
}

/** Our judgement + AA rows → the file and one report line per merged entry (plus the AA models we do not rate). */
export function buildFeed(input: { judgment: Judgment; pages?: readonly unknown[]; today: string; from?: string; table?: unknown }): { feed: Feed; report: string[] } {
  const rows = (input.pages ?? []).flatMap(parseAaPage);
  const scores = input.table === undefined ? {} : scoresTable(input.table);
  const tableSource = typeof record(input.table).$source === 'string' ? ` Model table (scores: all sources on AA's scale, scripts/model-priors/table.mts, built ${String(record(input.table).built ?? 'on an unknown day')}): ${String(record(input.table).$source)}` : '';
  const table = aaIndexTable(rows);
  const used = new Set<AaRow>();
  const report: string[] = [];
  const models = input.judgment.models.map((raw) => {
    const entry: Record<string, unknown> = { ...raw };
    const stem = typeof entry.match === 'string' && entry.tier !== 'local' ? stemOf(entry.match) : undefined;
    const mine = stem ? rows.filter((row) => row.bases.includes(stem)) : [];
    if (!mine.length) return entry;
    for (const row of mine) used.add(row);
    const ranked = byEffort(mine, normalizeEffort(entry.defaultEffort) ?? 'medium');
    const priced = ranked.find((row) => row.input !== undefined && row.output !== undefined);
    const before = priceText(entry);
    const off = priced ? offPrice(entry, priced) : undefined;
    if (off) report.push(`${String(entry.match)}: AA price kept out – ${off}`);
    if (priced && !off) {
      entry.priceInputPerM = priced.input;
      entry.priceOutputPerM = priced.output;
      if (priced.cached !== undefined && entry.priceCachedInputPerM === undefined) entry.priceCachedInputPerM = priced.cached; // ours is the CLI's own read price
      delete entry.relCost; // the app derives it from both prices (priors.ts relCostOfPrices)
    }
    report.push(`${String(entry.match)}: smarts ${num(entry.smarts) ?? '–'} · AA ${stem && table[stem] !== undefined ? table[stem] : '–'} · price ${before} → ${priceText(entry)}`);
    return entry;
  });
  if (input.table !== undefined) report.push(`Model table: ${Object.keys(scores).length} model bases`);
  if (rows.length) {
    const best = new Map<string, { name: string; intelligence: number }>();
    for (const row of rows) {
      if (used.has(row) || row.intelligence === undefined) continue;
      const name = row.name.replace(/\s*\([^)]*\)/g, '').trim();
      if ((best.get(name)?.intelligence ?? -1) < row.intelligence) best.set(name, { name, intelligence: row.intelligence });
    }
    const top = [...best.values()].sort((a, b) => b.intelligence - a.intelligence).slice(0, 10);
    report.push(`AA models we do not rate (index): ${top.length ? top.map((row) => `${row.name} ${row.intelligence}`).join(', ') : 'none'}`);
  }
  const judged = `our judgement (apps/desktop/resources/model-priors.json, version ${input.judgment.version})`;
  return {
    feed: {
      $source: rows.length ? `Autark's model rating: ${judged} with list prices and the intelligence index (aaIndex, best effort variant per model) from Artificial Analysis, ${input.from ?? 'fetched'} on ${input.today}. ${ATTRIBUTION}.${tableSource}` : `Autark's model rating: ${judged}.${tableSource}`,
      version: input.judgment.version, // the judgement's, so an app update with a newer judgement wins over a fresh price list (review 14.11.)
      categories: input.judgment.categories,
      models,
      ...(Object.keys(table).length ? { aaIndex: table } : {}),
      ...(Object.keys(scores).length ? { scores } : {}),
    },
    report,
  };
}

/** The shipped priors as our judgement. */
export function readJudgment(file: string): Judgment {
  const raw = record(JSON.parse(readFileSync(file, 'utf8')));
  if (!Array.isArray(raw.models) || typeof raw.version !== 'string') throw new Error(`${file} is no model priors file`);
  return { version: raw.version, categories: record(raw.categories) as Record<string, string>, models: raw.models.map(record) };
}

/** Every page of AA's free model list with the key (only in the x-api-key header). */
export async function fetchAa(key: string, get: AaFetch = (url, init) => fetch(url, init)): Promise<unknown[]> {
  const pages: unknown[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const response = await get(page === 1 ? AA_URL : `${AA_URL}?page=${page}`, { headers: { accept: 'application/json', 'x-api-key': key }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) {
      const why = response.status === 401 || response.status === 403 ? ' (key rejected or tier too low)' : response.status === 429 ? ' (daily quota used up)' : '';
      throw new Error(`Artificial Analysis answered HTTP ${response.status}${why}`);
    }
    const json = await response.json();
    if (!Array.isArray(record(json).data)) throw new Error('Artificial Analysis answered without a data list');
    pages.push(json);
    if (record(record(json).pagination).has_more !== true) break;
  }
  return pages;
}

/** The command; returns the exit code. */
export async function main(args: readonly string[], env: Record<string, string | undefined>, print: (line: string) => void = console.log): Promise<number> {
  const { values } = parseArgs({ args: [...args], options: { out: { type: 'string' }, fixture: { type: 'string' }, priors: { type: 'string' }, table: { type: 'string' } } });
  if (values.fixture && !values.out) throw new Error('--fixture needs --out (a recorded answer is never written to the site)');
  if (!values.out) throw new Error('--out is required (no default home: the served copy comes only from R2, the workflow passes it)');
  const judgment = readJudgment(values.priors ?? SHIPPED);
  const key = env[KEY_ENV]?.trim();
  let pages: unknown[] = [];
  let from: string | undefined;
  if (values.fixture) {
    const json: unknown = JSON.parse(readFileSync(values.fixture, 'utf8'));
    pages = Array.isArray(json) ? json : [json];
    from = `from the recorded answer ${path.basename(values.fixture)}`;
  } else if (key) {
    pages = await fetchAa(key);
    from = `fetched ${new Date().toISOString()}`;
  } else {
    print(`${KEY_ENV} is not set: the file carries our judgement alone.`);
  }
  const tableFile = values.table ?? (existsSync(TABLE) ? TABLE : undefined);
  const table: unknown = tableFile ? JSON.parse(readFileSync(tableFile, 'utf8')) : undefined;
  const { feed, report } = buildFeed({ judgment, pages, today: new Date().toISOString().slice(0, 10), from, table });
  if (!feedCopy(feed)) throw new Error('the built file is not one the app takes (a dated version and at least one model)');
  const out = path.resolve(values.out);
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(feed, null, 2)}\n`);
  for (const line of report) print(line);
  print(`wrote ${out} (version ${feed.version}, ${feed.models.length} models)`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2), process.env).then(
    (code) => { process.exitCode = code; },
    (error: unknown) => { console.error(`model-priors: ${error instanceof Error ? error.message : String(error)}`); process.exitCode = 1; },
  );
}
