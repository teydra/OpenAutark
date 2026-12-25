// What a task and a solved task would cost in SWE-rebench for a model that test has not measured (25.12.2026, Stanislaus:
// "cost per solved task" is really helpful, so its column stays). A new model stands in Arena weeks before SWE-rebench
// runs it, and Arena names no cost per solved task.
//   per task         – its cost in Arena times what the two tests differ by: for the version before it when both measured
//                      that one, else for the middle model of those both measured at the same two efforts
//   per solved task  – that cost by the share of its tasks a model with this overall score solves in SWE-rebench: the
//                      straight line through the models it measured
// Rough (25.12.2026): with the middle factor, four of the five models Arena measured at max and SWE-rebench at high came out
// within a third of the measured cost per solved task and one 2.5 times too high; the line alone, each left out in turn: 12% off.
// So an estimate has two digits and a field of its own (Row.estimated, ModelScores.estimated), marked "~" where agents read it.
// Owns: the estimates and when too little is known for one. Never: a measured figure, or an estimate from another estimate.

import type { Effort } from '../../apps/desktop/src/shared/model/providers.ts';
import { later, latestFirst, lineOf } from './sources.mts';
import type { Row } from './table.mts';

/** Fewer models than this, measured by both tests or by SWE-rebench, say too little about the next one. */
const LEAST_COMPARED = 5;
const TEST = 'swerebench';

const twoDigits = (usd: number) => Number(usd.toPrecision(2));
const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** What SWE-rebench costs per dollar in Arena, for each effort Arena measured: at the same effort where both have it, else at SWE-rebench's own. */
interface Factor { from?: Effort; to?: Effort; factor: number }
function factorsOf(row: Row): Factor[] {
  const of = (test: 'arena' | typeof TEST) => row.taskCosts.filter((cost) => cost.test === test && cost.dollars > 0);
  const swe = of(TEST);
  return of('arena').flatMap((arena) => {
    const other = swe.find(({ effort }) => effort === arena.effort) ?? swe[0];
    return other ? [{ from: arena.effort, to: other.effort, factor: other.dollars / arena.dollars }] : [];
  });
}

/** The middle one of the models both tests measured at the same two efforts, at the pair of efforts most of them share. */
function middleOf(factors: readonly Factor[]): Factor | undefined {
  const [most] = [...new Set(factors.map(({ to }) => to))].map((to) => factors.filter((factor) => factor.to === to)).sort((a, b) => b.length - a.length);
  return most && most.length >= LEAST_COMPARED ? most.sort((a, b) => a.factor - b.factor)[Math.floor(most.length / 2)] : undefined;
}

/** The share of its tasks SWE-rebench would see solved at an overall score; none below the scores it measured, and never outside the shares it found. */
function shareOf(rows: readonly Row[]): (overall: number) => number | undefined {
  const points = rows.flatMap((row) => row.solved.filter(({ test }) => test === TEST).flatMap((solved) => {
    const cost = row.taskCosts.find(({ test, effort }) => test === TEST && effort === solved.effort);
    const share = cost ? cost.dollars / solved.dollars : 0;
    return share > 0 && share <= 1 ? [{ overall: row.overall, share }] : []; // more solved than tried is no measurement
  }));
  if (points.length < LEAST_COMPARED) return () => undefined;
  const scores = points.map(({ overall }) => overall), shares = points.map(({ share }) => share);
  const [score, share] = [mean(scores), mean(shares)];
  const slope = mean(points.map((point) => (point.overall - score) * (point.share - share))) / mean(scores.map((other) => (other - score) ** 2));
  if (!(slope > 0)) return () => undefined; // better models solving fewer tasks: the scores say nothing about this test
  return (overall) => (overall < Math.min(...scores) ? undefined : Math.min(Math.max(...shares), Math.max(Math.min(...shares), share + slope * (overall - score))));
}

/** The estimates of each row, in the rows' order; undefined where SWE-rebench measured the model or too little is known. */
export function estimatesOf(rows: readonly Row[]): Array<Row['estimated']> {
  const factors = rows.flatMap(factorsOf), share = shareOf(rows);
  const versions = rows.map((row) => ({ row, ...lineOf(row.name, row.released) }));
  return versions.map((own) => {
    const { row } = own, arena = row.taskCosts.filter(({ test }) => test === 'arena');
    const known = arena.find(({ effort }) => effort === row.effort) ?? arena[0];
    if (!known || row.taskCosts.some(({ test }) => test === TEST)) return undefined;
    const fits = (list: readonly Factor[]) => list.filter(({ from }) => from === known.effort);
    const before = versions.filter((other) => later(own, other)).sort(latestFirst).flatMap((other) => factorsOf(other.row));
    const found = fits(before)[0] ?? middleOf(fits(factors));
    if (!found) return undefined;
    const dollars = known.dollars * found.factor, solves = share(row.overall);
    const at = (usd: number) => [{ test: TEST, ...(found.to ? { effort: found.to } : {}), dollars: twoDigits(usd) } as const];
    return { taskCosts: at(dollars), solved: solves ? at(dollars / solves) : [] };
  });
}
