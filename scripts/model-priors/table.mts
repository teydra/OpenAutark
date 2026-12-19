// Builds the model table an AI picks models by: intelligence on Artificial Analysis' scale and cost per task as two
// separate figures, from the open sources in sources.mts. Not in the app or in a workflow yet (19.12.2026).
//   node scripts/model-priors/table.mts --out <dir>                  live: Arena and Epoch need no account; AA with
//                                                                    ARTIFICIAL_ANALYSIS_API_KEY, or --aa <recorded file>
//   node scripts/model-priors/table.mts --recorded <dir> --out <dir> no network: arena.json, epoch.csv and aa.json in <dir>
//   --last <table.json>  the table of the run before (default: the one in --out)
// It writes table.json (figures, and each source's answer for the next run), table.md, lines.md (what the AI reads beside
// the table) and report.md (fits, misses, names without a match).
//
// Intelligence: each source is put on AA's scale by the straight line that gives the models it shares with AA the same
// mean and the same spread, fitted anew every run from one release of each source; a model's figure is the plain mean of
// its sources. Compared on 19.12.2026 by leaving each model out in turn (24 models in all three, mean miss in points): this
// line 2.9, least squares 2.9 (but it pulls the extremes to the middle), median slope 2.8, a curve 2.5 (within chance, and
// it turns downwards outside the compared range); weighting the sources changed nothing.
// Which effort: Arena's best-scoring effort of the model; AA's row of that same effort, or its best row where no effort is
// stated; Epoch states none.
// Effort note: points per doubling of the cost between two measured efforts of one model, against the median of all such
// steps. A note needs the 95% bounds of the step clear of that median, also with any one step left out.
// A source that fails, shrinks to half or no longer follows AA is left out of the run and its last good answer used.
// Owns: the scale, the averages, the effort notes, the choice between a fresh and the last good answer, the written files.
// Never: folds cost and intelligence into one number, guesses a match, or writes anything when no table can be built.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import type { Effort } from '../../apps/desktop/src/shared/model/providers.ts';
import { EFFORT_ORDER, effortRank } from '../../apps/desktop/src/runtime/models/efforts.ts';
import { fetchAa, KEY_ENV } from './generate.mts';
import { CREDITS, fetchArena, fetchEpoch, matchModels, readAa, readArena, readEpoch } from './sources.mts';
import type { Answer, Figure, Matched, SourceId } from './sources.mts';

/** Fewer shared models than this fix no line; a source that follows AA less closely measures something else (Arena's text board: 0.55). */
export const MIN_PAIRS = 10;
export const MIN_R = 0.8;
/** Fewer effort steps than this have no "usual". */
export const MIN_STEPS = 5;
/** A step that costs hardly more has no value per doubling. */
const MIN_RATIO = 1.1;
/** A model only Epoch knows stands in the table when it came out this many days before Epoch's newest one, or later. */
const RECENT_DAYS = 365;
const NAMES: Record<SourceId, string> = { arena: 'Arena', epoch: 'Epoch', aa: 'Artificial Analysis' };
const OPEN = ['arena', 'epoch'] as const;
type OpenId = typeof OPEN[number];
type Pair = readonly [x: number, aa: number];

const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const miss = (values: readonly number[]) => (values.length ? mean(values.map(Math.abs)) : undefined);
function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2;
}

/** A source's scores on AA's scale: aa = offset + slope × score; from/to: the scores it was compared on. */
export interface Line { slope: number; offset: number; r: number; pairs: number; from: number; to: number }

/** The straight line with AA's mean and spread over the shared models. */
export function fitLine(pairs: readonly Pair[]): Line {
  const xs = pairs.map(([x]) => x);
  const ys = pairs.map(([, y]) => y);
  const [mx, my] = [mean(xs), mean(ys)];
  const spread = (values: number[], middle: number) => Math.sqrt(mean(values.map((value) => (value - middle) ** 2)));
  const [sx, sy] = [spread(xs, mx), spread(ys, my)];
  const slope = sy / sx;
  return { slope, offset: my - slope * mx, r: mean(pairs.map(([x, y]) => (x - mx) * (y - my))) / (sx * sy), pairs: pairs.length, from: Math.min(...xs), to: Math.max(...xs) };
}

const onAa = (line: Line, score: number) => line.offset + line.slope * score;

/** The one figure per source a model is rated by. */
interface Rated { model: Matched; effort?: Effort; aa?: number; arena?: number; epoch?: number }

function rateModel(model: Matched, report: string[]): Rated {
  const best = (figures: readonly Figure[]) => figures.reduce<Figure | undefined>((top, figure) => (top && top.score >= figure.score ? top : figure), undefined);
  const arena = best(model.arena);
  const aa = best(model.aa.filter((figure) => !figure.effort || !arena?.effort || figure.effort === arena.effort));
  if (model.aa.length && !aa) report.push(`aa: ${model.name} is rated at ${model.aa.map((figure) => figure.effort).join(', ')}, Arena's best is ${arena?.effort} – AA's figure left out`);
  return { model, effort: arena?.effort ?? aa?.effort, aa: aa?.score, arena: arena?.score, epoch: model.epoch?.score };
}

const pairsOf = (rated: readonly Rated[], id: OpenId) => rated.flatMap((row): Pair[] => (row[id] !== undefined && row.aa !== undefined ? [[row[id], row.aa]] : []));

function lineOf(rated: readonly Rated[], id: OpenId): Line {
  const pairs = pairsOf(rated, id);
  if (pairs.length < MIN_PAIRS) throw new Error(`${NAMES[id]}: only ${pairs.length} models shared with AA`);
  const line = fitLine(pairs);
  if (!(line.r >= MIN_R)) throw new Error(`${NAMES[id]}: does not follow AA (r ${line.r.toFixed(2)} on ${line.pairs} models)`);
  return line;
}

/** One step up in effort of one model, in points on AA's scale. */
export interface Step { key: string; name: string; from: Effort; to: Effort; points: number; ratio: number; value: number; low: number; high: number; verdict: 'better' | 'worse' | 'usual'; flips: boolean }

/** Every measured step up and its value (points per doubling of the cost) against the usual one. */
export function effortSteps(models: readonly Matched[], slope: number): { usual?: number; steps: Step[]; report: string[] } {
  const report: string[] = [];
  const steps = models.flatMap((model): Step[] => {
    const measured = model.arena.filter((figure) => figure.effort && figure.cost).sort((a, b) => effortRank(a.effort!) - effortRank(b.effort!));
    return measured.slice(1).flatMap((up, index): Step[] => {
      const down = measured[index];
      const ratio = up.cost! / down.cost!;
      if (ratio < MIN_RATIO) {
        report.push(`${model.name}: ${up.effort} costs ${ratio.toFixed(2)}× of ${down.effort} – no value per cost`);
        return [];
      }
      const half = (figure: Figure) => ((figure.high ?? figure.score) - (figure.low ?? figure.score)) / 2;
      const points = slope * (up.score - down.score);
      const bound = slope * Math.hypot(half(up), half(down)); // the two are measured apart from each other
      const doublings = Math.log2(ratio);
      return [{ key: model.key, name: model.name, from: down.effort!, to: up.effort!, points, ratio, value: points / doublings, low: (points - bound) / doublings, high: (points + bound) / doublings, verdict: 'usual', flips: false }];
    });
  });
  if (steps.length < MIN_STEPS) return { steps, report: [...report, `only ${steps.length} effort steps with a cost on both sides: no effort notes`] };
  const usual = median(steps.map((step) => step.value));
  const verdict = (step: Step, middle: number) => (step.low > middle ? 'better' : step.high < middle ? 'worse' : 'usual');
  for (const step of steps) {
    step.verdict = verdict(step, usual);
    step.flips = steps.some((left) => verdict(step, median(steps.filter((other) => other !== left).map((other) => other.value))) !== step.verdict);
  }
  return { usual, steps, report };
}

const effortNote = (step: Step) => `${step.from} → ${step.to}: ${step.points < 0 ? '−' : '+'}${Math.abs(step.points).toFixed(0)} points for ${step.ratio.toFixed(1)}× the cost, ${step.verdict} value than usual`;

/** One model of the table. Intelligence 0..100 on AA's scale; costs in US dollars per task. */
export interface Row {
  key: string;
  name: string;
  intelligence: number;
  /** The same mean without AA's own figure; none when AA is the only source. */
  withoutAa?: number;
  sources: SourceId[];
  /** The effort the intelligence belongs to, where a source states it. */
  effort?: Effort;
  costByEffort?: Partial<Record<Effort, number>>;
  /** The cost where the source states no effort. */
  cost?: number;
  note?: string;
  /** A score lies outside the models its source shares with AA: the line is drawn on. */
  extended?: true;
}

/** How far the figures miss a source that was left out (mean, points); undefined without models to compare. */
export interface Misses { arena?: number; epoch?: number; both?: number; models: number; epochFromArena?: number; epochFromArenaAndAa?: number; arenaFromEpoch?: number; arenaFromEpochAndAa?: number; worst: string[] }

function missesOf(rated: readonly Rated[]): Misses {
  const left = (row: Rated, id: OpenId) => (row[id] === undefined ? undefined : onAa(fitLine(pairsOf(rated.filter((other) => other !== row), id)), row[id]));
  const known = rated.filter((row) => row.aa !== undefined);
  const rows = known.map((row) => ({ name: row.model.name, aa: row.aa!, arena: left(row, 'arena'), epoch: left(row, 'epoch') }));
  const all = rows.flatMap(({ name, aa, arena, epoch }) => (arena !== undefined && epoch !== undefined ? [{ name, aa, arena, epoch }] : []));
  const both = all.map((row) => ({ name: row.name, by: (row.arena + row.epoch) / 2 - row.aa }));
  return {
    arena: miss(rows.flatMap((row) => (row.arena === undefined ? [] : [row.arena - row.aa]))),
    epoch: miss(rows.flatMap((row) => (row.epoch === undefined ? [] : [row.epoch - row.aa]))),
    both: miss(both.map((row) => row.by)),
    models: all.length,
    epochFromArena: miss(all.map((row) => row.arena - row.epoch)),
    epochFromArenaAndAa: miss(all.map((row) => (row.arena + row.aa) / 2 - row.epoch)),
    arenaFromEpoch: miss(all.map((row) => row.epoch - row.arena)),
    arenaFromEpochAndAa: miss(all.map((row) => (row.epoch + row.aa) / 2 - row.arena)),
    worst: both.sort((a, b) => Math.abs(b.by) - Math.abs(a.by)).slice(0, 5).map((row) => `${row.name} ${row.by > 0 ? '+' : ''}${row.by.toFixed(1)}`),
  };
}

export interface Table {
  rows: Row[];
  lines: Partial<Record<OpenId, Line>>;
  misses: Misses;
  usual?: number;
  steps: Step[];
  report: string[];
}

/** The table from the answers at hand; throws when a source cannot be put on AA's scale. */
export function buildTable(answers: Partial<Record<SourceId, Answer>>): Table {
  if (!answers.aa) throw new Error('no figures of Artificial Analysis: there is no scale to put the others on');
  const { models, report } = matchModels(answers);
  const rated = models.map((model) => rateModel(model, report));
  const lines: Table['lines'] = {};
  for (const id of OPEN) if (answers[id]) lines[id] = lineOf(rated, id);
  const { usual, steps, report: stepReport } = lines.arena ? effortSteps(models, lines.arena.slope) : { usual: undefined, steps: [], report: [] };
  const newest = Date.parse(answers.epoch?.date ?? '');
  const recent = (figure: Figure | undefined) => figure?.released !== undefined && newest - Date.parse(figure.released) <= RECENT_DAYS * 86_400_000;
  const older: string[] = [];
  const low: string[] = [];
  const rows = rated.flatMap((row): Row[] => {
    const { model } = row;
    if (row.aa === undefined && row.arena === undefined && !recent(model.epoch)) {
      older.push(model.name);
      return [];
    }
    const scaled = OPEN.flatMap((id) => (row[id] !== undefined && lines[id] ? [{ id, value: onAa(lines[id], row[id]), outside: row[id] < lines[id].from || row[id] > lines[id].to }] : []));
    const open = scaled.map((entry) => entry.value);
    const intelligence = mean(row.aa !== undefined ? [row.aa, ...open] : open);
    if (!(intelligence > 0)) {
      low.push(model.name);
      return [];
    }
    const priced = model.arena.filter((figure) => figure.cost !== undefined);
    const byEffort = EFFORT_ORDER.flatMap((effort) => priced.filter((figure) => figure.effort === effort).map((figure) => [effort, figure.cost]));
    const plain = priced.find((figure) => !figure.effort)?.cost;
    const notes = steps.filter((step) => step.key === model.key && step.verdict !== 'usual' && !step.flips).map(effortNote);
    return [{
      key: model.key,
      name: model.name,
      intelligence: round(Math.min(100, intelligence)),
      ...(open.length ? { withoutAa: round(Math.max(0, Math.min(100, mean(open)))) } : {}),
      sources: [...(row.aa !== undefined ? ['aa' as const] : []), ...scaled.map((entry) => entry.id)],
      ...(row.effort ? { effort: row.effort } : {}),
      ...(byEffort.length ? { costByEffort: Object.fromEntries(byEffort) as Row['costByEffort'] } : {}),
      ...(plain !== undefined ? { cost: plain } : {}),
      ...(notes.length ? { note: notes.join('; ') } : {}),
      ...(scaled.some((entry) => entry.outside) ? { extended: true as const } : {}),
    }];
  }).sort((a, b) => b.intelligence - a.intelligence || a.name.localeCompare(b.name));
  if (low.length) report.push(`at or below 0 on AA's scale, left out: ${low.join(', ')}`);
  if (older.length) report.push(`only in Epoch and older than ${RECENT_DAYS} days before its newest model, left out: ${older.length} models`);
  return { rows, lines, misses: missesOf(rated), usual, steps, report: [...report, ...stepReport] };
}

const round = (value: number) => Math.round(value * 10) / 10;

/** What a run got from one source: its answer, or why there is none. */
export type Got = { answer: Answer } | { error: string };
/** The answer a run uses, and whether it is the one of an earlier run. */
export interface Used { answer?: Answer; lastGood: boolean; why?: string }

/** A fresh answer that holds against the last good one and AA, else the last good one; AA first – it is the scale. */
export function chooseAnswers(got: Record<SourceId, Got>, last: Partial<Record<SourceId, Answer>>): Record<SourceId, Used> {
  const choose = (id: SourceId, holds: (answer: Answer) => void): Used => {
    const fresh = got[id];
    const before = last[id];
    try {
      if ('error' in fresh) throw new Error(fresh.error);
      if (before && fresh.answer.figures.length < before.figures.length / 2) throw new Error(`${NAMES[id]}: ${fresh.answer.figures.length} rows, ${before.figures.length} the last time`);
      if (before && id !== 'aa' && fresh.answer.date < before.date) throw new Error(`${NAMES[id]}: of ${fresh.answer.date}, older than the last good one of ${before.date}`);
      holds(fresh.answer);
      return { answer: fresh.answer, lastGood: false };
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      try {
        if (before) holds(before);
        return { answer: before, lastGood: before !== undefined, why };
      } catch (stale) {
        return { lastGood: false, why: `${why}; the last good answer does not fit either: ${stale instanceof Error ? stale.message : String(stale)}` };
      }
    }
  };
  const aa = choose('aa', () => undefined);
  const follows = (id: OpenId) => (answer: Answer) => {
    if (aa.answer) lineOf(matchModels({ aa: aa.answer, [id]: answer }).models.map((model) => rateModel(model, [])), id);
  };
  return { aa, arena: choose('arena', follows('arena')), epoch: choose('epoch', follows('epoch')) };
}

const dollars = (value: number) => `$${value >= 1 ? value.toFixed(2) : value.toFixed(value >= 0.1 ? 2 : 3)}`;
const cell = (text: string) => text.replaceAll('|', '/').replace(/([[\]<>*_`])/g, '\\$1');
const costText = (row: Row) => (Object.entries(row.costByEffort ?? {}).map(([effort, cost]) => `${effort} ${dollars(cost)}`).join(' · ') || (row.cost !== undefined ? `${dollars(row.cost)} (effort not stated)` : '–'));
const sourcesText = (row: Row) => (row.sources.length === 1 ? `1 (${NAMES[row.sources[0]]} only)` : String(row.sources.length));

function sourceLine(used: Record<SourceId, Used>): string {
  return (['aa', 'arena', 'epoch'] as const).flatMap((id) => (used[id].answer ? [`${CREDITS[id]}, ${used[id].answer.date}${used[id].lastGood ? ' (last good answer)' : ''}`] : [])).join('; ');
}

export function tableText(table: Table, used: Record<SourceId, Used>): string {
  const rows = table.rows.map((row) => `| ${cell(row.name)} | ${row.extended ? '~' : ''}${row.intelligence.toFixed(0)}${row.effort ? ` (${row.effort})` : ''} | ${sourcesText(row)} | ${costText(row)} | ${row.note ?? ''} |`);
  return [
    '# Model table', '',
    `Sources: ${sourceLine(used)}. Scores of Arena and Epoch rescaled to Artificial Analysis' scale and averaged.`, '',
    "In brackets: the effort the figure belongs to, where a source states it. ~ = outside the models compared with Artificial Analysis. Cost: median US dollars per task in Arena.", '',
    '| Model | Intelligence | Sources | Cost per task by effort | Effort note |', '|---|---|---|---|---|', ...rows, '',
  ].join('\n');
}

/** The lines an AI reads beside the table. */
export function guideText(table: Table, used: Record<SourceId, Used>): string {
  const off = table.misses.both ?? table.misses.epoch ?? table.misses.arena;
  return [
    `Model table from ${sourceLine(used)}.`,
    `Intelligence: the mean of these sources on Artificial Analysis' 0–100 scale, at the effort in brackets.${off ? ` A figure is off by about ${off.toFixed(0)} points, so a smaller gap is no difference;` : ''} one with a single source is less sure.`,
    'Cost per task: the median US dollars of real agent tasks in Arena at that effort, whether they succeeded or not. Intelligence and cost are separate on purpose: you weigh them for the job at hand.',
    `An effort note stands only where one step up is clearly better or worse value than usual${table.usual ? ` (usual: about ${table.usual.toFixed(0)} points for twice the cost)` : ''}. No note: nothing unusual measured, or nothing measured.`,
    'All of this comes from tests of demanding agent work. On simple jobs the models lie closer together than here, so a cheaper one often does as well.',
    'Where your own experience with a model disagrees with the table, your experience counts.', '',
  ].join('\n');
}

const points = (value: number | undefined) => (value === undefined ? '–' : value.toFixed(1));

export function reportText(table: Table, used: Record<SourceId, Used>): string {
  const { misses } = table;
  const moved = table.rows.filter((row) => row.sources.includes('aa') && row.withoutAa !== undefined).map((row) => ({ row, by: row.withoutAa! - row.intelligence })).sort((a, b) => Math.abs(b.by) - Math.abs(a.by));
  const alone = (id: SourceId) => table.rows.filter((row) => row.sources.length === 1 && row.sources[0] === id).map((row) => row.name);
  return [
    '# Report', '', '## Sources', '',
    ...(['aa', 'arena', 'epoch'] as const).map((id) => `- ${CREDITS[id]}: ${used[id].answer ? `${used[id].answer.figures.length} rows of ${used[id].answer.date}${used[id].lastGood ? ', the LAST GOOD answer' : ''}${used[id].answer.basesOnly ? ', base names only (best variant, version and effort not stated)' : ''}${used[id].answer.skipped ? `, ${used[id].answer.skipped} rows without a usable name or score` : ''}` : 'LEFT OUT'}${used[id].why ? ` – ${used[id].why}` : ''}`),
    '', "## Fit to Artificial Analysis' scale", '', '| Source | shared models | r | points = | mean miss, model left out |', '|---|---|---|---|---|',
    ...OPEN.flatMap((id) => (table.lines[id] ? [`| ${NAMES[id]} | ${table.lines[id].pairs} | ${table.lines[id].r.toFixed(2)} | ${table.lines[id].offset.toFixed(2)} + ${table.lines[id].slope.toFixed(3)} × score | ${points(misses[id])} |`] : [])),
    '', `Mean of Arena and Epoch against AA, each model left out of both lines in turn: ${points(misses.both)} points on ${misses.models} models. Furthest off: ${misses.worst.join(', ') || '–'}.`,
    '', '## With and without Artificial Analysis', '',
    `AA cannot be tested against itself, so this asks how near the figure comes to a source it does not know (${misses.models} models, each left out of the lines):`, '',
    '| Unknown source | without AA | with AA |', '|---|---|---|',
    `| Epoch | Arena alone ${points(misses.epochFromArena)} | Arena and AA ${points(misses.epochFromArenaAndAa)} |`,
    `| Arena | Epoch alone ${points(misses.arenaFromEpoch)} | Epoch and AA ${points(misses.arenaFromEpochAndAa)} |`,
    '', `Leaving AA's figures out moves ${moved.length} models by ${points(miss(moved.map((entry) => entry.by)))} points on average; most: ${moved.slice(0, 8).map(({ row, by }) => `${row.name} ${row.intelligence.toFixed(0)} → ${row.withoutAa!.toFixed(0)} (${by > 0 ? '+' : ''}${by.toFixed(1)})`).join(', ') || '–'}. Models that would then have no figure: ${alone('aa').length}. The two lines above still come from AA: without it there is no scale.`,
    '', '## Effort steps', '', `Usual: ${points(table.usual)} points per doubling of the cost (median). A note needs the bounds clear of it, with any one step left out too.`, '',
    '| Step | points | cost | points per doubling (95% bounds) | verdict |', '|---|---|---|---|---|',
    ...table.steps.map((step) => `| ${cell(step.name)} ${step.from} → ${step.to} | ${step.points.toFixed(1)} | ${step.ratio.toFixed(2)}× | ${step.value.toFixed(1)} (${step.low.toFixed(1)} to ${step.high.toFixed(1)}) | ${step.verdict}${step.flips ? ', flips when one step is left out: no note' : ''} |`),
    '', '## Names', '', ...(['aa', 'arena', 'epoch'] as const).map((id) => `- Only in ${NAMES[id]}: ${alone(id).join(', ') || 'none'}`), ...table.report.map((line) => `- ${line}`), '',
  ].join('\n');
}

/** The answers the table of an earlier run was built from. */
export function readLast(file: string): Partial<Record<SourceId, Answer>> {
  const sources = (JSON.parse(readFileSync(file, 'utf8')) as { sources?: Partial<Record<SourceId, Answer>> }).sources ?? {};
  for (const answer of Object.values(sources)) {
    if (typeof answer?.date !== 'string' || !Array.isArray(answer.figures) || !answer.figures.every((figure) => typeof figure?.name === 'string' && Number.isFinite(figure.score))) throw new Error(`${file} is no model table`);
  }
  return sources;
}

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
  const { values } = parseArgs({ args: [...args], options: { out: { type: 'string' }, recorded: { type: 'string' }, aa: { type: 'string' }, last: { type: 'string' } } });
  if (!values.out) throw new Error('--out is required');
  const out = path.resolve(values.out);
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  const { recorded, aa } = values;
  const key = env[KEY_ENV]?.trim();
  const fresh: Record<SourceId, Got> = recorded ? {
    arena: await got(() => { const json: unknown = JSON.parse(readFileSync(path.join(recorded, 'arena.json'), 'utf8')); return readArena(Array.isArray(json) ? json : [json]); }),
    epoch: await got(() => readEpoch(readFileSync(path.join(recorded, 'epoch.csv'), 'utf8'))),
    aa: await got(() => aaFile(aa ?? path.join(recorded, 'aa.json'), today)),
  } : {
    arena: await got(() => fetchArena()),
    epoch: await got(() => fetchEpoch()),
    aa: await got(async () => {
      if (aa) return aaFile(aa, today);
      if (!key) throw new Error(`${KEY_ENV} is not set`);
      return readAa(await fetchAa(key), today);
    }),
  };
  const lastFile = values.last ?? path.join(out, 'table.json');
  let last: Partial<Record<SourceId, Answer>> = {};
  if (values.last || existsSync(lastFile)) {
    try {
      last = readLast(lastFile);
    } catch (error) {
      print(`no last good answers: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const used = chooseAnswers(fresh, last);
  for (const id of Object.keys(used) as SourceId[]) if (used[id].why) print(`${NAMES[id]} left out of this run (${used[id].why})${used[id].lastGood ? `: the last good answer of ${used[id].answer?.date} stays` : ''}`);
  const answers = Object.fromEntries(Object.entries(used).flatMap(([id, { answer }]) => (answer ? [[id, answer]] : []))) as Partial<Record<SourceId, Answer>>;
  if (!answers.arena && !answers.epoch) throw new Error('neither Arena nor Epoch has a usable answer: no table');
  const table = buildTable(answers);
  const files = {
    'table.json': `${JSON.stringify({ $source: `${sourceLine(used)}. Arena and Epoch rescaled to Artificial Analysis' scale.`, built: now, usualStep: table.usual, rows: table.rows, sources: answers })}\n`,
    'table.md': tableText(table, used),
    'lines.md': guideText(table, used),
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
