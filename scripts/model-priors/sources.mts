// The sources of the model table (table.mts): what each one answers, brought to one list of figures per source, and the
// exact match of their model names. SOURCES names each with its credit and its licence. None needs an account of ours.
//   Artificial Analysis' Intelligence Index comes through OpenRouter (21.12.2026: its 31 models in our feed's AA table held
//   exactly AA's values), one figure per model, the best of the configurations AA ran, no effort and no cost: with
//   OPENROUTER_API_KEY from its Data API (/api/v1/benchmarks, CC BY 4.0, https://openrouter.ai/docs/cookbook/administration/data-api),
//   without one from its public model list (/api/v1/models, the same values, no licence stated). Only scores averaged with
//   the other sources leave this folder, never AA's own figures (Stanislaus, 21.12.2026).
//   Arena's scores are relative to the models in the same release, so scores of two releases are never mixed.
//   DeepSWE comes as one CSV in Epoch's zip of all its benchmarks, SWE-rebench as the data inside its page, LLMBenchmark's
//   cost per solved task as a table of its page.
//   Beside the scores, the models' texts (about.mts, 24.12.2026) read two lists: FIRSTS, Arena's first places per board and
//   category, and LISTED, OpenRouter's public list with prices, release days, inputs and Design Arena's places.
// Owns: fetching and checking the answers, reading their figures, the identity of a name (base, version, effort). An answer
// that is empty, cut or shaped differently throws: the caller keeps its last good figures.
// Never: guesses a match, computes a score, or writes a file.

import { inflateRawSync } from 'node:zlib';
import type { Effort } from '../../apps/desktop/src/shared/model/providers.ts';
import { baseOf, effortOf } from '../../apps/desktop/src/runtime/models/priors.ts';

const HUGGING = 'https://datasets-server.huggingface.co';
const OPENROUTER = 'https://openrouter.ai/api/v1';
/** The most models one answer of OpenRouter's Data API carries (its max_results, 1–100, default 50); it has no pages. */
export const AA_API_MOST = 100;
/** AA through OpenRouter: the Data API with a key (the best AA_API_MOST models AA scored on the index), else the public list. */
export const AA_VIA = {
  benchmarks: `${OPENROUTER}/benchmarks?source=artificial-analysis&task_type=intelligence&max_results=${AA_API_MOST}`,
  models: `${OPENROUTER}/models`,
  keyEnv: 'OPENROUTER_API_KEY',
} as const;
/** The licence of AA's figures read from OpenRouter's public list instead of its Data API. */
export const AA_LIST_LICENCE = "none stated for OpenRouter's public model list (https://openrouter.ai/api/v1/models), read without an account; only scores averaged with the other sources are published";
export const URLS = {
  arena: `${HUGGING}/rows?dataset=lmarena-ai%2Fleaderboard-dataset&config=agent&split=latest`,
  // style control, as arena.ai shows its text board first (20.12.2026: the board without it put Opus 5.5 ahead of Fable 5.2)
  votes: `${HUGGING}/filter?dataset=lmarena-ai%2Fleaderboard-dataset&config=text_style_control&split=latest&where=${encodeURIComponent('"category"=\'overall\'')}`,
  epoch: 'https://epoch.ai/data/eci_scores.csv',
  deepswe: 'https://epoch.ai/data/benchmark_data.zip',
  swerebench: 'https://swe-rebench.com/',
  llmbenchmark: 'https://llmbenchmark.ai/cost-per-task',
} as const;
/** `skill`: what a source rates in the overall score, each skill one vote there; a source without one is part of no score. */
export const SOURCES = {
  aa: { name: 'Artificial Analysis', skill: 'general', credit: 'Artificial Analysis (https://artificialanalysis.ai), Intelligence Index, the best configuration per model, via OpenRouter (https://openrouter.ai/rankings); Artificial Analysis endorses none of these scores', licence: 'CC BY 4.0, OpenRouter Data API (https://openrouter.ai/docs/cookbook/administration/data-api)' },
  epoch: { name: 'Epoch', skill: 'general', credit: "Epoch AI, 'Epoch Capabilities Index' (https://epoch.ai/eci)", licence: 'CC BY' },
  arena: { name: 'Arena', skill: 'agentic', credit: 'Arena (lmarena-ai), agent leaderboard, category overall, field score (https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset)', licence: 'CC BY 4.0' },
  swerebench: { name: 'SWE-rebench', skill: 'coding', credit: 'SWE-rebench (https://swe-rebench.com)', licence: 'its dataset CC BY 4.0, its page states none' },
  deepswe: { name: 'DeepSWE', skill: 'coding', credit: 'DeepSWE (https://deepswe.datacurve.ai, as collected by Epoch AI, https://epoch.ai/benchmarks)', licence: 'its code Apache-2.0, its figures state none' },
  llmbenchmark: { name: 'LLMBenchmark', skill: undefined, credit: 'LLMBenchmark.ai (https://llmbenchmark.ai)', licence: 'CC BY 4.0' },
  votes: { name: 'Arena votes', skill: undefined, credit: "Arena (lmarena-ai), text leaderboard of people's votes with style control, category overall, field rating (https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset)", licence: 'CC BY 4.0' },
} as const;
export type SourceId = keyof typeof SOURCES;
export const SOURCE_IDS = Object.keys(SOURCES) as SourceId[];
export type Answers = Partial<Record<SourceId, Answer>>;

/** Fewer rows than this is no whole answer; SWE-rebench runs only some models on its newest problems. */
export const MIN_ROWS = 20;
const MIN_ROWS_SWEREBENCH = 8;
const PAGE_ROWS = 100;
const MAX_PAGES = 20;
const MAX_BYTES = 5_000_000;
/** SWE-rebench's page carries every problem window of every model (8.4 MB on 19.12.2026). */
const MAX_BYTES_SWEREBENCH = 30_000_000;
const TIMEOUT_MS = 30_000;
/** The pause before a GET is tried again (getFile); a test sets it to 0. */
export const RETRY = { ms: 5_000 };
/** The chance behind a share of so few tasks is wider than the bounds DeepSWE publishes over its four runs. */
const DEEPSWE_TASKS = 113;

/** One measured figure of one model as its source names it. */
export interface Figure {
  name: string;
  org?: string;
  effort?: Effort;
  score: number;
  low?: number;
  high?: number;
  /** US dollars per task, solved or not: the median in Arena, the mean elsewhere. */
  cost?: number;
  /** US dollars per solved task; only where the source measures how many tasks were solved. */
  solved?: number;
  released?: string;
}
/** What one source said; `date`: its release, its newest model or problem, or the day it was read. */
export interface Answer {
  date: string;
  figures: Figure[];
  /** Where a source comes by more than one route: the licence of this answer's (SOURCES holds the usual one). */
  licence?: string;
  /** Rows left out because their name or score is none. */
  skipped?: number;
}
export type Get = (url: string, maxBytes?: number, headers?: Record<string, string>) => Promise<Buffer>;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** A model name an AI may read in a table: Latin letters, digits and the usual marks – a longer or odder text is no name. */
function plainName(value: unknown): string | undefined {
  const name = typeof value === 'string' ? value.trim() : '';
  return /^[\p{Script=Latin}\d][\p{Script=Latin}\d .+\-_/:,&()[\]]{0,79}$/u.test(name) ? name : undefined;
}

const isDay = (value: string | undefined) => value !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(value);
const released = (value: string) => (isDay(value) ? { released: value } : {});
const newest = (figures: readonly Figure[]) => figures.flatMap((figure) => figure.released ?? []).sort().at(-1);

/** The answer of `count` rows, when it is a whole one: enough rows, at most one in ten without a name or a score, a date. */
function whole(source: string, figures: Figure[], count: number, date: string | undefined, least = MIN_ROWS): Answer {
  if (figures.length < least) throw new Error(`${source}: only ${figures.length} usable rows`);
  const skipped = count - figures.length;
  if (skipped > count / 10) throw new Error(`${source}: ${skipped} of ${count} rows without a name or a score`);
  if (!date || !isDay(date)) throw new Error(`${source}: no date`);
  return { date, figures, ...(skipped ? { skipped } : {}) };
}

/** One of Arena's boards (pages of `{ rows: [{ row }], num_rows_total, partial }`) → figures of the one release they come from. */
function readBoard(source: string, pages: readonly unknown[], value: string, lower: string, upper: string, price?: string): Answer {
  const all = pages.flatMap((page) => {
    const list = record(page).rows;
    if (!Array.isArray(list)) throw new Error(`${source}: no list of rows`);
    return list.map((item) => record(record(item).row));
  });
  if (pages.some((page) => record(page).partial === true || num(record(page).num_rows_total) !== all.length)) throw new Error(`${source}: the answer is cut (${all.length} rows)`);
  const rows = all.filter((row) => row.category === 'overall');
  const dates = new Set(rows.map((row) => row.leaderboard_publish_date));
  if (dates.size > 1) throw new Error(`${source}: rows of more than one release`);
  for (const column of ['model_name', value, lower, upper, ...(price ? [price] : [])]) if (!rows.every((row) => column in row)) throw new Error(`${source}: no column "${column}"`);
  const figures = rows.flatMap((row): Figure[] => {
    const name = plainName(row.model_name);
    const [score, low, high] = [num(row[value]), num(row[lower]), num(row[upper])];
    if (!name || score === undefined || low === undefined || high === undefined || low > score || high < score) return [];
    const cost = price ? num(row[price]) : undefined;
    return [{ name, org: plainName(row.organization), effort: statedEffort(name), score, low, high, ...(cost !== undefined && cost > 0 ? { cost } : {}) }];
  });
  const [date] = dates;
  return whole(source, figures, rows.length, typeof date === 'string' ? date.slice(0, 10) : undefined);
}

/** Arena's agent board: the score of real agent sessions with 95% bounds and the median price per task, per model and effort. */
export const readArena = (pages: readonly unknown[]) => readBoard('Arena', pages, 'score', 'score_ci_lower', 'score_ci_upper', 'cost_per_task_p50');
/** Arena's text board with style control: the rating people's votes between two answers give, the length and layout of an answer factored out. */
export const readVotes = (pages: readonly unknown[]) => readBoard('Arena votes', pages, 'rating', 'rating_lower', 'rating_upper');

/** One CSV text → its rows by column name (quoted fields may hold commas, quotes and line breaks). */
function csvRows(text: string, source: string, columns: readonly string[]): Array<Record<string, string>> {
  const lines: string[][] = [[]];
  for (const [, quoted, plain, end] of text.matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r?\n|$)/g)) {
    lines[lines.length - 1].push(quoted !== undefined ? quoted.replaceAll('""', '"') : plain);
    if (end !== ',') lines.push([]);
  }
  const [head = [], ...body] = lines.filter((line) => line.some(Boolean));
  for (const column of columns) if (!head.includes(column)) throw new Error(`${source}: no column "${column}"`);
  return body.map((line) => Object.fromEntries(head.map((column, index) => [column, line[index] ?? ''])));
}

const numberIn = (text: string) => (text.trim() ? Number(text) : NaN);

/** Epoch's index as CSV → figures; its rows name no effort. */
export function readEpoch(text: string): Answer {
  const rows = csvRows(text, 'Epoch', ['Display name', 'eci', 'date', 'Organization']);
  const figures = rows.flatMap((row): Figure[] => {
    const name = plainName(row['Display name']);
    const score = numberIn(row.eci);
    return name && Number.isFinite(score) ? [{ name, org: plainName(row.Organization), score, ...released(row.date) }] : [];
  });
  return whole('Epoch', figures, rows.length, newest(figures));
}

/** The mean cost of a task, and what a solved one cost at this share of solved tasks (percent). */
const costs = (share: number, cost: number | undefined) => (cost !== undefined && cost > 0 ? { cost, ...(share > 0 ? { solved: cost / (share / 100) } : {}) } : {});

/** DeepSWE's CSV: the share of its coding tasks solved and the mean cost, per model and effort. */
export function readDeepswe(text: string): Answer {
  const rows = csvRows(text, 'DeepSWE', ['Model version', 'Pass@1', 'Reasoning effort', 'Release date', 'Organization', 'Mean cost (USD)']);
  const figures = rows.flatMap((row): Figure[] => {
    const name = plainName(row['Model version'].replace(/_[a-z]+$/, '')); // "gpt-5.6-sol_max": the effort has a column of its own
    const share = 100 * numberIn(row['Pass@1']);
    if (!name || !(share >= 0 && share <= 100)) return [];
    const half = 1.96 * Math.sqrt(share * (100 - share) / DEEPSWE_TASKS);
    return [{ name, org: plainName(row.Organization), effort: effortOf(`model (${row['Reasoning effort']})`), score: share, low: share - half, high: share + half, ...costs(share, numberIn(row['Mean cost (USD)'])), ...released(row['Release date']) }];
  });
  return whole('DeepSWE', figures, rows.length, newest(figures));
}

/**
 * SWE-rebench's page: each model's share of solved problems per window of problems ("from:to" in milliseconds). Figures
 * compare only inside one window, so all come from one: the newest end, of these the most models, then the longest.
 */
export function readSwerebench(html: string): Answer {
  const data = [...html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)].map(([, text]) => JSON.parse(text) as string).join('');
  const starts = [...data.matchAll(/"modelId":"[^"]*","modelName":"([^"]*)"/g)];
  const windows = new Map<string, Figure[]>();
  for (const [index, start] of starts.entries()) {
    const entry = data.slice(start.index, starts[index + 1]?.index); // never on into the next model's figures
    const name = plainName(start[1].replace(/^(?=(?:opus|sonnet|haiku|fable)\b)/i, 'Claude ')); // Anthropic's stand there without "Claude"
    const results = /"rangeStats":\{"all":\{((?:"\d+:\d+":\{[^{}]*\},?)*)\}/.exec(entry)?.[1];
    if (!name || results === undefined || !entry.includes('"instance_type":"model"')) continue;
    for (const [, window, text] of results.matchAll(/"(\d+:\d+)":(\{[^{}]*\})/g)) {
      const { resolvedRate, sem, instanceCosts } = record(JSON.parse(text));
      const [share, error] = [num(resolvedRate), num(sem)];
      if (!share || share < 0 || share > 100 || error === undefined) continue; // 0: not run on this window
      windows.set(window, [...windows.get(window) ?? [], { name, effort: statedEffort(name), score: share, low: share - 1.96 * error, high: share + 1.96 * error, ...costs(share, num(instanceCosts)) }]);
    }
  }
  const times = (window: string) => window.split(':').map(Number);
  const [best] = [...windows].sort(([a, x], [b, y]) => times(b)[1] - times(a)[1] || y.length - x.length || times(a)[0] - times(b)[0]);
  if (!best) throw new Error('SWE-rebench: no results in the page');
  return whole('SWE-rebench', best[1], best[1].length, new Date(times(best[0])[1]).toISOString().slice(0, 10), MIN_ROWS_SWEREBENCH);
}

/** LLMBenchmark's own figure: what one solved task of SWE-bench Verified cost. A model is named by its page's address. */
export function readLlmbenchmark(html: string): Answer {
  const table = html.split('<table').find((part) => part.includes('One attempt'))?.split('</table>')[0] ?? '';
  const [head = [], ...rows] = [...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(([, row]) => [...row.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map(([, text]) => text));
  const plain = (text = '') => text.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
  const [model, solved, attempt, resolved] = ['Model', 'Cost per solved task', 'One attempt', 'Resolved'].map((column) => {
    const index = head.findIndex((text) => plain(text) === column);
    if (index < 0) throw new Error(`LLMBenchmark: no column "${column}"`);
    return index;
  });
  const figures = rows.flatMap((row): Figure[] => {
    const name = plainName(/href="\/models\/([^"/]+)"/.exec(row[model] ?? '')?.[1]);
    const [perSolved, cost, share] = [solved, attempt, resolved].map((column) => numberIn(plain(row[column]).replace(/[$,%]/g, '')));
    return name && perSolved > 0 && share > 0 && share <= 100 ? [{ name, score: share, solved: perSolved, ...(cost > 0 ? { cost } : {}) }] : [];
  });
  return whole('LLMBenchmark', figures, rows.length, /\bread <time datetime="([^"]*)"/.exec(html)?.[1]);
}

/**
 * AA's Intelligence Index as OpenRouter passes it on, recorded as `{ via, date, models: [{ id, name, score }] }` (aaText):
 * one figure per model, the best of the configurations AA ran, so no effort. A name drops OpenRouter's "Maker: " in front;
 * the maker is the first part of the id; of two entries with one name the higher counts.
 */
export function readAaVia(text: string): Answer {
  const { via, date, models } = record(JSON.parse(text));
  if (via !== 'benchmarks' && via !== 'models') throw new Error('Artificial Analysis: no route named');
  if (!Array.isArray(models)) throw new Error('Artificial Analysis: no list of models');
  const top = new Map<string, Figure>();
  for (const item of models.map(record)) {
    const id = typeof item.id === 'string' ? item.id : '';
    const name = plainName(typeof item.name === 'string' ? item.name.replace(/^[^:]{1,40}:\s+/, '') : undefined);
    if (!name || !onScale(item.score) || id.includes(':')) continue; // "…:free", "…:batch": the same model once more
    const org = plainName(id.split('/')[0]);
    if (!((top.get(name)?.score ?? -1) >= item.score)) top.set(name, { name, ...(org ? { org } : {}), score: item.score });
  }
  const day = typeof date === 'string' ? date.slice(0, 10) : undefined;
  return { ...whole('Artificial Analysis', [...top.values()], models.length, day), ...(via === 'models' ? { licence: AA_LIST_LICENCE } : {}) };
}

/** AA's index from OpenRouter's Data API (aaText), dated by the answer's `as_of`. */
async function aaFromApi(get: Get, key: string): Promise<string> {
  const { data, meta } = record(JSON.parse(String(await get(AA_VIA.benchmarks, MAX_BYTES, { Authorization: `Bearer ${key}` }))));
  const about = record(meta);
  if (about.source !== 'artificial-analysis' || !Array.isArray(data)) throw new Error('an answer of another shape');
  if (data.length >= AA_API_MOST) console.log(`::warning::Artificial Analysis via OpenRouter's Data API: ${data.length} models, the most one answer carries – the models below them have no AA figure in this run`);
  const models = data.map(record).map((item) => ({ id: item.model_permaslug, name: item.display_name, score: item.intelligence_index }));
  return JSON.stringify({ via: 'benchmarks', date: about.as_of, citation: about.citation, models });
}

/**
 * AA's index through OpenRouter as one text (readAaVia): with a key from its Data API, dated by the answer's `as_of`; else,
 * and when the Data API fails (a lapsed key, a new shape), from its public model list, dated the day it was read, so a
 * broken key never freezes the table on the committed one. The key goes into the request header only, never into the text
 * or an error.
 */
async function aaText(get: Get, env: Env = {}): Promise<string> {
  const key = env[AA_VIA.keyEnv]?.trim();
  if (key) {
    try {
      return await aaFromApi(get, key);
    } catch (error) {
      const why = (error instanceof Error ? error.message : 'failed').replaceAll(key, '[key]').slice(0, 200);
      console.log(`::warning::Artificial Analysis via OpenRouter's Data API: ${why} – read from OpenRouter's public model list instead`);
    }
  }
  const { data } = record(JSON.parse(String(await get(AA_VIA.models, MAX_BYTES))));
  if (!Array.isArray(data)) throw new Error("Artificial Analysis via OpenRouter: no list in OpenRouter's models");
  const models = data.map(record).flatMap((item) => {
    const score = record(record(item.benchmarks).artificial_analysis).intelligence_index;
    return typeof item.id === 'string' && !item.id.includes(':') && score !== null && score !== undefined ? [{ id: item.id, name: item.name, score }] : [];
  });
  return JSON.stringify({ via: 'models', date: new Date().toISOString().slice(0, 10), models });
}

const onScale = (score: unknown): score is number => num(score) !== undefined && (score as number) > 0 && (score as number) <= 100;

async function load(url: string, headers?: Record<string, string>): Promise<{ status: number; bytes: Buffer }> {
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), ...(headers ? { headers } : {}) });
  return { status: response.status, bytes: Buffer.from(await response.arrayBuffer()) };
}

/**
 * One GET. A connection that hangs or breaks gets another try, and so does a 503: Hugging Face's filter answers in 0.3 s or
 * not within 90 (19.12.2026), and its dataset server answers 503 now and then (20.12.2026).
 */
const getFile: Get = async (url, maxBytes = MAX_BYTES, headers) => {
  const once = async () => {
    const answer = await load(url, headers);
    if (answer.status === 503) throw new Error('HTTP 503');
    return answer;
  };
  const again = () => new Promise<void>((resolve) => setTimeout(resolve, RETRY.ms)).then(once);
  const { status, bytes } = await once().catch(again).catch(again);
  if (status !== 200) throw new Error(`HTTP ${status}`);
  if (bytes.length > maxBytes) throw new Error(`an answer of ${bytes.length} bytes`);
  return bytes;
};

/** One file out of a zip archive, by its name. */
export function unzipped(zip: Buffer, name: string): Buffer {
  const end = zip.lastIndexOf('PK\x05\x06', undefined, 'latin1');
  if (end < 0) throw new Error('no zip archive');
  let at = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0; left -= 1) {
    const nameLength = zip.readUInt16LE(at + 28);
    if (zip.toString('utf8', at + 46, at + 46 + nameLength).split('/').at(-1) === name) {
      const local = zip.readUInt32LE(at + 42);
      const from = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const packed = zip.subarray(from, from + zip.readUInt32LE(at + 20));
      return zip.readUInt16LE(at + 10) === 0 ? packed : inflateRawSync(packed, { maxOutputLength: MAX_BYTES });
    }
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  throw new Error(`no ${name} in the archive`);
}

async function boardPages(url: string, get: Get): Promise<unknown[]> {
  const pages: unknown[] = [];
  for (let offset = 0; offset < PAGE_ROWS * MAX_PAGES; offset += PAGE_ROWS) {
    const page: unknown = JSON.parse(String(await get(`${url}&offset=${offset}&length=${PAGE_ROWS}`)));
    pages.push(page);
    if ((num(record(page).num_rows_total) ?? 0) <= offset + PAGE_ROWS) break;
  }
  return pages;
}

/**
 * Arena's boards whose first places the table names, by their config in Arena's dataset; each ranks by its own field
 * (20.12.2026: the agent boards by score or index_score, text, webdev and vision by rating). Boards Arena last released
 * weeks earlier (tool hallucination, bash) are left out.
 */
export const ARENA_BOARDS = {
  agent: 'agent', agent_capability: 'agent capability', agent_task_outcome: 'agent task outcome', agent_task_outcome_explicit: 'agent explicit task outcome',
  agent_tool_efficiency: 'agent tool efficiency', agent_steerability: 'agent steerability', agent_praise_complaint: 'agent praise vs complaint',
  text_style_control: 'text with style control', webdev: 'webdev', vision_style_control: 'vision with style control',
} as const;
export type ArenaBoard = keyof typeof ARENA_BOARDS;
/** The places of a category that are read: the first five. */
const TOP_PLACES = 5;
/** One of the first places in one category of one of Arena's boards (its field `rank`; models it cannot tell apart share one); no `rank`: the first. */
export interface First { board: ArenaBoard; category: string; name: string; date: string; rank?: number }
const firstsUrl = (board: ArenaBoard) => `${HUGGING}/filter?dataset=lmarena-ai%2Fleaderboard-dataset&config=${board}&split=latest&where=${encodeURIComponent(`"rank"<=${TOP_PLACES}`)}`;

/** A board whose release is more than this many days older than the newest board's ranks models Arena added since not at all. */
const FIRSTS_STALE_DAYS = 7;
/** Arena's "categories" that are a filter of the votes, not a kind of task (20.12.2026: text's exclude_ties). */
const NOT_CATEGORIES = new Set(['exclude_ties']);

/**
 * The first TOP_PLACES places of every board in ARENA_BOARDS (`{ board: pages }`) as of the release of its overall ranking; a category
 * Arena last ranked in an earlier release is left out, and so is a board released more than FIRSTS_STALE_DAYS before the
 * newest (20.12.2026: vision of 25.11. still had Claude Fable 5 first, beside boards of 18.12.). A board without a first place
 * overall throws.
 */
export function readFirsts(text: string): First[] {
  const boards = record(JSON.parse(text));
  const read = (Object.keys(ARENA_BOARDS) as ArenaBoard[]).map((board) => {
    const pages = boards[board];
    if (!Array.isArray(pages)) throw new Error(`Arena firsts: no board ${board}`);
    const rows = pages.flatMap((page) => {
      const list = record(page).rows;
      if (!Array.isArray(list) || record(page).partial === true) throw new Error(`Arena firsts: ${board} is cut`);
      return list.map((item) => record(record(item).row));
    });
    if (pages.some((page) => num(record(page).num_rows_total) !== rows.length)) throw new Error(`Arena firsts: ${board} is cut (${rows.length} rows)`);
    const firsts = rows.flatMap((row): First[] => {
      const name = plainName(row.model_name), category = typeof row.category === 'string' && /^[a-z0-9_-]{1,80}$/.test(row.category) && !NOT_CATEGORIES.has(row.category) ? row.category : undefined;
      const date = typeof row.leaderboard_publish_date === 'string' ? row.leaderboard_publish_date.slice(0, 10) : undefined;
      const rank = num(row.rank) ?? 0;
      return name && category && isDay(date) && rank >= 1 && rank <= TOP_PLACES ? [{ board, category, name, date: date!, ...(rank > 1 ? { rank } : {}) }] : [];
    });
    const release = firsts.find((first) => first.category === 'overall' && !first.rank)?.date;
    if (!release) throw new Error(`Arena firsts: ${board} has no first place overall`);
    // 20.12.2026: webdev's image_to_webdev stood at the release of 30.11., before the newest models: only the board's own release counts
    return { release, firsts: firsts.filter((first) => first.date === release) };
  });
  const newest = Date.parse(read.map(({ release }) => release).sort().at(-1)!);
  return read.flatMap(({ release, firsts }) => (newest - Date.parse(release) > FIRSTS_STALE_DAYS * 86_400_000 ? [] : firsts));
}
/** Arena's first places as one text (table.mts --recorded, --save: arena-firsts.json), how they are fetched and read. */
export const FIRSTS = {
  file: 'arena-firsts.json',
  text: async (get: Get = getFile) => {
    const boards: Record<string, unknown[]> = {};
    for (const board of Object.keys(ARENA_BOARDS) as ArenaBoard[]) boards[board] = await boardPages(firstsUrl(board), get);
    return JSON.stringify(boards);
  },
  read: readFirsts,
};

/** One model of OpenRouter's public list: its list price in US dollars per 1M tokens and where people's blind votes rank it in Design Arena. */
export interface Listed {
  name: string;
  /** Its id without the maker ("claude-opus-5.6"), and who makes it, as the id says ("anthropic/…"). */
  id?: string;
  maker?: string;
  /** The day OpenRouter listed it. */
  released?: string;
  /** Missing where the list states none, or none above zero. */
  price?: { input: number; output: number };
  /** It takes the effort max. */
  max?: true;
  /** What its API takes beside text, of INPUTS. */
  inputs: string[];
  /** `of`: how many models the category ranks at least. */
  places: Array<{ category: string; rank: number; of: number }>;
}

/** The inputs a text names; a video reaches no model whole in Autark (media.view gives frames and words), so it is left out. */
const INPUTS: Record<string, string> = { image: 'pictures', file: 'files', audio: 'sound' };

/** OpenRouter's public list, cut to what readListed reads: `{ models: [{ id, name, created, input, output, efforts, inputs, places }] }`. */
async function listedText(get: Get = getFile): Promise<string> {
  const { data } = record(JSON.parse(String(await get(AA_VIA.models, MAX_BYTES))));
  if (!Array.isArray(data)) throw new Error('OpenRouter: no list of models');
  // "...:batch" and "~...-latest" are the same models once more
  const models = data.map(record).filter(({ id }) => typeof id === 'string' && !id.includes(':') && !id.startsWith('~')).map((item) => {
    const price = record(item.pricing), places = record(item.benchmarks).design_arena;
    return {
      id: item.id, name: item.name, created: item.created, input: price.prompt, output: price.completion, efforts: record(item.reasoning).supported_efforts, inputs: record(item.architecture).input_modalities,
      places: (Array.isArray(places) ? places : []).map(record).map(({ category, rank }) => ({ category, rank })),
    };
  });
  return JSON.stringify({ models });
}

/** listedText's models with a usable name, each name once: of two makers' the one listed first; a name drops OpenRouter's "Maker: ". */
export function readListed(text: string): Listed[] {
  const { models } = record(JSON.parse(text));
  if (!Array.isArray(models)) throw new Error('OpenRouter: no list of models');
  const perM = (value: unknown) => {
    const usd = typeof value === 'string' && value ? Number(value) * 1e6 : Number.NaN;
    return usd > 0 && usd <= 10_000 ? Number(usd.toPrecision(6)) : undefined;
  };
  const seen = new Map<string, Listed>();
  for (const item of models.map(record)) {
    const name = plainName(typeof item.name === 'string' ? item.name.replace(/^[^:]{1,40}:\s+/, '') : undefined), input = perM(item.input), output = perM(item.output);
    const created = num(item.created), day = created !== undefined && created > 0 && created < 1e11 ? new Date(created * 1000).toISOString().slice(0, 10) : undefined;
    const other = name ? seen.get(name) : undefined;
    if (!name || (other && !(day && other.released && day < other.released))) continue;
    const places = (Array.isArray(item.places) ? item.places : []).map(record).flatMap(({ category, rank }) => (
      typeof category === 'string' && /^[a-z0-9-]{1,30}$/.test(category) && Number.isInteger(rank) && (rank as number) > 0 ? [{ category, rank: rank as number, of: 0 }] : []));
    const [, maker, id] = (typeof item.id === 'string' && /^([a-z0-9-]{1,40})\/([a-z0-9.-]{1,80})$/.exec(item.id)) || [];
    seen.set(name, { name, ...(maker ? { maker, id } : {}), ...(day ? { released: day } : {}), ...(input !== undefined && output !== undefined ? { price: { input, output } } : {}), ...(Array.isArray(item.efforts) && item.efforts.includes('max') ? { max: true as const } : {}),
      inputs: Object.entries(INPUTS).flatMap(([id, words]) => (Array.isArray(item.inputs) && item.inputs.includes(id) ? [words] : [])), places });
  }
  const listed = [...seen.values()];
  if (listed.length < MIN_ROWS) throw new Error(`OpenRouter: only ${listed.length} usable models`);
  const counts = new Map<string, { models: number; last: number }>();
  for (const { category, rank } of listed.flatMap(({ places }) => places)) {
    const count = counts.get(category) ?? { models: 0, last: 0 };
    counts.set(category, { models: count.models + 1, last: Math.max(count.last, rank) });
  }
  // a board also ranks models OpenRouter does not list, so its last place can stand further down than its models here
  for (const place of listed.flatMap(({ places }) => places)) place.of = Math.max(counts.get(place.category)!.models, counts.get(place.category)!.last);
  return listed;
}

/** The line Design Arena's figures are cited by; the public list states no licence, OpenRouter's Data API gives the same figures under CC BY 4.0. */
export const LISTED_CREDIT = "Design Arena (https://www.designarena.ai), places by people's blind votes, with list prices and release days via OpenRouter (https://openrouter.ai/rankings), its public model list";
/** OpenRouter's public list as one text (table.mts --recorded, --save: openrouter-models.json), how it is fetched and read. */
export const LISTED = { file: 'openrouter-models.json', text: listedText, read: readListed };

/** The environment a fetch may read: OPENROUTER_API_KEY (AA_VIA). */
export type Env = Record<string, string | undefined>;
/** Each source as one text: its file in a recorded folder (table.mts --recorded, --save), how it is fetched, how it is read. */
export const RECORDS: Record<SourceId, { file: string; text: (get: Get, env?: Env) => Promise<string>; read: (text: string) => Answer }> = {
  aa: { file: 'openrouter-aa.json', text: aaText, read: readAaVia },
  epoch: { file: 'epoch.csv', text: async (get) => String(await get(URLS.epoch)), read: readEpoch },
  arena: { file: 'arena.json', text: async (get) => JSON.stringify(await boardPages(URLS.arena, get)), read: (text) => readArena([JSON.parse(text)].flat()) },
  swerebench: { file: 'swerebench.html', text: async (get) => String(await get(URLS.swerebench, MAX_BYTES_SWEREBENCH)), read: readSwerebench },
  deepswe: { file: 'deepswe.csv', text: async (get) => String(unzipped(await get(URLS.deepswe), 'deepswe_external.csv')), read: readDeepswe },
  llmbenchmark: { file: 'llmbenchmark.html', text: async (get) => String(await get(URLS.llmbenchmark)), read: readLlmbenchmark },
  votes: { file: 'votes.json', text: async (get) => JSON.stringify(await boardPages(URLS.votes, get)), read: (text) => readVotes([JSON.parse(text)].flat()) },
};
/** A source's text, fetched now, as its recorded file holds it. */
export const fetchText = (id: SourceId, get: Get = getFile, env: Env = {}) => RECORDS[id].text(get, env);
export const FETCH = Object.fromEntries(Object.entries(RECORDS).map(([id, { text, read }]) => [id, async (get: Get = getFile, env: Env = {}) => read(await text(get, env))])) as Record<SourceId, (get?: Get, env?: Env) => Promise<Answer>>;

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

/** The key matchModels gives a name that no other source names with its maker: its base, and its version where it has one. */
export function keyOf(name: string): string {
  const base = baseOf(name), version = versionOf(name);
  return version ? `${base} ${version}` : base;
}

const NUMBER = /\d+/g;
/** The size of an open model ("397B-A17B", "120b", "8x7B") tells two models apart, not two versions. */
const SIZE = /\b(?:\d+x)?a?\d+(?:\.\d+)?[bm]\b/g;
/** A name as the line it belongs to and its version there. */
export interface Version { line: string; version: number[]; released?: string; maker?: string }
/** "GPT-6.3 Astra" and "GPT-6 Astra" are two versions of one line; the date of a snapshot is no version. */
export function lineOf(name: string, released?: string, maker?: string): Version {
  const plain = name.toLowerCase().replace(/[- ](?:20\d\d-\d\d-\d\d|20\d{6}|\d{4})$/, ''), rest = plain.replace(SIZE, ' ');
  const parts = rest.replace(NUMBER, ' ').split(/[^a-z]+/).filter((word) => word && word !== 'v');
  return { line: [...parts, ...plain.match(SIZE) ?? []].sort().join(' '), version: (rest.match(NUMBER) ?? []).map(Number), ...(released ? { released } : {}), ...(maker ? { maker } : {}) };
}
function newer(a: readonly number[], b: readonly number[]): boolean {
  const at = a.findIndex((part, index) => part !== b[index]);
  return at >= 0 && a[at] > (b[at] ?? -1);
}
/** Is `a` a later version of `b`'s line, by the same maker? The later release day decides where both have one ("Grok 4.7" after "Grok 4.20"), else the numbers. */
export function later(a: Version, b: Version): boolean {
  if (a.line !== b.line || (a.maker && b.maker && a.maker !== b.maker) || (!newer(a.version, b.version) && !newer(b.version, a.version))) return false;
  return a.released && b.released && a.released !== b.released ? a.released > b.released : newer(a.version, b.version);
}
/** Sorts versions of one line, the latest first. */
export const latestFirst = (a: Version, b: Version) => (later(a, b) ? -1 : later(b, a) ? 1 : 0);

/** One model as the sources name it: every figure stands under exactly the model, version and effort its source states. */
export interface Matched {
  /** The base name (priors.ts baseOf), with the version behind it when the name carries one. */
  key: string;
  name: string;
  figures: Partial<Record<SourceId, Figure[]>>;
}

/**
 * Same base, same version → one model. A name without its maker ("Hy4" by tencent) is the same as maker and name
 * ("Tencent Hy4") when a source writes it so. What fits more than one model is left out. `keyFor`: the key a name gets so,
 * for names outside the answers (Arena's first places).
 */
export function matchModels(answers: Answers): { models: Matched[]; report: string[]; keyFor: (name: string) => string } {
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
  const add = (key: string, name: string, id: SourceId, figures: Figure[]) => {
    const model = models.get(key) ?? { key, name, figures: {} };
    model.figures[id] = [...model.figures[id] ?? [], ...figures];
    models.set(key, model);
  };
  for (const id of new Set<SourceId>(['epoch', 'arena', ...SOURCE_IDS])) { // the first one that knows a model names it
    const answer = answers[id];
    if (!answer) continue;
    const seen = new Map<string, Figure[]>();
    for (const figure of answer.figures) {
      const base = nameOf(figure.name);
      const version = versionOf(figure.name);
      const place = `${version ? `${base} ${version}` : base}|${figure.effort ?? ''}`;
      seen.set(place, [...seen.get(place) ?? [], figure]);
    }
    for (const [place, figures] of seen) {
      if (figures.length > 1) {
        report.push(`${SOURCES[id].name}: ${figures.map((figure) => figure.name).join(' and ')} are one name – left out`);
        continue;
      }
      add(place.slice(0, place.indexOf('|')), figures[0].name.replace(/\s*[([][^)\]]*[)\]]/g, (group) => (statedEffort(group) ? '' : group)).trim(), id, figures);
    }
  }
  const keyFor = (name: string) => {
    const base = nameOf(name), version = versionOf(name);
    return version ? `${base} ${version}` : base;
  };
  return { models: [...models.values()], report, keyFor };
}
