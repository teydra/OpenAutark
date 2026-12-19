// The open sources of the model table (table.mts): what each one answers, brought to one list of figures per source, and
// the exact match of their model names.
//   Arena  – the agent leaderboard of the Hugging Face dataset lmarena-ai/leaderboard-dataset (CC BY 4.0): score with 95%
//            bounds and the median price per task, per model and effort. The score is relative to the models in the same
//            release, so scores of two releases are never mixed.
//   Epoch  – the Epoch Capabilities Index, https://epoch.ai/data/eci_scores.csv (Creative Commons Attribution): one score
//            per model, its effort not stated.
//   AA     – Artificial Analysis' free model list (generate.mts fetches it with the key), or the `aaIndex` table of a
//            built feed: there a model is only its base name, its version and effort are not stated.
// Owns: fetching and checking the Arena and Epoch answers, reading AA's figures, the identity of a name (base, version,
// effort). An answer that is empty, cut or shaped differently throws: the caller keeps its last good figures.
// Never: guesses a match, computes a score, or writes a file.

import type { Effort } from '../../apps/desktop/src/shared/model/providers.ts';
import { baseOf, effortOf } from '../../apps/desktop/src/runtime/models/priors.ts';
import { parseAaPage } from './generate.mts';

export const ARENA_URL = 'https://datasets-server.huggingface.co/rows?dataset=lmarena-ai%2Fleaderboard-dataset&config=agent&split=latest';
export const EPOCH_URL = 'https://epoch.ai/data/eci_scores.csv';
export const CREDITS = {
  arena: 'Arena agent leaderboard (Hugging Face dataset lmarena-ai/leaderboard-dataset, CC BY 4.0)',
  epoch: "Epoch AI, 'Epoch Capabilities Index' (https://epoch.ai/eci, Creative Commons Attribution)",
  aa: 'Artificial Analysis (https://artificialanalysis.ai)',
} as const;
export type SourceId = keyof typeof CREDITS;

/** Fewer rows than this is no whole answer of any of the three. */
export const MIN_ROWS = 20;
const ARENA_PAGE = 100;
const MAX_PAGES = 20;
const MAX_CHARS = 5_000_000;
const TIMEOUT_MS = 30_000;

/** One measured figure of one model as its source names it. */
export interface Figure {
  name: string;
  org?: string;
  effort?: Effort;
  score: number;
  low?: number;
  high?: number;
  /** Median US dollars per task. */
  cost?: number;
  released?: string;
}
/** What one source said; `date`: its release (Arena), its newest model (Epoch) or the day it was read (AA). */
export interface Answer {
  date: string;
  figures: Figure[];
  /** Base names only (a feed's aaIndex): the version and the effort behind a figure are unknown. */
  basesOnly?: boolean;
  /** Rows left out because their name or score is none. */
  skipped?: number;
}
export type Get = (url: string) => Promise<string>;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** A model name an AI may read in a table: letters, digits and the usual marks – a longer or odder text is no name. */
function plainName(value: unknown): string | undefined {
  const name = typeof value === 'string' ? value.trim() : '';
  return /^[\p{L}\p{N}][\p{L}\p{N} .+\-_/:,&()[\]]{0,79}$/u.test(name) ? name : undefined;
}

/** The answer of `count` rows, when it is a whole one: enough rows, at most one in ten without a name or a score, a date. */
function whole(source: string, figures: Figure[], count: number, date: string | undefined): Answer {
  if (figures.length < MIN_ROWS) throw new Error(`${source}: only ${figures.length} usable rows`);
  const skipped = count - figures.length;
  if (skipped > count / 10) throw new Error(`${source}: ${skipped} of ${count} rows without a name or a score`);
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`${source}: no date`);
  return { date, figures, ...(skipped ? { skipped } : {}) };
}

/** Arena's answer pages (`{ rows: [{ row }], num_rows_total, partial }`) → figures of the one release they come from. */
export function readArena(pages: readonly unknown[]): Answer {
  const rows = pages.flatMap((page) => {
    const list = record(page).rows;
    if (!Array.isArray(list)) throw new Error('Arena: no list of rows');
    return list.map((item) => record(record(item).row));
  });
  if (pages.some((page) => record(page).partial === true || num(record(page).num_rows_total) !== rows.length)) throw new Error(`Arena: the answer is cut (${rows.length} rows)`);
  const overall = rows.filter((row) => row.category === 'overall');
  const dates = new Set(overall.map((row) => row.leaderboard_publish_date));
  if (dates.size > 1) throw new Error('Arena: rows of more than one release');
  for (const column of ['model_name', 'score', 'score_ci_lower', 'score_ci_upper', 'cost_per_task_p50']) if (!overall.every((row) => column in row)) throw new Error(`Arena: no column "${column}"`);
  const figures = overall.flatMap((row): Figure[] => {
    const name = plainName(row.model_name);
    const [score, low, high] = [num(row.score), num(row.score_ci_lower), num(row.score_ci_upper)];
    if (!name || score === undefined || low === undefined || high === undefined || low > score || high < score) return [];
    const cost = num(row.cost_per_task_p50);
    return [{ name, org: plainName(row.organization), effort: statedEffort(name), score, low, high, ...(cost !== undefined && cost > 0 ? { cost } : {}) }];
  });
  const [date] = dates;
  return whole('Arena', figures, overall.length, typeof date === 'string' ? date.slice(0, 10) : undefined);
}

/** One CSV text → its rows by column name (quoted fields may hold commas, quotes and line breaks). */
function csvRows(text: string): Array<Record<string, string>> {
  const lines: string[][] = [[]];
  for (const [, quoted, plain, end] of text.matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r?\n|$)/g)) {
    lines[lines.length - 1].push(quoted !== undefined ? quoted.replaceAll('""', '"') : plain);
    if (end !== ',') lines.push([]);
  }
  const [head, ...body] = lines.filter((line) => line.some(Boolean));
  return body.map((line) => Object.fromEntries((head ?? []).map((column, index) => [column, line[index] ?? ''])));
}

/** Epoch's CSV → figures; its rows name no effort. */
export function readEpoch(text: string): Answer {
  const rows = csvRows(text);
  for (const column of ['Display name', 'eci', 'date', 'Organization']) if (!(column in (rows[0] ?? {}))) throw new Error(`Epoch: no column "${column}"`);
  const figures = rows.flatMap((row): Figure[] => {
    const name = plainName(row['Display name']);
    const score = row.eci.trim() ? Number(row.eci) : NaN;
    if (!name || !Number.isFinite(score)) return [];
    return [{ name, org: plainName(row.Organization), score, ...(/^\d{4}-\d{2}-\d{2}$/.test(row.date) ? { released: row.date } : {}) }];
  });
  return whole('Epoch', figures, rows.length, figures.flatMap((figure) => figure.released ?? []).sort().at(-1));
}

/** AA's pages, or a built feed with its `aaIndex` table, → figures. */
export function readAa(json: unknown, date: string): Answer {
  const index = record(json).aaIndex;
  if (index) {
    const bases = Object.entries(record(index));
    const figures = bases.flatMap(([name, score]): Figure[] => (onScale(score) && baseOf(name) === name ? [{ name, score }] : []));
    return { ...whole('Artificial Analysis', figures, bases.length, date), basesOnly: true };
  }
  const rated = (Array.isArray(json) ? json : [json]).flatMap(parseAaPage).filter((row) => row.intelligence !== undefined); // none = AA has not measured it
  const figures = rated.flatMap((row): Figure[] => {
    const name = plainName(row.name);
    return name && onScale(row.intelligence) ? [{ name, effort: statedEffort(name), score: row.intelligence }] : [];
  });
  return whole('Artificial Analysis', figures, rated.length, date);
}

const onScale = (score: unknown): score is number => num(score) !== undefined && (score as number) > 0 && (score as number) <= 100;

const getText: Get = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const text = await response.text();
  if (text.length > MAX_CHARS) throw new Error(`an answer of ${text.length} characters`);
  return text;
};

export async function fetchArena(get: Get = getText): Promise<Answer> {
  const pages: unknown[] = [];
  for (let offset = 0; offset < ARENA_PAGE * MAX_PAGES; offset += ARENA_PAGE) {
    const page: unknown = JSON.parse(await get(`${ARENA_URL}&offset=${offset}&length=${ARENA_PAGE}`));
    pages.push(page);
    if ((num(record(page).num_rows_total) ?? 0) <= offset + ARENA_PAGE) break;
  }
  return readArena(pages);
}

export async function fetchEpoch(get: Get = getText): Promise<Answer> {
  return readEpoch(await get(EPOCH_URL));
}

/** What baseOf drops from a name's end: effort and noise words, numbers of four digits and more. */
const dropped = (word: string) => baseOf(`x ${word}`) === 'x';
const words = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const brackets = (name: string) => (name.match(/\([^)]*\)|\[[^\]]*\]/g) ?? []).join(' ').replace(/[()[\]]/g, ' ').replace(/x-high/gi, 'xhigh');

/** The effort a name states in brackets: "Qwen4-Max (xHigh)" → xhigh; the Max in "Qwen3.8-Max" is its name. */
export function statedEffort(name: string): Effort | undefined {
  return effortOf(`model (${brackets(name)})`);
}

/**
 * What baseOf (priors.ts) leaves out of a name although it tells two models apart: a date ("…-20261017", "(0902)", a
 * full date as its month and day, the way Epoch writes it), a "Max" that belongs to the name, "(Preview)".
 */
export function versionOf(name: string): string {
  const inside = words(brackets(name)).filter((word) => /^\d+$/.test(word) || !dropped(word));
  const outside = words(name.replace(/\([^)]*\)|\[[^\]]*\]/g, ' '));
  const tail: string[] = [];
  while (outside.length > 1 && dropped(outside[outside.length - 1])) tail.push(outside.pop() ?? '');
  return [...inside, ...tail].map((word) => (/^20\d{6}$/.test(word) ? word.slice(4) : word)).sort().join(' ');
}

/** One model as the sources name it: every figure stands under exactly the model, version and effort its source states. */
export interface Matched {
  /** The base name (priors.ts baseOf), with the version behind it when the name carries one. */
  key: string;
  name: string;
  arena: Figure[];
  epoch?: Figure;
  aa: Figure[];
}

/**
 * Same base, same version → one model. A name without its maker ("Hy4" by tencent) is the same as maker and name
 * ("Tencent Hy4") when a source writes it so. What fits more than one model is left out.
 */
export function matchModels(answers: Partial<Record<SourceId, Answer>>): { models: Matched[]; report: string[] } {
  const report: string[] = [];
  const models = new Map<string, Matched>();
  const all = Object.values(answers).flatMap((answer) => answer.figures);
  const bases = new Set(all.map((figure) => baseOf(figure.name)));
  const makers = new Map<string, Set<string>>(); // base without its maker → the bases with it
  for (const figure of all) {
    const own = baseOf(figure.name);
    const full = figure.org ? baseOf(`${figure.org} ${figure.name}`) : own;
    if (full !== own && bases.has(full)) makers.set(own, (makers.get(own) ?? new Set()).add(full));
  }
  const nameOf = (text: string) => {
    const [full, second] = makers.get(baseOf(text)) ?? [];
    return full && !second ? full : baseOf(text);
  };
  const versions = new Map<string, Set<string>>();
  for (const id of ['epoch', 'arena', 'aa'] as const) {
    const answer = answers[id];
    if (!answer || answer.basesOnly) continue;
    const seen = new Map<string, Figure[]>();
    for (const figure of answer.figures) {
      const base = nameOf(figure.name);
      const version = versionOf(figure.name);
      versions.set(base, (versions.get(base) ?? new Set()).add(version));
      const key = version ? `${base} ${version}` : base;
      seen.set(`${key}|${figure.effort ?? ''}`, [...(seen.get(`${key}|${figure.effort ?? ''}`) ?? []), figure]);
    }
    for (const [place, figures] of seen) {
      const key = place.slice(0, place.indexOf('|'));
      if (figures.length > 1 && id !== 'aa') { // AA lists variants of one effort ("with fallback"): its best one counts, as in the feed
        report.push(`${id}: ${figures.map((figure) => figure.name).join(' and ')} are one name – left out`);
        continue;
      }
      const name = figures[0].name.replace(/\s*\([^)]*\)/g, (group) => (statedEffort(group) ? '' : group)).trim();
      const model = models.get(key) ?? { key, name, arena: [], aa: [] };
      if (id === 'epoch') model.epoch = figures[0];
      else model[id].push(...figures);
      models.set(key, model);
    }
  }
  if (answers.aa?.basesOnly) {
    for (const figure of answers.aa.figures) {
      const base = nameOf(figure.name);
      const known = [...versions.get(base) ?? []];
      if (known.length > 1) {
        report.push(`aa: ${figure.name} ${figure.score} could be any of ${known.map((version) => (version ? `"${version}"` : 'the plain name')).join(', ')} – left out`);
        continue;
      }
      const key = known[0] ? `${base} ${known[0]}` : base;
      models.set(key, { ...(models.get(key) ?? { key, name: figure.name, arena: [] }), aa: [figure] });
    }
  }
  return { models: [...models.values()], report };
}
