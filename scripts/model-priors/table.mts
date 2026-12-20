// Builds the model table an AI picks models by, from the open sources in sources.mts: an overall score, intelligence alone,
// cost per task and cost per solved task as separate figures, people's votes beside them. The daily workflow
// (.github/workflows/model-priors.yml) builds it, generate.mts puts its scores into the feed the app reads (20.12.2026).
// table.json holds AA's figures and feeds only that feed; model-table.json beside this file is a copy of table-open.json,
// the same table without AA's figures (its free access allows no redistribution): the workflow's --last and its fallback
// when the live build fails.
//   node scripts/model-priors/table.mts --out <dir>                  live: no account needed; AA with
//                                                                    ARTIFICIAL_ANALYSIS_API_KEY, or --aa <recorded file>
//   node scripts/model-priors/table.mts --recorded <dir> --out <dir> no network: the files of sources.mts RECORDS and aa.json
//                                                                    in <dir>
//   --last <table.json>  the table of the run before (default: the one in --out)
//   --save <dir>         live: also keep each open source's answer there as its recorded file (AA's never: no redistribution)
// It writes table.json (figures, and for the next run each source's answer and Arena's first places; of AA's figures only a
// digest for check.mts), table-open.json (the same without AA's figures),
// table.md (the short table, see currentRows),
// table-all.md, table-without-aa.md, lines.md (what the AI reads beside the table) and report.md (fits, misses, names
// without a match).
//
// Scale: each source is put on AA's by the straight line that gives it the mean and the spread of the other sources on the
// models they share, all lines fitted in turns until they stand still. Overall: each skill (general, agentic, coding) one
// vote, its sources weighted by the inverse of their squared error against the others, at most twice the median weight.
// Compared on 19.12.2026 by hiding each known value and predicting it from the model's other sources (126 values, mean miss
// in points): this 3.49, all sources weighted alike 3.48, without skills 3.45, outliers damped 3.49 – within chance; with a
// made-up source of wrong values 5.72, where the plain mean misses by 6.56.
// Which effort: the one Arena rates the model best at (else the next source that states one). A source counts at exactly
// that effort, or when it states none. For its line a source that ran another effort is compared at its own: with the figures
// that state none left out there, SWE-rebench would share too few models and the mean miss stay the same (3.6, 19.12.2026).
// Cost per task: Arena's, with DeepSWE's divided by how much dearer its tasks are on the same models and efforts. Cost per
// solved task stays apart per test: two tests agree too little on it (r 0.41 on 21 models) for one scale.
// Other efforts: the rated effort's scores, moved by what the sources that measured exactly both efforts found.
// Effort note: points per doubling of the cost between two measured efforts of one model, against the median of all such
// steps of the same test; AA's steps (its variants per effort) take AA's own cost to run its index, per task. A note needs
// the 95% bounds of the step clear of that median, also with any one step left out; the other tests that measured the same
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
import { fetchAa, KEY_ENV } from './generate.mts';
import { ARENA_BOARDS, fetchText, FIRSTS, keyOf, matchModels, readAa, RECORDS, SOURCE_IDS, SOURCES } from './sources.mts';
import type { Answer, Answers, ArenaBoard, Figure, First, Matched, OpenId, SourceId } from './sources.mts';

/** Fewer shared models than this fix no line and no cost scale. */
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
/** The sources with a vote in the overall score, and the tests that name a cost (Arena's dollars are the scale of the others). */
const RATING = SOURCE_IDS.filter((id) => SOURCES[id].skill);
const SKILLS = [...new Set(RATING.map((id) => SOURCES[id].skill))];
const COST_TESTS = ['arena', 'deepswe', 'swerebench'] as const;
/** The tests whose steps up in effort are compared: the ones that name a cost, and AA with its cost to run its index per task. */
const STEP_TESTS = [...COST_TESTS, 'aa'] as const;
/** AA states no bounds; its methodology puts the 95% bounds of its index under ±1 point (artificialanalysis.ai/methodology, 20.12.2026). */
const AA_HALF = 1;
const SOLVED_TESTS = ['swerebench', 'deepswe', 'llmbenchmark'] as const;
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
const ratedEffort = (model: Matched) => (['arena', 'swerebench', 'deepswe', 'aa'] as const).map((id) => best(model.figures[id]?.filter((figure) => figure.effort))?.effort).find(Boolean);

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
 * Every step up one test measured and its value (points per doubling of the cost) against the usual one there. With
 * `costOf` (AA: the table's cost per task at the same effort) a model whose figures do not all name their own cost takes
 * `costOf` for all of them: one cost basis per model, never AA's cost against Arena's dollars. Of an effort AA states twice
 * for one model (its variants "with fallback") the best counts, as for its scores (matchModels): never a step high → high.
 */
export function effortSteps(models: readonly Matched[], test: SourceId, slope: number, costOf?: (model: Matched, effort: Effort) => number | undefined): { usual?: number; steps: Step[]; report: string[] } {
  const report: string[] = [];
  const half = (figure: Figure) => (figure.low === undefined && figure.high === undefined && test === 'aa' ? AA_HALF : ((figure.high ?? figure.score) - (figure.low ?? figure.score)) / 2);
  const steps = models.flatMap((model): Step[] => {
    const stated = (model.figures[test] ?? []).filter((figure): figure is Figure & { effort: Effort } => figure.effort !== undefined);
    const once = [...new Set(stated.map((figure) => figure.effort))].map((effort) => best(stated.filter((figure) => figure.effort === effort)) as Figure & { effort: Effort });
    const own = !costOf || once.every((figure) => figure.cost !== undefined);
    const measured = once.flatMap((figure) => {
      const cost = own ? figure.cost : costOf(model, figure.effort);
      return cost ? [{ ...figure, cost }] : [];
    }).sort((a, b) => effortRank(a.effort) - effortRank(b.effort));
    return measured.slice(1).flatMap((up, index): Step[] => {
      const down = measured[index];
      const ratio = up.cost / down.cost;
      if (ratio < MIN_RATIO) {
        report.push(`${model.name} in ${SOURCES[test].name}: ${up.effort} costs ${ratio.toFixed(2)}× of ${down.effort} – no value per cost`);
        return [];
      }
      const points = slope * (up.score - down.score);
      const bound = slope * Math.hypot(half(up), half(down)); // the two are measured apart from each other
      const doublings = Math.log2(ratio);
      return [{ test, key: model.key, name: model.name, from: down.effort, to: up.effort, points, ratio, value: points / doublings, low: (points - bound) / doublings, high: (points + bound) / doublings, verdict: 'usual', flips: false }];
    });
  });
  if (steps.length < MIN_STEPS) return { steps, report: [...report, `${SOURCES[test].name}: only ${steps.length} effort steps with a cost on both sides, no effort notes from it`] };
  const usual = median(steps.map((step) => step.value));
  const verdict = (step: Step, middle: number) => (step.low > middle ? 'better' : step.high < middle ? 'worse' : 'usual');
  for (const step of steps) {
    step.verdict = verdict(step, usual);
    step.flips = steps.some((left) => verdict(step, median(steps.filter((other) => other !== left).map((other) => other.value))) !== step.verdict);
  }
  return { usual, steps, report };
}

const clear = (step: Step) => step.verdict !== 'usual' && !step.flips;
/** The steps that earn a note: clear of the usual one, also with any one step left out. */
export const notedSteps = (steps: readonly Step[]) => steps.filter(clear);

/**
 * A model's effort notes, one per step up that some test finds clearly better or worse value than usual. The other tests
 * that measured the same step are named with what they find, so two tests that disagree both show; a step only one test
 * measured says so. Steps in a row that one test alone measured, all with one verdict, read as one ("medium → max" for
 * medium → high → xhigh → max): a test with a figure per effort would otherwise fill the cell step by step.
 */
export function effortNotes(steps: readonly Step[], key: string): string[] {
  const own = steps.filter((step) => step.key === key);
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

/** Categories a board's text names before "…". */
const FIRSTS_NAMED = 3;
const categoryName = (category: string) => category.replace(/^industry_/, '').replaceAll('_', ' ');

/**
 * Where Arena ranks a model first of all models, board by board: "agent; agent capability (overall and all 3 categories);
 * text with style control: french". A board's own category "overall" counts as the board; the others are its categories.
 * `keyFor`: matchModels' key of a name, so "Hy4 (High)" meets the row "Tencent Hy4". Undefined where it leads none.
 */
export function firstsText(firsts: readonly First[], key: string, keyFor: (name: string) => string = keyOf): string | undefined {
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

/** How much dearer a test's tasks are than Arena's on the same models and efforts. `off`: the factor a hidden one is missed by. */
export interface CostScale { size: number; pairs: number; off?: number }

export function costScales(models: readonly Matched[]): Partial<Record<SourceId, CostScale>> {
  return Object.fromEntries(COST_TESTS.flatMap((test) => {
    const ratios = models.flatMap((model) => (model.figures[test] ?? []).flatMap((figure) => {
      const same = model.figures.arena?.find((other) => other.effort === figure.effort)?.cost;
      return figure.cost && same ? [Math.log(figure.cost / same)] : [];
    }));
    if (!ratios.length) return [];
    const middle = mean(ratios);
    const off = ratios.length > 1 ? Math.exp(mean(ratios.map((ratio) => Math.abs(ratio - middle) * ratios.length / (ratios.length - 1)))) : undefined;
    return [[test, { size: Math.exp(middle), pairs: ratios.length, off }]];
  }));
}

/** A model's cost per task at each effort in Arena's dollars: the mean of the logs of the tests that measured it there. */
function pricedOf(model: Matched, costs: Partial<Record<SourceId, CostScale>>): Row['costs'] {
  return [...EFFORT_ORDER, undefined].flatMap((at) => {
    const from = COST_TESTS.filter((test) => (test === 'arena' || (costs[test]?.pairs ?? 0) >= MIN_PAIRS) && model.figures[test]?.some((figure) => figure.effort === at && figure.cost));
    const logs = from.map((test) => Math.log(model.figures[test]!.find((figure) => figure.effort === at && figure.cost)!.cost! / (test === 'arena' ? 1 : costs[test]!.size)));
    return from.length ? [{ ...(at ? { effort: at } : {}), dollars: Math.exp(mean(logs)), from }] : [];
  });
}

/** A source's figure measured at exactly this effort. */
const exactly = (model: Matched, id: SourceId, effort: Effort) => best(model.figures[id]?.filter((figure) => figure.effort === effort));

/** A model's scores at its other efforts, highest effort first; intelligence where a general test measured both efforts. */
export type EffortScores = Array<{ effort: Effort; overall: number; intelligence?: number }>;

/** One model of the table: scores up to 100 on AA's scale, costs in US dollars. */
export interface Row {
  key: string;
  name: string;
  /** Above 0: a model at or below 0 is left out. */
  overall: number;
  /** AA and Epoch alone: broad tests with exact answers. Below 0 where the line runs below the end of AA's scale. */
  intelligence?: number;
  /** Both without AA's own figure; none when AA is the only source, or when the overall without AA is at or below 0. */
  open?: { overall: number; intelligence?: number; efforts?: EffortScores; note?: string };
  /** The newest release day a source names for it. */
  released?: string;
  /** The sources in the overall score. */
  sources: SourceId[];
  /** The effort the scores belong to, where a source states it. */
  effort?: Effort;
  /** The scores at the model's other efforts: its own, moved by what the sources that measured both efforts found. */
  efforts?: EffortScores;
  /** Per task, solved or not, in Arena's dollars; `from`: the tests behind it; no effort where the test states none. */
  costs: Array<{ effort?: Effort; dollars: number; from: SourceId[] }>;
  /** Per solved task, in each test's own dollars: compare only inside one test. */
  solved: Array<{ test: SourceId; effort?: Effort; dollars: number }>;
  votes?: { rating: number; effort?: Effort };
  note?: string;
  /** Where Arena ranks it first of all models (firstsText): "agent; text with style control: french". */
  firsts?: string;
  /** Sources whose score lies outside the models they were compared on: their line is drawn on. */
  extended?: SourceId[];
  /** Each open source's score of the model on AA's scale (AA's own figure is not repeated: its free access allows no redistribution). */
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
    worst: [...seen].sort((a, b) => Math.abs(b.by) - Math.abs(a.by)).slice(0, 8).map((entry) => `${entry.name} in ${SOURCES[entry.id].name} ${signed(-entry.by)}`),
  };
}

export interface Table {
  rows: Row[];
  lines: Lines;
  misses: Misses;
  costs: Partial<Record<SourceId, CostScale>>;
  usual: Partial<Record<SourceId, number>>;
  steps: Step[];
  report: string[];
}

/** Not cut at 0: a value below the end of AA's scale stays below 0, so the table can say so. */
const round = (value: number) => Math.round(Math.min(100, value) * 10) / 10;
const signed = (value: number) => `${value < 0 ? '−' : '+'}${Math.abs(value).toFixed(1)}`;

/** The table from the answers at hand; throws when a source cannot be put on the scale. */
export function buildTable(answers: Answers, arenaFirsts: readonly First[] = []): Table {
  if (!answers.aa) throw new Error('no figures of Artificial Analysis: there is no scale to put the others on');
  const { models, report, keyFor } = matchModels(answers);
  const samples = samplesOf(models);
  const lines = fitSources(samples);
  for (const id of RATING) {
    const why = answers[id] && misfit(lines, id);
    if (why) throw new Error(why);
  }
  const costs = costScales(models);
  const usual: Table['usual'] = {};
  const steps: Step[] = [];
  const priced = new Map(models.map((model) => [model, pricedOf(model, costs)]));
  const pricedAt = (model: Matched, effort: Effort) => priced.get(model)?.find((cost) => cost.effort === effort)?.dollars;
  for (const test of STEP_TESTS) {
    const line = lines[test];
    if (!line) continue;
    const measured = effortSteps(models, test, line.slope, test === 'aa' ? pricedAt : undefined);
    usual[test] = measured.usual;
    steps.push(...measured.steps);
    report.push(...measured.report);
  }
  const openSteps = steps.filter((step) => step.test !== 'aa');
  const newest = Date.parse(answers.epoch?.date ?? '');
  const recent = (model: Matched) => model.figures.epoch?.some((figure) => figure.released && newest - Date.parse(figure.released) <= RECENT_DAYS * 86_400_000);
  const left = { older: [] as string[], low: [] as string[], lowOpen: [] as string[], unrated: [] as Matched[] };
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
    const general = values.filter(([id]) => SOURCES[id].skill === 'general');
    const open = ([id]: readonly [SourceId, number]) => id !== 'aa';
    const [overall, intelligence, openOverall, openIntelligence] = [values, general, values.filter(open), general.filter(open)].map((part) => scoreOf(part, lines));
    if (overall === undefined || !(overall > 0)) {
      left.low.push(model.name);
      return [];
    }
    // At another effort: the scores moved by what the sources that measured exactly both efforts found there.
    const atOthers = (keep: (id: SourceId) => boolean, base: number, baseIntelligence: number | undefined): EffortScores => (!effort ? [] : EFFORT_ORDER.filter((at) => at !== effort).flatMap((at) => {
      const shifts = known.filter(keep).flatMap((id) => {
        const [here, there] = [exactly(model, id, effort), exactly(model, id, at)];
        return here && there ? [[id, lines[id]!.slope * (there.score - here.score)] as const] : [];
      });
      const [move, moveGeneral] = [shifts, shifts.filter(([id]) => SOURCES[id].skill === 'general')].map((part) => scoreOf(part, lines));
      return move === undefined ? [] : [{ effort: at, overall: round(base + move), ...(baseIntelligence !== undefined && moveGeneral !== undefined ? { intelligence: round(baseIntelligence + moveGeneral) } : {}) }];
    }).sort((a, b) => effortRank(b.effort) - effortRank(a.effort)));
    const efforts = atOthers(() => true, overall, intelligence);
    const openEfforts = openOverall !== undefined ? atOthers((id) => id !== 'aa', openOverall, openIntelligence) : [];
    const nearest = (id: SourceId) => figureAt(model, id, effort) ?? best(model.figures[id]); // another effort is named beside its figure
    const solved = SOLVED_TESTS.flatMap((test) => {
      const figure = nearest(test);
      return figure?.solved ? [{ test, ...(figure.effort ? { effort: figure.effort } : {}), dollars: figure.solved }] : [];
    });
    const votes = nearest('votes');
    const [notes, openNotes] = [steps, openSteps].map((part) => effortNotes(part, model.key));
    if (openOverall !== undefined && !(openOverall > 0)) left.lowOpen.push(model.name);
    const released = Object.values(model.figures).flatMap((figures) => (figures ?? []).flatMap((figure) => figure.released ?? [])).sort().at(-1);
    const firsts = firstsText(arenaFirsts, model.key, keyFor);
    return [{
      key: model.key,
      name: model.name,
      overall: round(overall),
      ...(intelligence !== undefined ? { intelligence: round(intelligence) } : {}),
      ...(openOverall !== undefined && openOverall > 0 ? { open: {
        overall: round(openOverall),
        ...(openIntelligence !== undefined ? { intelligence: round(openIntelligence) } : {}),
        ...(openEfforts.length ? { efforts: openEfforts } : {}),
        ...(openNotes.length ? { note: openNotes.join(' · ') } : {}),
      } } : {}),
      ...(released ? { released } : {}),
      sources: values.map(([id]) => id),
      ...(effort ? { effort } : {}),
      ...(efforts.length ? { efforts } : {}),
      costs: priced.get(model)!,
      solved,
      ...(votes ? { votes: { rating: Math.round(votes.score), ...(votes.effort ? { effort: votes.effort } : {}) } } : {}),
      ...(notes.length ? { note: notes.join(' · ') } : {}),
      ...(firsts ? { firsts } : {}),
      ...(extended.length ? { extended } : {}),
      ...(values.some(open) ? { scaled: Object.fromEntries(values.filter(open).map(([id, value]) => [id, round(value)])) } : {}),
    }];
  }).sort(byOverall);
  if (left.low.length) report.push(`at or below 0 on AA's scale, left out: ${left.low.join(', ')}`);
  if (left.lowOpen.length) report.push(`without AA at or below 0 on AA's scale, left out of the table without AA: ${left.lowOpen.join(', ')}`);
  if (left.older.length) report.push(`only in Epoch and older than ${RECENT_DAYS} days before its newest model, left out: ${left.older.length} models`);
  for (const id of SOURCE_IDS.filter((source) => !SOURCES[source].skill)) {
    const names = left.unrated.filter((model) => model.figures[id]).map((model) => model.name);
    if (names.length) report.push(`${SOURCES[id].name}: ${names.length} models no test of the overall score knows, left out: ${names.join(', ')}`);
  }
  return { rows, lines, misses: missesOf(samples), costs, usual, steps, report };
}

const byOverall = (a: Row, b: Row) => b.overall - a.overall || a.name.localeCompare(b.name);

/** The same rows without AA's own figures; the lines of the others still come from its scale. */
export function rowsWithoutAa(rows: readonly Row[]): Row[] {
  return rows.flatMap((row): Row[] => {
    if (!row.open) return [];
    const { intelligence: _, efforts: _efforts, note: _note, open, extended, ...rest } = row;
    const others = extended?.filter((id) => id !== 'aa') ?? [];
    return [{ ...rest, ...open, sources: row.sources.filter((id) => id !== 'aa'), ...(others.length ? { extended: others } : {}) }];
  }).sort(byOverall);
}

/** What table-open.json holds: the table without AA's own figures, committed as model-table.json (AA's free access allows no redistribution). */
export function openTable(table: Pick<Table, 'rows' | 'usual'>): { usualStep: Table['usual']; rows: Row[] } {
  const { aa: _, ...usualStep } = table.usual;
  return { usualStep, rows: rowsWithoutAa(table.rows) };
}

const NUMBER = /\d+/g;
/** "GPT-6.3 Astra" and "GPT-6 Astra" are two versions of one line; the date of a snapshot is no version. */
function lineOf(name: string): { line: string; version: number[] } {
  const plain = name.toLowerCase().replace(/[- ](?:20\d{6}|\d{4})$/, '');
  return { line: plain.replace(NUMBER, ' ').split(/[^a-z]+/).filter((word) => word && word !== 'v').sort().join(' '), version: (plain.match(NUMBER) ?? []).map(Number) };
}
function newer(a: readonly number[], b: readonly number[]): boolean {
  const at = a.findIndex((part, index) => part !== b[index]);
  return at >= 0 && a[at] > (b[at] ?? -1);
}

/** Of two versions of one line, the later release day decides where both have one ("Grok 4.7" after "Grok 4.20"), else the numbers. */
function later(a: { version: number[]; row: Row }, b: { version: number[]; row: Row }): boolean {
  if (!newer(a.version, b.version) && !newer(b.version, a.version)) return false;
  return a.row.released && b.row.released && a.row.released !== b.row.released ? a.row.released > b.row.released : newer(a.version, b.version);
}

/** The rows to choose from today: two tests or more, a cost measured in Arena, and no newer version of the same line among them. */
export function currentRows(rows: readonly Row[]): Row[] {
  const measured = rows.filter((row) => row.sources.length > 1 && row.costs.some((cost) => cost.from.includes('arena'))).map((row) => ({ row, ...lineOf(row.name) }));
  return measured.filter((own) => !measured.some((other) => other.line === own.line && later(other, own))).map(({ row }) => row);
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
      : before && id !== 'aa' && fresh.answer.date < before.date ? `${SOURCES[id].name}: of ${fresh.answer.date}, older than the last good one of ${before.date}`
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
const costText = (row: Row) => row.costs.map((cost) => `${cost.effort ?? 'effort not stated'} ${cost.from.includes('arena') ? '' : '~'}${dollars(cost.dollars)}`).join(' · ') || '–';
const solvedText = (row: Row) => row.solved.map((entry) => `${short(entry.test)}${entry.effort ? ` ${entry.effort}` : ''} ${dollars(entry.dollars)}`).join(' · ') || '–';
const sourcesText = (row: Row) => `${row.sources.length} (${row.sources.map(short).join(', ')}${row.sources.length === 1 ? ' only' : ''})`;
const votesText = ({ votes }: Row) => (votes ? `${votes.rating}${votes.effort ? ` (${votes.effort})` : ''}` : '–');
const listed = (used: Record<SourceId, Used>) => SOURCE_IDS.filter((id) => used[id].answer);
const dated = (id: SourceId, used: Record<SourceId, Used>) => `${used[id].answer?.date}${used[id].lastGood ? ' (last good answer)' : ''}`;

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
const INTELLIGENCE = 'Intelligence: the general tests with exact answers alone (Artificial Analysis, Epoch)';
const ARENA_VOTES = "Arena (people's votes): people vote blind for the better of two real answers, thousands of votes per model – the best signal for how an answer feels in practice; arena.ai's default text board with style control, so style and length sway it less; 100 points apart, the higher one wins about 64 of 100 votes.";
const ARENA_FIRSTS = 'Arena rank 1 on: the Arena boards (agent sessions, text, webdev, vision) and their categories where Arena ranks the model first of all models (its field rank, so models it cannot tell apart can share the place), at any effort Arena lists it at; a board released over a week before the newest one is left out; "none": first on none.';
/** The credit of Arena's first places: the boards they come from (a stale board was left out, so it is not named) and their releases. */
export const firstsCredit = (date: string, firsts: readonly First[]) => {
  const boards = (Object.keys(ARENA_BOARDS) as ArenaBoard[]).filter((board) => firsts.some((first) => first.board === board));
  return `Arena (lmarena-ai), first places (field rank) on its boards ${boards.map((board) => ARENA_BOARDS[board]).join(', ')} (https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset), ${date}, licence: CC BY 4.0`;
};
/** The release of Arena's first places, "oldest to newest" where its boards differ; undefined without them. */
function firstsDate(firsts: readonly First[]): string | undefined {
  const dates = firsts.map((first) => first.date).sort();
  return dates.length ? (dates[0] === dates.at(-1) ? dates[0] : `${dates[0]} to ${dates.at(-1)}`) : undefined;
}

/** The table as Markdown; `rows` are the table's, the ones without AA, or the short table's (`chosen`: how many it chose from, of how many). */
export function tableText(rows: readonly Row[], used: Record<SourceId, Used>, chosen?: { current: number; all: number }, firsts: readonly First[] = []): string {
  const lines = rows.map((row) => `| ${[
    cell(row.name),
    `${row.extended?.some((id) => row.sources.includes(id)) ? '~' : ''}${byEffort(row, row.overall, (entry) => entry.overall, true)}`,
    byEffort(row, row.intelligence, (entry) => entry.intelligence, false), sourcesText(row), costText(row), solvedText(row), votesText(row), cell(row.firsts ?? (firsts.length ? 'none' : '–')), cell(row.note ?? ''),
  ].join(' | ')} |`);
  const day = firstsDate(firsts);
  const derived = SOURCE_IDS.filter((id) => rows.some((row) => row.costs.some((cost) => !cost.from.includes('arena') && cost.from.includes(id))));
  return [
    '# Model table', '',
    ...(chosen === undefined ? [] : [`The ${rows.length} best of the ${chosen.current} models that have two tests or more and a measured cost, each in its newest version; ${chosen.all} in all: table-all.md.`, '']),
    `${OVERALL}, at the effort in brackets, the model's other efforts after it; ${CODING}. ${INTELLIGENCE}; <0: below the end of the scale. ~ beside a score: outside the models its source was compared on. Cost per task in Arena's dollars, solved or not${derived.length ? `; ~ there: worked out from ${derived.map(short).join(' and ')} alone` : ''}. Cost per solved task: compare only inside one test. ${ARENA_VOTES} ${ARENA_FIRSTS} –: not measured.`, '',
    "| Model | Overall | Intelligence | Tests | Cost per task by effort | Cost per solved task | Arena (people's votes) | Arena rank 1 on | Effort note |", '|---|---|---|---|---|---|---|---|---|', ...lines, '',
    'Sources (credited as their licences ask), rescaled and averaged:', '', ...listed(used).map((id) => `- ${short(id)}: ${SOURCES[id].credit}, ${dated(id, used)} – licence: ${SOURCES[id].licence}`),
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
  const usual = STEP_TESTS.flatMap((test) => (table.usual[test] !== undefined ? [`${table.usual[test].toFixed(0)} points in ${short(test)}`] : []));
  const day = firstsDate(firsts);
  return [
    `Model table from ${listed(used).map((id) => `${SOURCES[id].name} ${dated(id, used)}`).join(', ')}.`,
    `${OVERALL}, at the effort in brackets, the model's other efforts after it; ${CODING}.${table.misses.all ? ` Off by about ${table.misses.all.toFixed(0)} points, so a smaller gap is no difference;` : ''} with a single test it is less sure. ${INTELLIGENCE}; <0: below the end of the scale.`,
    ARENA_VOTES,
    ...(day ? [ARENA_FIRSTS] : []),
    'Good for what: Arena measures real agent sessions and their price, so it says most about agent work; Artificial Analysis and Epoch about exact answers, SWE-rebench and DeepSWE about coding.',
    'For easy jobs look at the cost per task (solved or not), for hard ones at the cost per solved task, and compare that only inside the same test. Both are comparison figures, not a forecast for your job.',
    `An effort note stands only where one step up is clearly better or worse value than usual${usual.length ? ` (usual for twice the cost: ${usual.join(', ')})` : ''}; the other tests that measured the same step stand beside it with what they found, "(one test)" where none did. No note: nothing unusual measured, or nothing measured.`,
    'These are tests of demanding work. On simple jobs the models lie closer together than here, so a cheaper one often does as well.',
    'Where your own experience with a model disagrees with the table, your experience counts.',
    `Sources: ${[...listed(used).map((id) => `${SOURCES[id].credit}, licence: ${SOURCES[id].licence}`), ...(day ? [firstsCredit(day, firsts)] : [])].join('; ')}.`, '',
  ].join('\n');
}

const points = (value: number | undefined) => (value === undefined ? '–' : value.toFixed(1));

export function reportText(table: Table, used: Record<SourceId, Used>): string {
  const { misses, lines, costs } = table;
  const total = Object.values(lines).reduce((sum, line) => sum + line.weight, 0);
  const moved = table.rows.flatMap((row) => (row.open && row.sources.includes('aa') ? [{ row, by: row.open.overall - row.overall }] : [])).sort((a, b) => Math.abs(b.by) - Math.abs(a.by));
  const alone = (id: SourceId) => table.rows.filter((row) => row.sources.length === 1 && row.sources[0] === id).map((row) => row.name);
  return [
    '# Report', '', '## Sources', '',
    ...SOURCE_IDS.map((id) => {
      const { answer, lastGood, why } = used[id];
      return `- ${SOURCES[id].credit}; licence: ${SOURCES[id].licence}. ${answer ? `${answer.figures.length} rows of ${answer.date}${lastGood ? ', the LAST GOOD answer' : ''}${answer.basesOnly ? ', base names only (best variant, version and effort not stated)' : ''}${answer.skipped ? `, ${answer.skipped} rows without a usable name or score` : ''}` : 'LEFT OUT'}${why ? ` – ${why}` : ''}`;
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
    '', `Leaving AA's figures out moves the overall score of ${moved.length} models by ${points(miss(moved.map((entry) => entry.by)))} points on average; most: ${moved.slice(0, 8).map(({ row, by }) => `${row.name} ${row.overall.toFixed(0)} → ${row.open!.overall.toFixed(0)} (${signed(by)})`).join(', ') || '–'}. Models that would then have no score: ${alone('aa').length}; no intelligence: ${table.rows.filter((row) => row.intelligence !== undefined && row.open?.intelligence === undefined).length}. The lines still come from AA: without it there is no scale.`,
    '', '## Cost per task', '', "How much dearer a test's tasks are than Arena's, on the same models and efforts. Fewer than " + `${MIN_PAIRS} shared: not used.`, '',
    ...COST_TESTS.filter((test) => test !== 'arena').map((test) => `- ${SOURCES[test].name}: ${costs[test] ? `${costs[test].size.toFixed(2)}× on ${costs[test].pairs} shared, a hidden one off by ${costs[test].off?.toFixed(2) ?? '–'}×${costs[test].pairs < MIN_PAIRS ? ' – not used' : ''}` : 'nothing shared – not used'}`),
    '', '## Effort steps', '', `Usual points per doubling of the cost (median): ${STEP_TESTS.map((test) => `${SOURCES[test].name} ${points(table.usual[test])}`).join(', ')}. AA's steps take AA's own cost to run its index per task (the table's cost per task where AA names none), and ±${AA_HALF} point as the bounds of each of its figures. A note needs the bounds clear of the median, with any one step left out too; the other tests that measured the same step stand beside it with what they found.`, '',
    '| Test | Step | points | cost | points per doubling (95% bounds) | verdict |', '|---|---|---|---|---|---|',
    ...table.steps.map((step) => `| ${SOURCES[step.test].name} | ${cell(step.name)} ${step.from} → ${step.to} | ${step.points.toFixed(1)} | ${step.ratio.toFixed(2)}× | ${step.value.toFixed(1)} (${step.low.toFixed(1)} to ${step.high.toFixed(1)}) | ${step.verdict}${step.flips ? ', flips when one step is left out: no note' : ''} |`),
    '', '## Names', '', ...RATING.map((id) => `- Only in ${SOURCES[id].name}: ${alone(id).join(', ') || 'none'}`), ...table.report.map((line) => `- ${line}`), '',
  ].join('\n');
}

/** The answers without AA's own figures: the next run's last good answers, and table-open.json is committed as scripts/model-priors/model-table.json. */
const withoutAa = ({ aa: _, ...open }: Answers): Answers => open;

/** The answers the table of an earlier run was built from. */
export function readLast(file: string): Answers {
  const { sources = {} } = JSON.parse(readFileSync(file, 'utf8')) as { sources?: Answers };
  for (const answer of Object.values(sources)) {
    if (typeof answer?.date !== 'string' || !Array.isArray(answer.figures) || !answer.figures.every((figure) => typeof figure?.name === 'string' && Number.isFinite(figure.score))) throw new Error(`${file} is no model table`);
  }
  return sources;
}

/** Arena's first places an earlier run kept; none where the file holds none or holds them in another shape. */
export function lastFirsts(file: string): First[] {
  let firsts: unknown;
  try {
    ({ firsts } = JSON.parse(readFileSync(file, 'utf8')) as { firsts?: unknown });
  } catch {
    return [];
  }
  const sound = (first: Partial<First> | null) => typeof first?.board === 'string' && Object.hasOwn(ARENA_BOARDS, first.board) && typeof first.category === 'string' && typeof first.name === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(String(first.date));
  return Array.isArray(firsts) && firsts.every(sound) ? (firsts as First[]) : [];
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

/** A recorded AA answer: pages as of today, a feed as of the day its `$source` names. */
function aaFile(file: string, today: string): Answer {
  const json = JSON.parse(readFileSync(file, 'utf8')) as { $source?: unknown };
  return readAa(json, /fetched (\d{4}-\d{2}-\d{2})/.exec(String(json.$source))?.[1] ?? today);
}

/** The command; returns the exit code. */
export async function main(args: readonly string[], env: Record<string, string | undefined>, print: (line: string) => void = console.log): Promise<number> {
  const { values } = parseArgs({ args: [...args], options: { out: { type: 'string' }, recorded: { type: 'string' }, aa: { type: 'string' }, last: { type: 'string' }, save: { type: 'string' } } });
  if (!values.out) throw new Error('--out is required');
  if (values.save && values.recorded) throw new Error('--save keeps live answers: not with --recorded');
  const out = path.resolve(values.out);
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  const { recorded } = values;
  const aa = values.aa ?? (recorded && path.join(recorded, 'aa.json'));
  const key = env[KEY_ENV]?.trim();
  const fresh = {
    aa: await got(async () => {
      if (aa) return aaFile(aa, today);
      if (!key) throw new Error(`${KEY_ENV} is not set`);
      return readAa(await fetchAa(key), today);
    }),
  } as Record<SourceId, Got>;
  const save = values.save && path.resolve(values.save);
  if (save) mkdirSync(save, { recursive: true });
  for (const id of Object.keys(RECORDS) as OpenId[]) {
    const { file, read } = RECORDS[id];
    fresh[id] = await got(async () => {
      if (recorded) return read(readFileSync(path.join(recorded, file), 'utf8'));
      const text = await fetchText(id);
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
  const used = chooseAnswers(fresh, last);
  for (const id of SOURCE_IDS) if (used[id].why) print(`${SOURCES[id].name} left out of this run (${used[id].why})${used[id].lastGood ? `: the last good answer of ${used[id].answer?.date} stays` : ''}`);
  const answers = answersOf(used);
  if (!RATING.some((id) => id !== 'aa' && answers[id])) throw new Error('no open source has a usable answer: no table');
  const table = buildTable(answers, firsts);
  const day = firstsDate(firsts);
  const credits = [...listed(used).map((id) => `${SOURCES[id].credit}, ${dated(id, used)}, licence: ${SOURCES[id].licence}`), ...(day ? [firstsCredit(day, firsts)] : [])];
  // beside the answers: Arena's first places for the next run, and of AA's figures only their digest (check.mts --aa)
  const kept = { ...(firsts.length ? { firsts } : {}), ...(answers.aa ? { aaDigest: aaDigest(answers.aa) } : {}) };
  const files = {
    'table.json': `${JSON.stringify({ $source: `${credits.join('; ')}. Rescaled and averaged.`, built: now, usualStep: table.usual, rows: table.rows, sources: withoutAa(answers), ...kept })}\n`,
    'table-open.json': `${JSON.stringify({ $source: `${credits.filter((credit) => !credit.startsWith(SOURCES.aa.credit)).join('; ')}. Rescaled onto the scale of ${SOURCES.aa.credit} and averaged, without its own figures.`, built: now, ...openTable(table), sources: withoutAa(answers), ...kept })}\n`,
    'table.md': shortText(table.rows, used, firsts),
    'table-all.md': tableText(table.rows, used, undefined, firsts),
    'table-without-aa.md': tableText(rowsWithoutAa(table.rows), { ...used, aa: { lastGood: false } }, undefined, firsts),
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
