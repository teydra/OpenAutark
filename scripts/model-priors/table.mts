// Builds the model table an AI picks models by, from the open sources in sources.mts: an overall score, intelligence alone,
// cost per task and cost per solved task as separate figures, people's votes beside them. The workflow
// (.github/workflows/model-priors.yml) builds it, generate.mts puts its scores into the feed the app reads (20.12.2026).
// Artificial Analysis (AA) comes via OpenRouter (sources.mts) and only inside the averages: no row or intelligence value
// rests on AA alone, and no AA figure, step or answer leaves this script (21.12.2026, Stanislaus: the public feed carries
// only the blended value, never an AA column). model-table.json beside this file is a copy of table.json: the workflow's
// --last and its fallback when the live build fails and no run before it left its own.
//   node scripts/model-priors/table.mts --out <dir>                  live: no account needed; with OPENROUTER_API_KEY AA's
//                                                                    index comes from OpenRouter's Data API (CC BY 4.0)
//   node scripts/model-priors/table.mts --recorded <dir> --out <dir> no network: the files of sources.mts RECORDS in <dir>
//   --last <table.json>  the table of the run before (default: the one in --out)
//   --save <dir>         live: also keep each source's answer there as its recorded file; openrouter-aa.json among them
//                        holds AA's own figures, for check.mts on this PC: never commit it
// It writes table.json (figures, and for the next run each open source's answer and Arena's first places; of AA's figures
// only a digest for check.mts), table.md (the short table, see currentRows), table-all.md, lines.md (what the AI reads beside
// the table) and report.md (fits, misses, names without a match).
//
// Scale: AA's index, 0–100, is the anchor: of all sources it rates the most models, and its range reads as points out of
// 100 (Epoch's ECI runs about 150–175). Each other source is put on it by the straight line that gives it the mean and the spread of the other sources on the
// models they share, all lines fitted in turns until they stand still. Overall: each skill (general, agentic, coding) one
// vote, its sources weighted by the inverse of their squared error against the others, at most twice the median weight.
// Compared on 19.12.2026 by hiding each known value and predicting it from the model's other sources (126 values, mean miss
// in points): this 3.49, all sources weighted alike 3.48, without skills 3.45, outliers damped 3.49 – within chance; with a
// made-up source of wrong values 5.72, where the plain mean misses by 6.56.
// Which effort: the one Arena rates the model best at (else the next source that states one). A source counts at exactly
// that effort, or when it states none. For its line a source that ran another effort is compared at its own: with the figures
// that state none left out there, SWE-rebench would share too few models and the mean miss stay the same (3.6, 19.12.2026).
// Cost per task and cost per solved task: each test apart, in its own dollars (taskCosts, solved), a gap stays a gap:
// one column is one scheme – the same tasks, the same provider, the same method – or its numbers cannot be compared
// (21.12.2026, Stanislaus). Two tests agree too little for one scale anyway (cost per solved task: r 0.41 on 21 models).
// What a gap in SWE-rebench would roughly be stands apart from them (estimated, estimates.mts, 25.12.2026).
// Other efforts: the rated effort's scores, moved by what the sources that measured exactly both efforts found.
// Effort note: points per doubling of the cost between two measured efforts of one model, against the median of all such
// steps of the same test, each test with its own cost (AA via OpenRouter names neither effort nor cost, so it has no
// steps). A note needs the 95% bounds of the step clear of that median, also with any one step left out; the other tests that measured the same
// step stand beside it with what they found, so two that disagree both show (20.12.2026).
// Arena firsts: the boards and categories where Arena ranks a model first of all models (its field `rank`), beside the
// votes, as one number cannot show where a model wins (20.12.2026: GPT-6.3 Astra led the text board, Claude Fable 5.2 nearly every agent one).
// A source that fails, shrinks to half or no longer follows the others is left out and its last good answer used.
// Owns: the scale, the averages, the effort notes, the choice between a fresh and the last good answer, the written files.
// Never: folds cost and scores into one number, guesses a match or a gap, or writes anything when no table can be built.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import type { Effort } from '../../apps/desktop/src/shared/model/providers.ts';
import { EFFORT_ORDER, effortRank } from '../../apps/desktop/src/runtime/models/efforts.ts';
import { aboutTexts } from './about.mts';
import { estimatesOf } from './estimates.mts';
import { ARENA_BOARDS, fetchText, FIRSTS, keyOf, later, latestFirst, lineOf, LISTED, LISTED_CREDIT, matchModels, RECORDS, SOURCE_IDS, SOURCES } from './sources.mts';
import type { Answer, Answers, ArenaBoard, Env, Figure, First, Listed, Matched, SourceId } from './sources.mts';

/** Fewer shared models than this fix no line. */
export const MIN_PAIRS = 8;
/** A source that follows the others less than this is broken; one that is only inexact gets less weight instead. */
export const MIN_R = 0.5;
/** Fewer effort steps than this have no "usual". */
export const MIN_STEPS = 5;
/** A step that costs hardly more has no value per doubling. */
const MIN_RATIO = 1.1;
/** A model only Epoch knows stands in the table when it came out this many days before Epoch's newest one, or later. */
const RECENT_DAYS = 365;
const ROUNDS = 25;
/** The short table has at most this many rows. */
const SHORT_ROWS = 25;
/** The sources with a vote in the overall score. */
const RATING = SOURCE_IDS.filter((id) => SOURCES[id].skill);
const SKILLS = [...new Set(RATING.map((id) => SOURCES[id].skill))];
/** The tests that name a cost per task, each in its own dollars; their steps up in effort are compared, each with its own cost. */
export const COST_TESTS = ['arena', 'swerebench', 'deepswe'] as const;
export const SOLVED_TESTS = ['swerebench', 'deepswe', 'llmbenchmark'] as const;
type Pair = readonly [x: number, y: number];

const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const miss = (values: readonly number[]) => (values.length ? mean(values.map(Math.abs)) : undefined);
function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2;
}
const weightedMean = (parts: ReadonlyArray<readonly [value: number, weight: number]>) => parts.reduce((sum, [value, weight]) => sum + value * weight, 0) / parts.reduce((sum, [, weight]) => sum + weight, 0);

const best = (figures: readonly Figure[] = []) => figures.reduce<Figure | undefined>((top, figure) => (top && top.score >= figure.score ? top : figure), undefined);
/** A source's figure of a model at one effort: measured at exactly it, or at an effort the source does not state. */
const figureAt = (model: Matched, id: SourceId, effort?: Effort) => best(model.figures[id]?.filter((figure) => !figure.effort || !effort || figure.effort === effort));
/** The effort a model is rated at. */
const ratedEffort = (model: Matched) => (['arena', 'swerebench', 'deepswe'] as const).map((id) => best(model.figures[id]?.filter((figure) => figure.effort))?.effort).find(Boolean);

/** A source's scores on AA's scale: offset + slope × score; from/to: the scores it was compared on. */
export interface Line { slope: number; offset: number; r: number; pairs: number; from: number; to: number; error: number; weight: number }
export type Lines = Partial<Record<SourceId, Line>>;

/** The straight line that gives the x the mean and the spread of the y. */
export function fitLine(pairs: readonly Pair[]): Pick<Line, 'slope' | 'offset' | 'r' | 'pairs' | 'from' | 'to'> {
  const xs = pairs.map(([x]) => x);
  const ys = pairs.map(([, y]) => y);
  const [mx, my] = [mean(xs), mean(ys)];
  const spread = (values: number[], middle: number) => Math.sqrt(mean(values.map((value) => (value - middle) ** 2)));
  const [sx, sy] = [spread(xs, mx), spread(ys, my)];
  const slope = sy / sx;
  return { slope, offset: my - slope * mx, r: mean(pairs.map(([x, y]) => (x - mx) * (y - my))) / (sx * sy), pairs: pairs.length, from: Math.min(...xs), to: Math.max(...xs) };
}

const onAa = (line: Line, score: number) => line.offset + line.slope * score;

/** One model in one source, beside what the others measured at that same effort. */
interface Sample { model: Matched; own: Figure; others: Array<readonly [SourceId, Figure]> }
type Samples = Partial<Record<SourceId, Sample[]>>;

function samplesOf(models: readonly Matched[]): Samples {
  return Object.fromEntries(RATING.map((id) => [id, models.flatMap((model): Sample[] => {
    const effort = ratedEffort(model);
    const own = figureAt(model, id, effort) ?? best(model.figures[id]); // a source that ran other efforts is compared at its own
    const others = own ? RATING.flatMap((other) => {
      const figure = other === id ? undefined : figureAt(model, other, own.effort ?? effort);
      return figure ? [[other, figure] as const] : [];
    }) : [];
    return own && others.length ? [{ model, own, others }] : [];
  })]));
}

/** Every source's line and weight, as if the hidden value were not known. A source that shares too few models has none. */
function fitSources(samples: Samples, hidden?: { id: SourceId; model: Matched }): Lines {
  const lines: Lines = { aa: { slope: 1, offset: 0, r: NaN, pairs: 0, from: -Infinity, to: Infinity, error: NaN, weight: NaN } };
  const isHidden = (id: SourceId, { model }: Sample) => hidden?.id === id && hidden.model === model;
  const pairsOf = (id: SourceId) => (samples[id] ?? []).flatMap((sample): Pair[] => {
    const values = isHidden(id, sample) ? [] : sample.others.flatMap(([other, figure]) => (lines[other] && !isHidden(other, sample) ? [onAa(lines[other], figure.score)] : []));
    return values.length ? [[sample.own.score, mean(values)]] : [];
  });
  for (let round = 0; round < ROUNDS; round += 1) {
    for (const id of RATING) {
      const pairs = id === 'aa' ? [] : pairsOf(id);
      const line = pairs.length >= MIN_PAIRS ? fitLine(pairs) : undefined;
      if (line && Number.isFinite(line.slope)) lines[id] = { ...line, error: NaN, weight: NaN };
    }
  }
  for (const id of RATING) {
    const line = lines[id];
    if (!line) continue;
    const pairs = pairsOf(id);
    const error = Math.sqrt(mean(pairs.map(([score, others]) => (onAa(line, score) - others) ** 2)));
    Object.assign(line, { r: pairs.length ? fitLine(pairs).r : NaN, pairs: pairs.length, error, weight: 1 / Math.max(error, 1) ** 2 }); // no test is exact to less than a point
  }
  const cap = 2 * median(Object.values(lines).map((line) => line.weight));
  for (const line of Object.values(lines)) line.weight = Math.min(line.weight, cap);
  return lines;
}

/** Why a source cannot be put on the scale; undefined when it can. */
function misfit(lines: Lines, id: SourceId): string | undefined {
  const line = lines[id];
  if (!line || line.pairs < MIN_PAIRS) return `${SOURCES[id].name}: shares fewer than ${MIN_PAIRS} models with the others`;
  return line.r >= MIN_R ? undefined : `${SOURCES[id].name}: does not follow the others (r ${line.r.toFixed(2)} on ${line.pairs} models)`;
}

/** The mean of the values on AA's scale: each skill one vote, weighted by the mean weight of its sources. */
function scoreOf(values: ReadonlyArray<readonly [SourceId, number]>, lines: Lines): number | undefined {
  const skills = SKILLS.flatMap((skill) => {
    const parts = values.filter(([id]) => SOURCES[id].skill === skill).map(([id, value]) => [value, lines[id]!.weight] as const);
    return parts.length ? [[weightedMean(parts), mean(parts.map(([, weight]) => weight))] as const] : [];
  });
  return skills.length ? weightedMean(skills) : undefined;
}

/** One step up in effort of one model in one test, in points on AA's scale. */
export interface Step { test: SourceId; key: string; name: string; from: Effort; to: Effort; points: number; ratio: number; value: number; low: number; high: number; verdict: 'better' | 'worse' | 'usual'; flips: boolean }

/**
 * Every step up one test measured and its value (points per doubling of the test's own cost) against the usual one there.
 * Of an effort a test states twice for one model the best counts, as for its scores (matchModels): never a step high → high.
 * A test with a figure per effort has wide bounds on each single step, so a model that gets much dearer and hardly better
 * over several of them would pass as usual (24.12.2026): the widest climb to its top effort that is clear, and holds no
 * single step that is clear by itself, counts as a step too. The usual one stays the median of the single steps.
 */
export function effortSteps(models: readonly Matched[], test: SourceId, slope: number): { usual?: number; steps: Step[]; climbs?: Step[]; report: string[] } {
  const report: string[] = [];
  const half = (figure: Figure) => ((figure.high ?? figure.score) - (figure.low ?? figure.score)) / 2;
  const climbs: Step[] = [];
  const steps = models.flatMap((model): Step[] => {
    const stated = (model.figures[test] ?? []).filter((figure): figure is Figure & { effort: Effort } => figure.effort !== undefined);
    const once = [...new Set(stated.map((figure) => figure.effort))].map((effort) => best(stated.filter((figure) => figure.effort === effort)) as Figure & { effort: Effort });
    const measured = once.flatMap((figure) => (figure.cost ? [{ ...figure, cost: figure.cost }] : [])).sort((a, b) => effortRank(a.effort) - effortRank(b.effort));
    const stepOf = (down: typeof measured[number], up: typeof measured[number]): Step => {
      const ratio = up.cost / down.cost;
      const points = slope * (up.score - down.score);
      const bound = slope * Math.hypot(half(up), half(down)); // the two are measured apart from each other
      const doublings = Math.log2(ratio);
      return { test, key: model.key, name: model.name, from: down.effort, to: up.effort, points, ratio, value: points / doublings, low: (points - bound) / doublings, high: (points + bound) / doublings, verdict: 'usual', flips: false };
    };
    const top = measured.at(-1);
    if (top) climbs.push(...measured.slice(0, -2).filter((down) => top.cost / down.cost >= MIN_RATIO).map((down) => stepOf(down, top)));
    return measured.slice(1).flatMap((up, index): Step[] => {
      const down = measured[index];
      if (up.cost / down.cost >= MIN_RATIO) return [stepOf(down, up)];
      report.push(`${model.name} in ${SOURCES[test].name}: ${up.effort} costs ${(up.cost / down.cost).toFixed(2)}× of ${down.effort} – no value per cost`);
      return [];
    });
  });
  if (steps.length < MIN_STEPS) return { steps, report: [...report, `${SOURCES[test].name}: only ${steps.length} effort steps with a cost on both sides, no effort notes from it`] };
  const usual = median(steps.map((step) => step.value));
  const verdict = (step: Step, middle: number) => (step.low > middle ? 'better' : step.high < middle ? 'worse' : 'usual');
  for (const step of [...steps, ...climbs]) {
    step.verdict = verdict(step, usual);
    step.flips = steps.some((left) => verdict(step, median(steps.filter((other) => other !== left).map((other) => other.value))) !== step.verdict);
  }
  const told = new Set<string>();
  const singles = steps.filter(clear);
  for (const climb of climbs) { // widest first: a model's climbs start at its lowest effort
    if (!clear(climb) || told.has(climb.key) || singles.some((step) => step.key === climb.key && effortRank(step.to) > effortRank(climb.from))) continue;
    told.add(climb.key);
    steps.push(climb);
  }
  return { usual, steps, climbs, report };
}

const clear = (step: Step) => step.verdict !== 'usual' && !step.flips;
/** The steps that earn a note: clear of the usual one, also with any one step left out. */
export const notedSteps = (steps: readonly Step[]) => steps.filter(clear);

/**
 * A model's effort notes, one per step up that some test finds clearly better or worse value than usual. The other tests
 * that measured the same step are named with what they find, so two tests that disagree both show; a step only one test
 * measured says so. Steps in a row that one test alone measured, all with one verdict, read as one ("medium → max" for
 * medium → high → xhigh → max): a test with a figure per effort would otherwise fill the cell step by step.
 * `climbs`: every climb to a top effort, so a noted one names the tests that found the same climb usual.
 */
export function effortNotes(steps: readonly Step[], key: string, climbs: readonly Step[] = []): string[] {
  const noted = steps.filter((step) => step.key === key);
  const own = [...noted, ...climbs.filter((climb) => climb.key === key && !noted.includes(climb) && noted.some((step) => clear(step) && step.test !== climb.test && step.from === climb.from && step.to === climb.to))];
  const same = (step: Step) => own.filter((other) => other.from === step.from && other.to === step.to);
  const firsts = own.filter((step, index) => clear(step) && own.findIndex((other) => clear(other) && other.from === step.from && other.to === step.to) === index)
    .sort((a, b) => effortRank(a.from) - effortRank(b.from) || effortRank(a.to) - effortRank(b.to));
  const runs: Step[][] = [];
  for (const step of firsts) {
    const run = runs.at(-1);
    const last = run?.at(-1);
    if (run && last && same(last).length === 1 && same(step).length === 1 && last.test === step.test && last.verdict === step.verdict && last.to === step.from) run.push(step);
    else runs.push([step]);
  }
  const told = (step: Step, one: string) => {
    const size = Math.round(Math.abs(step.points));
    return `${step.points < 0 ? '−' : '+'}${size} ${size === 1 ? 'point' : 'points'} for ${step.ratio.toFixed(1)}× the cost in ${short(step.test)}${one}, ${step.verdict} value than usual`;
  };
  return runs.map((run) => {
    const [first] = run;
    if (run.length > 1) {
      const to = run[run.length - 1].to;
      const joined = { ...first, to, points: run.reduce((sum, step) => sum + step.points, 0), ratio: run.reduce((product, step) => product * step.ratio, 1) };
      return `${first.from} → ${to}: ${told(joined, ' (one test)')}`;
    }
    const all = same(first);
    const parts = all.filter(clear).map((step) => told(step, all.length === 1 ? ' (one test)' : ''));
    // a step whose verdict turns with one step left out is no finding either way
    const rest = all.filter((step) => !clear(step)).map((step) => `${short(step.test)}: ${step.verdict === 'usual' ? 'usual' : 'not clear'}`);
    return `${first.from} → ${first.to}: ${parts.join('; ')}${rest.length ? ` (${rest.join(', ')})` : ''}`;
  });
}

/**
 * The effort notes of the version before a model, each with that version's name ("Claude Opus 5.5 before it: high → max: …"):
 * a new model is first tested at one effort alone, so for weeks nothing of its own would say which step pays (24.12.2026).
 * Only the version right before it counts, and only until a test has measured a step of the model itself.
 */
function notesBefore(row: Row, rows: readonly Row[], measured: ReadonlySet<string>): string | undefined {
  if (measured.has(row.key)) return undefined;
  const own = lineOf(row.name, row.released);
  const [before] = rows.map((other) => ({ row: other, ...lineOf(other.name, other.released) })).filter((other) => later(own, other)).sort(latestFirst);
  if (!before?.row.note || !measured.has(before.row.key)) return undefined;
  return before.row.note.split(' · ').map((note) => `${before.row.name} before it: ${note}`).join(' · ');
}

/** Categories a board's text names before "…". */
const FIRSTS_NAMED = 3;
const categoryName = (category: string) => category.replace(/^industry_/, '').replaceAll('_', ' ');

/**
 * Where Arena ranks a model first of all models, board by board: "agent; agent capability (overall and all 3 categories);
 * text with style control: french". A board's own category "overall" counts as the board; the others are its categories.
 * `keyFor`: matchModels' key of a name, so "Hy4 (High)" meets the row "Tencent Hy4". Undefined where it leads none.
 */
export function firstsText(places: readonly First[], key: string, keyFor: (name: string) => string = keyOf): string | undefined {
  const firsts = places.filter(({ rank }) => !rank);
  const parts = (Object.keys(ARENA_BOARDS) as ArenaBoard[]).flatMap((board) => {
    const all = [...new Set(firsts.filter((first) => first.board === board && first.category !== 'overall').map((first) => first.category))];
    const own = firsts.filter((first) => first.board === board && keyFor(first.name) === key);
    if (!own.length) return [];
    const overall = own.some((first) => first.category === 'overall');
    const won = all.filter((category) => own.some((first) => first.category === category));
    const named = `${won.slice(0, FIRSTS_NAMED).map(categoryName).join(', ')}${won.length > FIRSTS_NAMED ? ', …' : ''}`;
    if (!overall) return [`${ARENA_BOARDS[board]}: ${named}`];
    if (!won.length) return [ARENA_BOARDS[board]];
    if (won.length < all.length) return [`${ARENA_BOARDS[board]} (overall and ${won.length} of ${all.length} categories: ${named})`];
    return [`${ARENA_BOARDS[board]} (overall and ${all.length === 1 ? 'its one category' : `all ${all.length} categories`})`];
  });
  return parts.length ? parts.join('; ') : undefined;
}

/** A model's cost per task, solved or not, as each test measured it at each effort, in that test's own dollars: never
 *  converted into another test's, never filled from one. */
export function taskCostsOf(model: Matched): Row['taskCosts'] {
  return COST_TESTS.flatMap((test) => [...EFFORT_ORDER, undefined].flatMap((at) => {
    const dollars = model.figures[test]?.find((figure) => figure.effort === at && figure.cost)?.cost;
    return dollars ? [{ test, ...(at ? { effort: at } : {}), dollars }] : [];
  }));
}

/** A source's figure measured at exactly this effort. */
const exactly = (model: Matched, id: SourceId, effort: Effort) => best(model.figures[id]?.filter((figure) => figure.effort === effort));

/** A model's scores at its other efforts, highest effort first; intelligence where a general test measured both efforts. */
export type EffortScores = Array<{ effort: Effort; overall: number; intelligence?: number }>;

/** One model of the table: scores up to 100 on AA's scale, costs in US dollars. */
export interface Row {
  key: string;
  name: string;
  /** Above 0: a model at or below 0 is left out, and so is one that AA alone rates. */
  overall: number;
  /** AA and Epoch: broad tests with exact answers; none where AA is the only one. Below 0 where the line runs below the end of AA's scale. */
  intelligence?: number;
  /** The newest release day a source names for it. */
  released?: string;
  /** The sources in the overall score. */
  sources: SourceId[];
  /** The effort the scores belong to, where a source states it. */
  effort?: Effort;
  /** The scores at the model's other efforts: its own, moved by what the sources that measured both efforts found. */
  efforts?: EffortScores;
  /** Per task, solved or not, in each test's own dollars (taskCostsOf): compare only inside one test; no effort where the test states none. */
  taskCosts: Array<{ test: (typeof COST_TESTS)[number]; effort?: Effort; dollars: number }>;
  /** Per solved task, in each test's own dollars: compare only inside one test. */
  solved: Array<{ test: SourceId; effort?: Effort; dollars: number }>;
  /** What SWE-rebench would roughly cost where it has not measured the model (estimates.mts): never among the measured figures. */
  estimated?: Pick<Row, 'taskCosts' | 'solved'>;
  votes?: { rating: number; effort?: Effort };
  note?: string;
  /** Where Arena ranks it first of all models (firstsText): "agent; text with style control: french". */
  firsts?: string;
  /** Sources whose score lies outside the models they were compared on: their line is drawn on. */
  extended?: SourceId[];
  /** Each open source's score of the model on AA's scale (AA's own figure is never repeated: only the averages carry it). */
  scaled?: Partial<Record<SourceId, number>>;
}

/** How far a hidden value of one source is missed by the model's other sources (mean, points). */
export interface Misses {
  all?: number;
  count: number;
  bySource: Partial<Record<SourceId, { miss: number; count: number }>>;
  /** The same hidden values of the open sources, predicted with AA among the others and without it. */
  withAa?: number;
  withoutAa?: number;
  compared: number;
  worst: string[];
}

function missesOf(samples: Samples): Misses {
  const seen = RATING.flatMap((id) => (samples[id] ?? []).flatMap((sample) => {
    if (sample.others.length < 2) return [];
    const lines = fitSources(samples, { id, model: sample.model });
    const line = lines[id];
    const known = sample.others.flatMap(([other, figure]) => (lines[other] ? [[other, onAa(lines[other], figure.score)] as const] : []));
    if (!line || known.length < 2) return [];
    const actual = onAa(line, sample.own.score);
    const open = known.filter(([other]) => other !== 'aa');
    return [{ id, name: sample.model.name, by: scoreOf(known, lines)! - actual, ...(open.length < known.length ? { without: scoreOf(open, lines)! - actual } : {}) }];
  }));
  const both = seen.filter((entry) => entry.without !== undefined);
  return {
    all: miss(seen.map((entry) => entry.by)),
    count: seen.length,
    bySource: Object.fromEntries(RATING.flatMap((id) => {
      const own = seen.filter((entry) => entry.id === id);
      return own.length ? [[id, { miss: miss(own.map((entry) => entry.by))!, count: own.length }]] : [];
    })),
    withAa: miss(both.map((entry) => entry.by)),
    withoutAa: miss(both.map((entry) => entry.without!)),
    compared: both.length,
    // of AA no single value is named: beside the published averages it would tell AA's own figure
    worst: seen.filter((entry) => entry.id !== 'aa').sort((a, b) => Math.abs(b.by) - Math.abs(a.by)).slice(0, 8).map((entry) => `${entry.name} in ${SOURCES[entry.id].name} ${signed(-entry.by)}`),
  };
}

export interface Table {
  rows: Row[];
  lines: Lines;
  misses: Misses;
  /** What AA alone would have rated, left out (21.12.2026: no value rests on AA alone): whole rows, and the intelligence of rows where AA is the only general test. */
  aaAlone: { rows: string[]; intelligence: string[] };
  usual: Partial<Record<SourceId, number>>;
  steps: Step[];
  /** What each model is good for, by its base key (about.mts). */
  notes: Record<string, string>;
  report: string[];
}

/** Not cut at 0: a value below the end of AA's scale stays below 0, so the table can say so. */
const round = (value: number) => Math.round(Math.min(100, value) * 10) / 10;
const signed = (value: number) => `${value < 0 ? '−' : '+'}${Math.abs(value).toFixed(1)}`;

/** The table from the answers at hand; throws when a source cannot be put on the scale. */
export function buildTable(answers: Answers, arenaFirsts: readonly First[] = [], publicList: readonly Listed[] = []): Table {
  if (!answers.aa) throw new Error('no figures of Artificial Analysis: there is no scale to put the others on');
  const { models, report, keyFor } = matchModels(answers);
  const samples = samplesOf(models);
  const lines = fitSources(samples);
  for (const id of RATING) {
    const why = answers[id] && misfit(lines, id);
    if (why) throw new Error(why);
  }
  const usual: Table['usual'] = {};
  const steps: Step[] = [], climbs: Step[] = [];
  for (const test of COST_TESTS) {
    const line = lines[test];
    if (!line) continue;
    const measured = effortSteps(models, test, line.slope);
    usual[test] = measured.usual;
    steps.push(...measured.steps);
    climbs.push(...measured.climbs ?? []);
    report.push(...measured.report);
  }
  const newest = Date.parse(answers.epoch?.date ?? '');
  const recent = (model: Matched) => model.figures.epoch?.some((figure) => figure.released && newest - Date.parse(figure.released) <= RECENT_DAYS * 86_400_000);
  const left = { older: [] as string[], low: [] as string[], unrated: [] as Matched[] };
  const aaAlone: Table['aaAlone'] = { rows: [], intelligence: [] };
  const rows = models.flatMap((model): Row[] => {
    const effort = ratedEffort(model);
    const known = RATING.filter((id) => model.figures[id]?.length);
    if (!known.length) {
      left.unrated.push(model);
      return [];
    }
    if (known.every((id) => id === 'epoch') && !recent(model)) {
      left.older.push(model.name);
      return [];
    }
    const extended: SourceId[] = [];
    const values = known.flatMap((id) => {
      const figure = figureAt(model, id, effort);
      if (!figure) report.push(`${model.name}: ${SOURCES[id].name} rates it at ${model.figures[id]!.map((other) => other.effort).join(', ')}, the table at ${effort} – not in its overall score`);
      if (!figure) return [];
      if (figure.score < lines[id]!.from || figure.score > lines[id]!.to) extended.push(id);
      return [[id, onAa(lines[id]!, figure.score)] as const];
    });
    const open = ([id]: readonly [SourceId, number]) => id !== 'aa';
    // AA's index on its own scale is AA's own figure: a value only it gives is left out, never published (21.12.2026).
    if (!values.some(open)) {
      aaAlone.rows.push(model.name);
      return [];
    }
    const general = values.filter(([id]) => SOURCES[id].skill === 'general');
    const [overall, rawIntelligence] = [values, general].map((part) => scoreOf(part, lines));
    if (overall === undefined || !(overall > 0)) {
      left.low.push(model.name);
      return [];
    }
    const intelligence = general.some(open) ? rawIntelligence : undefined;
    if (general.length && intelligence === undefined) aaAlone.intelligence.push(model.name);
    // At another effort: the scores moved by what the sources that measured exactly both efforts found there.
    const atOthers = (base: number, baseIntelligence: number | undefined): EffortScores => (!effort ? [] : EFFORT_ORDER.filter((at) => at !== effort).flatMap((at) => {
      const shifts = known.flatMap((id) => {
        const [here, there] = [exactly(model, id, effort), exactly(model, id, at)];
        return here && there ? [[id, lines[id]!.slope * (there.score - here.score)] as const] : [];
      });
      const [move, moveGeneral] = [shifts, shifts.filter(([id]) => SOURCES[id].skill === 'general')].map((part) => scoreOf(part, lines));
      return move === undefined ? [] : [{ effort: at, overall: round(base + move), ...(baseIntelligence !== undefined && moveGeneral !== undefined ? { intelligence: round(baseIntelligence + moveGeneral) } : {}) }];
    }).sort((a, b) => effortRank(b.effort) - effortRank(a.effort)));
    const efforts = atOthers(overall, intelligence);
    const nearest = (id: SourceId) => figureAt(model, id, effort) ?? best(model.figures[id]); // another effort is named beside its figure
    const solved = SOLVED_TESTS.flatMap((test) => {
      const figure = nearest(test);
      return figure?.solved ? [{ test, ...(figure.effort ? { effort: figure.effort } : {}), dollars: figure.solved }] : [];
    });
    const votes = nearest('votes');
    const notes = effortNotes(steps, model.key, climbs);
    const released = Object.values(model.figures).flatMap((figures) => (figures ?? []).flatMap((figure) => figure.released ?? [])).sort().at(-1);
    const firsts = firstsText(arenaFirsts, model.key, keyFor);
    return [{
      key: model.key,
      name: model.name,
      overall: round(overall),
      ...(intelligence !== undefined ? { intelligence: round(intelligence) } : {}),
      ...(released ? { released } : {}),
      sources: values.map(([id]) => id),
      ...(effort ? { effort } : {}),
      ...(efforts.length ? { efforts } : {}),
      taskCosts: taskCostsOf(model),
      solved,
      ...(votes ? { votes: { rating: Math.round(votes.score), ...(votes.effort ? { effort: votes.effort } : {}) } } : {}),
      ...(notes.length ? { note: notes.join(' · ') } : {}),
      ...(firsts ? { firsts } : {}),
      ...(extended.length ? { extended } : {}),
      scaled: Object.fromEntries(values.filter(open).map(([id, value]) => [id, round(value)])),
    }];
  }).sort(byOverall);
  const stepped = new Set(models.filter(({ figures }) => COST_TESTS.some((test) => new Set(figures[test]?.flatMap(({ effort, cost }) => (effort && cost ? [effort] : []))).size > 1)).map(({ key }) => key));
  const inherited = rows.map((row) => notesBefore(row, rows, stepped)); // all read before one is written: never a note handed on twice
  for (const [index, note] of inherited.entries()) if (note) rows[index].note = note;
  for (const [index, estimated] of estimatesOf(rows).entries()) if (estimated) rows[index].estimated = estimated;
  if (left.low.length) report.push(`at or below 0 on AA's scale, left out: ${left.low.join(', ')}`);
  if (aaAlone.rows.length) report.push(`rated by AA alone, left out (no value rests on AA alone): ${aaAlone.rows.length} models – ${aaAlone.rows.join(', ')}`);
  if (aaAlone.intelligence.length) report.push(`intelligence from AA alone, left out: ${aaAlone.intelligence.length} models – ${aaAlone.intelligence.join(', ')}`);
  if (left.older.length) report.push(`only in Epoch and older than ${RECENT_DAYS} days before its newest model, left out: ${left.older.length} models`);
  for (const id of SOURCE_IDS.filter((source) => !SOURCES[source].skill)) {
    const names = left.unrated.filter((model) => model.figures[id]).map((model) => model.name);
    if (names.length) report.push(`${SOURCES[id].name}: ${names.length} models no test of the overall score knows, left out: ${names.join(', ')}`);
  }
  return { rows, lines, misses: missesOf(samples), aaAlone, usual, steps, notes: aboutTexts({ rows, listed: publicList, firsts: arenaFirsts, keyFor }), report };
}

const byOverall = (a: Row, b: Row) => b.overall - a.overall || a.name.localeCompare(b.name);

/** The rows no newer version of the same line stands beside. */
export function newestRows(rows: readonly Row[]): Row[] {
  const named = rows.map((row) => ({ row, ...lineOf(row.name, row.released) }));
  return named.filter((own) => !named.some((other) => later(other, own))).map(({ row }) => row);
}

/** The rows to choose from today: two tests or more, a cost measured in Arena, and no newer version of the same line among them. */
export function currentRows(rows: readonly Row[]): Row[] {
  return newestRows(rows.filter((row) => row.sources.length > 1 && row.taskCosts.some((cost) => cost.test === 'arena')));
}

/** What a run got from one source: its answer, or why there is none. */
export type Got = { answer: Answer } | { error: string };
/** The answer a run uses, and whether it is the one of an earlier run. */
export interface Used { answer?: Answer; lastGood: boolean; why?: string }

const answersOf = (used: Record<SourceId, Used>): Answers => Object.fromEntries(SOURCE_IDS.flatMap((id) => (used[id].answer ? [[id, used[id].answer]] : [])));

/**
 * Each source's fresh answer when it holds against its last good one, else that one. Then the sources are put on one scale:
 * the one that follows the others least, if it is broken, gives way to its last good answer or drops out, until all fit.
 */
export function chooseAnswers(got: Record<SourceId, Got>, last: Answers): Record<SourceId, Used> {
  const used = Object.fromEntries(SOURCE_IDS.map((id): [SourceId, Used] => {
    const [fresh, before] = [got[id], last[id]];
    const why = 'error' in fresh ? fresh.error
      : before && fresh.answer.figures.length < before.figures.length / 2 ? `${SOURCES[id].name}: ${fresh.answer.figures.length} rows, ${before.figures.length} the last time`
      : before && fresh.answer.date < before.date ? `${SOURCES[id].name}: of ${fresh.answer.date}, older than the last good one of ${before.date}`
      : undefined;
    return [id, 'answer' in fresh && !why ? { answer: fresh.answer, lastGood: false } : { answer: before, lastGood: before !== undefined, why }];
  })) as Record<SourceId, Used>;
  while (used.aa.answer) {
    const lines = fitSources(samplesOf(matchModels(answersOf(used)).models));
    const [worst] = RATING.filter((id) => used[id].answer && misfit(lines, id)).sort((a, b) => (lines[a]?.r || -1) - (lines[b]?.r || -1));
    if (!worst || RATING.every((id) => id === 'aa' || !used[id].answer)) break;
    const why = [used[worst].why, misfit(lines, worst)].filter(Boolean).join('; the last good answer does not fit either: ');
    used[worst] = !used[worst].lastGood && last[worst] ? { answer: last[worst], lastGood: true, why } : { lastGood: false, why };
  }
  return used;
}

const dollars = (value: number) => `$${value.toFixed(value >= 0.1 ? 2 : 3)}`;
const cell = (text: string) => text.replaceAll('|', '/').replace(/([[\]<>*_`])/g, '\\$1');
const short = (id: SourceId) => (id === 'aa' ? 'AA' : SOURCES[id].name);
const sourcesText = (row: Row) => `${row.sources.length} (${row.sources.map(short).join(', ')}${row.sources.length === 1 ? ' only' : ''})`;
const votesText = ({ votes }: Row) => (votes ? `${votes.rating}${votes.effort ? ` (${votes.effort})` : ''}` : '–');
const listed = (used: Record<SourceId, Used>) => SOURCE_IDS.filter((id) => used[id].answer);
const dated = (id: SourceId, used: Record<SourceId, Used>) => `${used[id].answer?.date}${used[id].lastGood ? ' (last good answer)' : ''}`;
/** A source's licence for the answer this run used: AA's depends on the route it came by (sources.mts AA_VIA). */
const licenceOf = (id: SourceId, used: Record<SourceId, Used>) => used[id].answer?.licence ?? SOURCES[id].licence;
const credited = (id: SourceId, used: Record<SourceId, Used>) => `${SOURCES[id].credit}, ${dated(id, used)}, licence: ${licenceOf(id, used)}`;

/** One cost column of the table: one test, one scheme (21.12.2026, Stanislaus), its efforts in its own dollars. */
export interface CostColumn { head: string; figures: (row: Row) => ReadonlyArray<{ effort?: Effort; dollars: number }> }
export const COST_COLUMNS: readonly CostColumn[] = [
  ...COST_TESTS.map((test) => ({ head: `Cost per task, ${SOURCES[test].name}`, figures: (row: Row) => row.taskCosts.filter((cost) => cost.test === test) })),
  ...SOLVED_TESTS.map((test) => ({ head: `Cost per solved task, ${SOURCES[test].name}`, figures: (row: Row) => row.solved.filter((entry) => entry.test === test) })),
];
const costCell = (figures: ReadonlyArray<{ effort?: Effort; dollars: number }>) => figures.map((figure) => `${figure.effort ? `${figure.effort} ` : ''}${dollars(figure.dollars)}`).join(' · ') || '–';

/**
 * The cost columns that stand beside these rows: a column needs a figure in a quarter of them, two at least; one that
 * covers fewer is left out and named, since a column of gaps compares nothing and another test may never fill them.
 */
export function costColumns(rows: readonly Row[]): { shown: CostColumn[]; dropped: Array<{ column: CostColumn; count: number }> } {
  const need = Math.max(2, Math.ceil(rows.length / 4));
  const counted = COST_COLUMNS.map((column) => ({ column, count: rows.filter((row) => column.figures(row).length).length }));
  return { shown: counted.filter((entry) => entry.count >= need).map((entry) => entry.column), dropped: counted.filter((entry) => entry.count < need) };
}

/** The words beside a score that holds no coding test (lead 1 of the check, 19.12.2026). */
const CODING = 'without SWE-rebench or DeepSWE it says nothing about coding; there the nearest figure is its cost per solved task in SWE-rebench or DeepSWE, where it has one';
const scoreText = (value: number | undefined) => (value === undefined ? '–' : value < 0 ? '<0' : value.toFixed(0));
/** A score at the rated effort, then at the model's other efforts: "64 (max), 60 (high)"; `named`: the effort stands also alone. */
function byEffort(row: Row, value: number | undefined, at: (entry: EffortScores[number]) => number | undefined, named: boolean): string {
  const others = value === undefined ? [] : (row.efforts ?? []).flatMap((entry) => {
    const other = at(entry);
    return other === undefined ? [] : [`${scoreText(other)} (${entry.effort})`];
  });
  return [`${scoreText(value)}${row.effort && (named || others.length) ? ` (${row.effort})` : ''}`, ...others].join(', ');
}
/** What the three values of a model are: the words of the table and of lines.md. */
const OVERALL = "Overall: the tests named beside it together – agent work (Arena's agent sessions), coding (SWE-rebench, DeepSWE), general tests (Artificial Analysis, Epoch) –, each skill one vote, on Artificial Analysis' 0–100 scale";
const INTELLIGENCE = 'Intelligence: the general tests with exact answers alone (Artificial Analysis, Epoch); – where Artificial Analysis is the only one';
/** What table.json and the feed carry of the sources: AA's figures only inside the averages (21.12.2026). */
export const BLENDED = "Rescaled onto Artificial Analysis' 0–100 scale and averaged; no figure of Artificial Analysis is published on its own, and no row or intelligence value rests on it alone.";
const COSTS = "Cost per task (solved or not) and cost per solved task: one column per test, in that test's own dollars at the efforts it ran – compare only inside one column, a gap is a gap";
const ARENA_VOTES = "Arena (people's votes): people vote blind for the better of two real answers, thousands of votes per model – the best signal for how an answer feels in practice; arena.ai's default text board with style control, so style and length sway it less; 100 points apart, the higher one wins about 64 of 100 votes.";
const ARENA_FIRSTS = 'Arena rank 1 on: the Arena boards (agent sessions, text, webdev, vision) and their categories where Arena ranks the model first of all models (its field rank, so models it cannot tell apart can share the place), at any effort Arena lists it at; a board released over a week before the newest one is left out; "none": first on none.';
/** The credit of Arena's first places: the boards they come from (a stale board was left out, so it is not named) and their releases. */
export const firstsCredit = (date: string, firsts: readonly First[]) => {
  const boards = (Object.keys(ARENA_BOARDS) as ArenaBoard[]).filter((board) => firsts.some((first) => first.board === board));
  return `Arena (lmarena-ai), the first places (field rank) on its boards ${boards.map((board) => ARENA_BOARDS[board]).join(', ')} (https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset), ${date}, licence: CC BY 4.0`;
};
/** The release of Arena's first places, "oldest to newest" where its boards differ; undefined without them. */
function firstsDate(firsts: readonly First[]): string | undefined {
  const dates = firsts.map((first) => first.date).sort();
  return dates.length ? (dates[0] === dates.at(-1) ? dates[0] : `${dates[0]} to ${dates.at(-1)}`) : undefined;
}

/** The table as Markdown; `rows` are the table's or the short table's (`chosen`: how many it chose from, of how many). */
export function tableText(rows: readonly Row[], used: Record<SourceId, Used>, chosen?: { current: number; all: number }, firsts: readonly First[] = []): string {
  const { shown, dropped } = costColumns(rows);
  const lines = rows.map((row) => `| ${[
    cell(row.name),
    `${row.extended?.some((id) => row.sources.includes(id)) ? '~' : ''}${byEffort(row, row.overall, (entry) => entry.overall, true)}`,
    byEffort(row, row.intelligence, (entry) => entry.intelligence, false), sourcesText(row), ...shown.map((column) => costCell(column.figures(row))),
    votesText(row), cell(row.firsts ?? (firsts.length ? 'none' : '–')), cell(row.note ?? ''),
  ].join(' | ')} |`);
  const day = firstsDate(firsts);
  const heads = ['Model', 'Overall', 'Intelligence', 'Tests', ...shown.map((column) => column.head), "Arena (people's votes)", 'Arena rank 1 on', 'Effort note'];
  const left = dropped.length ? ` Left out, as fewer than a quarter of these models have a figure there: ${dropped.map(({ column, count }) => `${column.head} (${count} of ${rows.length})`).join(', ')}.` : '';
  return [
    '# Model table', '',
    ...(chosen === undefined ? [] : [`The ${rows.length} best of the ${chosen.current} models that have two tests or more and a measured cost, each in its newest version; ${chosen.all} in all: table-all.md.`, '']),
    `${OVERALL}, at the effort in brackets, the model's other efforts after it; ${CODING}. ${INTELLIGENCE}; <0: below the end of the scale. ~ beside a score: outside the models its source was compared on. ${COSTS}.${left} ${ARENA_VOTES} ${ARENA_FIRSTS} –: not measured.`, '',
    `| ${heads.join(' | ')} |`, `|${'---|'.repeat(heads.length)}`, ...lines, '',
    'Sources (credited as their licences ask), rescaled and averaged:', '', ...listed(used).map((id) => `- ${short(id)}: ${SOURCES[id].credit}, ${dated(id, used)} – licence: ${licenceOf(id, used)}`),
    ...(day ? [`- Arena rank 1: ${firstsCredit(day, firsts)}`] : []), '',
  ].join('\n');
}

/** The short table: the first SHORT_ROWS of the current rows, and how many it chose from. */
export function shortText(rows: readonly Row[], used: Record<SourceId, Used>, firsts: readonly First[] = []): string {
  const current = currentRows(rows);
  return tableText(current.slice(0, SHORT_ROWS), used, { current: current.length, all: rows.length }, firsts);
}

/** The lines an AI reads beside the table. */
export function guideText(table: Table, used: Record<SourceId, Used>, firsts: readonly First[] = []): string {
  const usual = COST_TESTS.flatMap((test) => (table.usual[test] !== undefined ? [`${table.usual[test].toFixed(0)} points in ${short(test)}`] : []));
  const day = firstsDate(firsts);
  return [
    `Model table from ${listed(used).map((id) => `${SOURCES[id].name} ${dated(id, used)}`).join(', ')}.`,
    `${OVERALL}, at the effort in brackets, the model's other efforts after it; ${CODING}.${table.misses.all ? ` Off by about ${table.misses.all.toFixed(0)} points, so a smaller gap is no difference;` : ''} with a single test it is less sure. ${INTELLIGENCE}; <0: below the end of the scale.`,
    ARENA_VOTES,
    ...(day ? [ARENA_FIRSTS] : []),
    'Good for what: Arena measures real agent sessions and their price, so it says most about agent work; Artificial Analysis and Epoch about exact answers, SWE-rebench and DeepSWE about coding.',
    'For easy jobs look at the cost per task (solved or not), for hard ones at the cost per solved task. Each test has its own column in its own dollars: compare only inside one column. Both are comparison figures, not a forecast for your job.',
    `An effort note stands only where a step up, or the climb to the top effort, is clearly better or worse value than usual${usual.length ? ` (usual for twice the cost: ${usual.join(', ')})` : ''}; the other tests that measured the same step stand beside it with what they found, "(one test)" where none did. "… before it": no step of this model is measured yet, so it is the version before it. No note: nothing unusual measured, or nothing measured.`,
    'These are tests of demanding work. On simple jobs the models lie closer together than here, so a cheaper one often does as well.',
    'Where your own experience with a model disagrees with the table, your experience counts.',
    `Sources: ${[...listed(used).map((id) => `${SOURCES[id].credit}, licence: ${licenceOf(id, used)}`), ...(day ? [firstsCredit(day, firsts)] : [])].join('; ')}.`, '',
  ].join('\n');
}

const points = (value: number | undefined) => (value === undefined ? '–' : value.toFixed(1));

export function reportText(table: Table, used: Record<SourceId, Used>): string {
  const { misses, lines, aaAlone } = table;
  const total = Object.values(lines).reduce((sum, line) => sum + line.weight, 0);
  const alone = (id: SourceId) => table.rows.filter((row) => row.sources.length === 1 && row.sources[0] === id).map((row) => row.name);
  const { dropped } = costColumns(currentRows(table.rows).slice(0, SHORT_ROWS));
  return [
    '# Report', '', '## Sources', '',
    ...SOURCE_IDS.map((id) => {
      const { answer, lastGood, why } = used[id];
      return `- ${SOURCES[id].credit}; licence: ${licenceOf(id, used)}. ${answer ? `${answer.figures.length} rows of ${answer.date}${lastGood ? ', the LAST GOOD answer' : ''}${answer.skipped ? `, ${answer.skipped} rows without a usable name or score` : ''}` : 'LEFT OUT'}${why ? ` – ${why}` : ''}`;
    }),
    '', "## Fit on Artificial Analysis' scale", '', 'r: how well a source follows the mean of the others. Weight: its share if a model had every source and no skills. Miss: a value hidden and predicted from the other sources of that model (two or more).', '',
    '| Source | skill | shared models | r | points = | weight | mean miss, value hidden |', '|---|---|---|---|---|---|---|',
    ...RATING.flatMap((id) => {
      const line = lines[id];
      return line ? [`| ${SOURCES[id].name} | ${SOURCES[id].skill} | ${line.pairs} | ${line.r.toFixed(2)} | ${id === 'aa' ? 'the scale' : `${line.offset.toFixed(2)} + ${line.slope.toFixed(3)} × score`} | ${(line.weight / total).toFixed(2)} | ${misses.bySource[id] ? `${points(misses.bySource[id].miss)} on ${misses.bySource[id].count}` : '–'} |`] : [];
    }),
    '', `All together: ${points(misses.all)} points on ${misses.count} hidden values. Furthest from what the others say: ${misses.worst.join(', ') || '–'}.`,
    '', '## With and without Artificial Analysis', '',
    `The same ${misses.compared} hidden values of the open sources, predicted with AA among the others: ${points(misses.withAa)} points off; without it: ${points(misses.withoutAa)}. AA's own values, predicted from the open sources: ${points(misses.bySource.aa?.miss)}.`,
    '', `No value rests on AA alone (21.12.2026): left out are ${aaAlone.rows.length} models AA alone rates${aaAlone.rows.length ? ` (${aaAlone.rows.join(', ')})` : ''} and the intelligence of ${aaAlone.intelligence.length} models where AA is the only general test${aaAlone.intelligence.length ? ` (${aaAlone.intelligence.join(', ')})` : ''}. AA's own figures stay in this run: the lines are drawn on its scale, and without it there is no table.`,
    '', '## Cost columns', '', `One column per test and scheme, never converted into another test's dollars or filled from one (21.12.2026). In the short table a column needs a figure in a quarter of its rows${dropped.length ? `; left out there: ${dropped.map(({ column, count }) => `${column.head} (${count})`).join(', ')}` : ''}. Rows with a figure in the whole table: ${COST_COLUMNS.map((column) => `${column.head} ${table.rows.filter((row) => column.figures(row).length).length}`).join(', ')}.`,
    '', '## Effort steps', '', `Usual points per doubling of the cost (median): ${COST_TESTS.map((test) => `${SOURCES[test].name} ${points(table.usual[test])}`).join(', ')}. Each test's steps take its own cost per task and the bounds of its own figures; AA via OpenRouter names neither effort nor cost, so it has none. A note needs the bounds clear of the median, with any one step left out too; the other tests that measured the same step stand beside it with what they found. The widest climb to a top effort that is clear, and holds no clear single step, stands here too.`, '',
    '| Test | Step | points | cost | points per doubling (95% bounds) | verdict |', '|---|---|---|---|---|---|',
    ...table.steps.map((step) => `| ${SOURCES[step.test].name} | ${cell(step.name)} ${step.from} → ${step.to} | ${step.points.toFixed(1)} | ${step.ratio.toFixed(2)}× | ${step.value.toFixed(1)} (${step.low.toFixed(1)} to ${step.high.toFixed(1)}) | ${step.verdict}${step.flips ? ', flips when one step is left out: no note' : ''} |`),
    '', '## Texts', '', "What about.mts writes of each model, by its base key; a model without a row in the table is a newer version of one.", '', ...Object.entries(table.notes).map(([key, note]) => `- ${table.rows.find((row) => row.key === key)?.name ?? key}: ${cell(note)}`),
    '', '## Names', '', ...RATING.filter((id) => id !== 'aa').map((id) => `- Only in ${SOURCES[id].name}: ${alone(id).join(', ') || 'none'}`), ...table.report.map((line) => `- ${line}`), '',
  ].join('\n');
}

/** The answers without AA's own figures: table.json keeps only these, so AA has no last good answer (no table without a fresh one). */
const withoutAa = ({ aa: _, ...open }: Answers): Answers => open;

/** The open answers the table of an earlier run was built from; AA's figures, where an older file holds them, are not used. */
export function readLast(file: string): Answers {
  const { sources = {} } = JSON.parse(readFileSync(file, 'utf8')) as { sources?: Answers };
  for (const answer of Object.values(sources)) {
    if (typeof answer?.date !== 'string' || !Array.isArray(answer.figures) || !answer.figures.every((figure) => typeof figure?.name === 'string' && Number.isFinite(figure.score))) throw new Error(`${file} is no model table`);
  }
  return withoutAa(sources);
}

/** Arena's first places an earlier run kept; none where the file holds none or holds them in another shape. */
export function lastFirsts(file: string): First[] {
  let firsts: unknown;
  try {
    ({ firsts } = JSON.parse(readFileSync(file, 'utf8')) as { firsts?: unknown });
  } catch {
    return [];
  }
  const sound = (first: Partial<First> | null) => typeof first?.board === 'string' && Object.hasOwn(ARENA_BOARDS, first.board) && typeof first.category === 'string' && typeof first.name === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(String(first.date))
    && (first.rank === undefined || (Number.isInteger(first.rank) && first.rank > 1));
  return Array.isArray(firsts) && firsts.every(sound) ? (firsts as First[]) : [];
}

/** The cut of OpenRouter's public list an earlier run kept, as LISTED reads it; undefined where the file holds none. */
export function lastListed(file: string): string | undefined {
  try {
    const { listed: kept } = JSON.parse(readFileSync(file, 'utf8')) as { listed?: unknown };
    const text = JSON.stringify(kept);
    LISTED.read(text);
    return text;
  } catch {
    return undefined;
  }
}

/** A digest of AA's figures: the table keeps it instead of them, so check.mts --aa can tell the answer it was built from. */
export const aaDigest = (answer: Answer) => createHash('sha256').update(JSON.stringify(answer.figures)).digest('hex');

async function got(read: () => Answer | Promise<Answer>): Promise<Got> {
  try {
    return { answer: await read() };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/** The command; returns the exit code. `env` may hold OPENROUTER_API_KEY (sources.mts AA_VIA); it goes into no file. */
export async function main(args: readonly string[], env: Env, print: (line: string) => void = console.log): Promise<number> {
  const { values } = parseArgs({ args: [...args], options: { out: { type: 'string' }, recorded: { type: 'string' }, last: { type: 'string' }, save: { type: 'string' } } });
  if (!values.out) throw new Error('--out is required');
  if (values.save && values.recorded) throw new Error('--save keeps live answers: not with --recorded');
  const out = path.resolve(values.out);
  const now = new Date().toISOString();
  const { recorded } = values;
  const save = values.save && path.resolve(values.save);
  if (save) mkdirSync(save, { recursive: true });
  const fresh = {} as Record<SourceId, Got>;
  for (const id of SOURCE_IDS) {
    const { file, read } = RECORDS[id];
    fresh[id] = await got(async () => {
      if (recorded) return read(readFileSync(path.join(recorded, file), 'utf8'));
      const text = await fetchText(id, undefined, env);
      if (save) writeFileSync(path.join(save, file), text);
      return read(text);
    });
  }
  const lastFile = values.last ?? path.join(out, 'table.json');
  let last: Answers = {};
  if (values.last || existsSync(lastFile)) {
    try {
      last = readLast(lastFile);
    } catch (error) {
      print(`no last good answers: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  // Arena's first places only name where a model wins: when they cannot be read, the last good ones stay, else none
  let firsts: First[] = [];
  try {
    const file = recorded && path.join(recorded, FIRSTS.file);
    if (!file || existsSync(file)) {
      const text = file ? readFileSync(file, 'utf8') : await FIRSTS.text();
      if (save) writeFileSync(path.join(save, FIRSTS.file), text);
      firsts = FIRSTS.read(text);
    }
  } catch (error) {
    firsts = existsSync(lastFile) ? lastFirsts(lastFile) : [];
    print(`Arena firsts left out of this run (${error instanceof Error ? error.message : String(error)})${firsts.length ? `: the last good ones of ${firstsDate(firsts)} stay` : ''}`);
  }
  // OpenRouter's public list (Design Arena's places, list prices, release days) only feeds the texts: the same way
  let publicList: string | undefined;
  try {
    const file = recorded && path.join(recorded, LISTED.file);
    if (!file || existsSync(file)) {
      const text = file ? readFileSync(file, 'utf8') : await LISTED.text();
      if (save) writeFileSync(path.join(save, LISTED.file), text);
      LISTED.read(text);
      publicList = text;
    }
  } catch (error) {
    publicList = existsSync(lastFile) ? lastListed(lastFile) : undefined;
    print(`OpenRouter's public list left out of this run (${error instanceof Error ? error.message : String(error)})${publicList ? ': the last good one stays' : ''}`);
  }
  const used = chooseAnswers(fresh, last);
  for (const id of SOURCE_IDS) if (used[id].why) print(`${SOURCES[id].name} left out of this run (${used[id].why})${used[id].lastGood ? `: the last good answer of ${used[id].answer?.date} stays` : ''}`);
  const answers = answersOf(used);
  if (!RATING.some((id) => id !== 'aa' && answers[id])) throw new Error('no open source has a usable answer: no table');
  const table = buildTable(answers, firsts, publicList ? LISTED.read(publicList) : []);
  const day = firstsDate(firsts);
  const credits = [...listed(used).map((id) => credited(id, used)), ...(day ? [firstsCredit(day, firsts)] : []), ...(publicList ? [LISTED_CREDIT] : [])];
  // beside the answers: Arena's first places and OpenRouter's public list for the next run, and of AA's figures only their digest (check.mts --aa)
  const kept = { ...(firsts.length ? { firsts } : {}), ...(publicList ? { listed: JSON.parse(publicList) as unknown } : {}), ...(answers.aa ? { aaDigest: aaDigest(answers.aa) } : {}) };
  const files = {
    'table.json': `${JSON.stringify({ $source: `${credits.join('; ')}. ${BLENDED}`, built: now, usualStep: table.usual, rows: table.rows, notes: table.notes, sources: withoutAa(answers), ...kept })}\n`,
    'table.md': shortText(table.rows, used, firsts),
    'table-all.md': tableText(table.rows, used, undefined, firsts),
    'lines.md': guideText(table, used, firsts),
    'report.md': reportText(table, used),
  };
  mkdirSync(out, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(out, name), text);
  print(`wrote ${Object.keys(files).join(', ')} to ${out} (${table.rows.length} models)`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2), process.env).then(
    (code) => { process.exitCode = code; },
    (error: unknown) => { console.error(`model-table: ${error instanceof Error ? error.message : String(error)}`); process.exitCode = 1; },
  );
}
