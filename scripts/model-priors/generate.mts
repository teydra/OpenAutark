// Builds the global model rating that openautark.com serves as /model-priors.json (14.11., Unterbewusstsein v1 point 4;
// the app loads it every two hours, apps/desktop/src/runtime/models/priors-feed.ts): our judgement from
// apps/desktop/resources/model-priors.json – tier, strengths, smarts, notes, efforts, caps, prices, unchanged – and beside it
// the table scores (20.12.2026): model base → the model table of table.mts (overall score of all sources on one 0–100
// scale, each open source's score on it, each test's own cost per task and per solved task, people's votes) – from
// --table <table.json>, by default the last good model-table.json beside this file; models.list and the prompt's model
// table show it. No figure of Artificial Analysis stands in it on its own: its index counts only inside the table's averages,
// and its list prices, per-effort figures and cost per task are not carried (21.12.2026, Stanislaus: the public feed
// publishes the blended value only, never an AA column; until then it held aaIndex and AA's prices).
// Run every three hours by .github/workflows/model-priors.yml (08.12.2026): it builds the file, puts it into the R2 bucket
// openautark-feeds as model-priors.json, and the site's worker serves that object at https://openautark.com/model-priors.json
// (apps/website/worker/worker.mjs). By hand: node scripts/model-priors/generate.mts --out <file> [--table <table.json>]
// Owns: the mapping of the table's rows onto the feed's scores and the written file. Never: fetches anything, changes the
// shipped priors, or deploys.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { COST_TESTS, SCORE_SOURCES, type Effort, type ModelScores } from '../../apps/desktop/src/shared/model/providers.ts';
import { normalizeEffort } from '../../apps/desktop/src/runtime/models/efforts.ts';
import { feedCopy } from '../../apps/desktop/src/runtime/models/priors-feed.ts';
import { noteText, Priors } from '../../apps/desktop/src/runtime/models/priors.ts';
import { SOURCE_IDS, SOURCES } from './sources.mts';
import { newestRows, type Row } from './table.mts';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SHIPPED = path.resolve(here, '../../apps/desktop/resources/model-priors.json');
/** The last good model table: a copy of table.mts's table.json, committed by hand; the workflow builds a fresh one. */
export const TABLE = path.resolve(here, 'model-table.json');
const MAX_PRICE = 10_000;

/** Our judgement as the shipped file has it (entries kept raw, so every field passes through). */
export interface Judgment { version: string; categories: Record<string, string>; models: Array<Record<string, unknown>> }
/**
 * A feed row: the app's scores, and `costs` for apps from before 21.12.2026, which read only that – Arena's cost per task
 * alone, so an old app shows one scheme too (its rows without `costs` read as none).
 */
export type FeedScores = ModelScores & { costs: Array<{ effort?: Effort; dollars: number }> };
/** The file the site serves. */
export interface Feed { $source: string; version: string; review: string; categories: Record<string, string>; models: Array<Record<string, unknown>>; scores?: Record<string, FeedScores> }

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function price(value: unknown): number | undefined {
  const number = num(value);
  return number !== undefined && number > 0 && number <= MAX_PRICE ? number : undefined;
}

/** Three significant digits: a small cost never reads as 0. */
const cents = (usd: number) => Number(usd.toPrecision(3));
/** A score to one decimal, as the app keeps it. */
const tenth = (value: number) => Math.round(value * 10) / 10;

/**
 * The model table's rows (table.mts table.json) per model base, as the app reads them (priors.ts scoresOf); a row whose key
 * carries a version beside the base (two snapshots of one model) is left out, as the app could not tell them apart.
 */
export function scoresTable(json: unknown): Record<string, FeedScores> {
  const rows = record(json).rows;
  const table: Record<string, FeedScores> = {};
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
    const taskCosts = list(row.taskCosts).flatMap((cost): ModelScores['taskCosts'] => {
      const dollars = price(cost.dollars), at = normalizeEffort(cost.effort), test = COST_TESTS.find((id) => id === cost.test);
      return dollars === undefined || !test ? [] : [{ test, ...(at ? { effort: at } : {}), dollars: cents(dollars) }];
    });
    table[row.key] = {
      overall,
      ...(intelligence !== undefined ? { intelligence } : {}),
      ...(effort ? { effort } : {}),
      ...(efforts.length ? { efforts } : {}),
      ...(note ? { note } : {}),
      // the open sources' own scores only: an AA score in a table row is never passed on
      by: Object.fromEntries(SCORE_SOURCES.flatMap((id) => (num(scaled[id]) !== undefined ? [[id, tenth(num(scaled[id])!)]] : []))),
      taskCosts,
      costs: taskCosts.flatMap(({ test, ...cost }) => (test === 'arena' ? [cost] : [])),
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

/** Of the best this many model lines each has our own words. */
const JUDGED = 10;

/**
 * What our judgement lacks beside the table (24.12.2026, Stanislaus: a wrong or missing word about a model has to come up by
 * itself for every model to come): a new version of a model we know, or a model among the best, that has no entry of its own,
 * and an estimate in a note for a test that has measured the model since. The feed carries it as `review`, so whoever keeps
 * the judgement can watch it there; the apps do not read it.
 */
export function openReviews(judgment: Judgment, table: unknown): string[] {
  const rows = record(table).rows;
  const named = (Array.isArray(rows) ? rows : []).filter((row): row is Row => typeof record(row).name === 'string' && num(record(row).overall) !== undefined && Array.isArray(record(row).sources));
  const priors = Priors.parse(judgment);
  const idOf = (row: Row) => row.name.toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/-+$/, '');
  const best = newestRows(named).sort((a, b) => b.overall - a.overall);
  const missing = best.flatMap((row, index) => {
    if (priors.forModel(idOf(row))) return [];
    if (priors.forNewer(idOf(row))) return [`${row.name}: new version, still shown with the words of the one before`];
    return index < JUDGED ? [`${row.name}: no words of ours yet`] : [];
  });
  const measured = named.flatMap((row) => {
    const note = priors.forModel(idOf(row))?.note ?? '';
    return SOURCE_IDS.filter((id) => note.includes(`estimate for ${SOURCES[id].name}`) && row.sources.includes(id)).map((id) => `${row.name}: ${SOURCES[id].name} has measured it, our note still estimates`);
  });
  return [...missing, ...measured];
}

/** Our judgement + the model table → the file and its report lines. */
export function buildFeed(input: { judgment: Judgment; table?: unknown }): { feed: Feed; report: string[] } {
  const scores = input.table === undefined ? {} : scoresTable(input.table);
  const about = record(input.table), review = openReviews(input.judgment, input.table);
  const tableSource = typeof about.$source === 'string' ? ` Model table (scores: all sources on one 0–100 scale, scripts/model-priors/table.mts, built ${String(about.built ?? 'on an unknown day')}): ${about.$source}` : '';
  const judged = `our judgement (apps/desktop/resources/model-priors.json, version ${input.judgment.version})`;
  return {
    feed: {
      $source: `Autark's model rating: ${judged}.${tableSource}`,
      version: input.judgment.version, // the judgement's, so an app update with a newer judgement wins over a fresh table (review 14.11.)
      review: review.join('; ') || 'nothing', // always there: a watch on it finds its place
      categories: input.judgment.categories,
      models: input.judgment.models.map((raw) => ({ ...raw })),
      ...(Object.keys(scores).length ? { scores } : {}),
    },
    report: input.table === undefined ? ['No model table: the file carries our judgement alone.'] : [`Model table: ${Object.keys(scores).length} model bases`, ...review.map((line) => `To review: ${line}`)],
  };
}

/** The shipped priors as our judgement. */
export function readJudgment(file: string): Judgment {
  const raw = record(JSON.parse(readFileSync(file, 'utf8')));
  if (!Array.isArray(raw.models) || typeof raw.version !== 'string') throw new Error(`${file} is no model priors file`);
  return { version: raw.version, categories: record(raw.categories) as Record<string, string>, models: raw.models.map(record) };
}

/** The command; returns the exit code. */
export async function main(args: readonly string[], print: (line: string) => void = console.log): Promise<number> {
  const { values } = parseArgs({ args: [...args], options: { out: { type: 'string' }, priors: { type: 'string' }, table: { type: 'string' } } });
  if (!values.out) throw new Error('--out is required (no default home: the served copy comes only from R2, the workflow passes it)');
  const judgment = readJudgment(values.priors ?? SHIPPED);
  const tableFile = values.table ?? (existsSync(TABLE) ? TABLE : undefined);
  const table: unknown = tableFile ? JSON.parse(readFileSync(tableFile, 'utf8')) : undefined;
  const { feed, report } = buildFeed({ judgment, table });
  if (!feedCopy(feed)) throw new Error('the built file is not one the app takes (a dated version and at least one model)');
  const out = path.resolve(values.out);
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(feed, null, 2)}\n`);
  for (const line of report) print(line);
  print(`wrote ${out} (version ${feed.version}, ${feed.models.length} models)`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (error: unknown) => { console.error(`model-priors: ${error instanceof Error ? error.message : String(error)}`); process.exitCode = 1; },
  );
}
