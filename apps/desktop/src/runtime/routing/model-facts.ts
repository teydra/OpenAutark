// Model facts for agents (RT4): compact texts of what the catalog knows about one model – where it runs (plan, API key,
// local, endpoint), its efforts, prior strength per category, its list price and smarts (B-078) – and which models are
// specialists that cannot run an agent (agents.update pins). B-078 (D16): the one model table every agent carries in
// its prompt (factsTable – context/setup-facts.ts modelsTable; B-089: the volatile section 'models'): at most
// FACTS_MODELS work models that can run now, newest version per family, plan and API key as one model, the most used first,
// each with price, AA index and how a turn on it is paid (08.12.2026); since 20.12.2026 the model table's overall score of all sources,
// cost per task and per solved task beside it (scoresText for models.list), and its intelligence, Arena's people's votes, the
// effort note and every source named with link and licence under the table (owner 20.12.2026) – the same
// text while the connections and the order of use stay the same, so the prompt cache holds. B-083: a key holding a plan's monthly API credits
// (Account.credits) is paid like a plan, as routing and booking treat it. B-083 (live 09.11.): a model whose engine sends a
// temperature carries one tag (temperatureTag, engines/http/temperature.ts) in this line and in models.list, so the agent
// can pick one when a temperature matters.
// B-089 (11.11.2026, live 10.11.: "(+387 more in models.list)" became "(+385 more …)" within an hour – a relist, a price
// refresh, an account that cools or signs out move the line – and every agent's sessions started cold): the line is no
// longer in the stable prompt but the volatile section 'models' (context/prompt-volatile.ts), sent to a resumed session
// only when it changes.
// Owns: these texts and the prompt shortlist order. Never: picks a route or writes anything.

import { isAcpPlan, type Account, type Effort, type ModelInfo, type ModelScores, type ScoreSource } from '../../shared/model/providers.ts';
import { accountCharge } from '../../shared/model/charge.ts';
import { isPlanProvider } from '../../shared/model/plan-roles.ts';
import { EFFORT_ORDER, effortRank } from '../models/efforts.ts';
import { CATEGORIES } from '../models/priors.ts';
import { LOCAL_PROVIDERS } from '../engines/http/common.ts';
import { takesTemperature } from '../engines/http/temperature.ts'; // B-083
import { familyOf } from '../../shared/model/family.ts';
import type { PoolEntry } from './pool.ts';

/** The kinds of agent work a prior rates (the specialist ones are not work agents do). */
const WORK_CATEGORIES: readonly string[] = CATEGORIES.filter((category) => category !== 'decision' && category !== 'embeddings');
/** A strength at or below this means "never". */
const NEVER = -0.95;
const strengthOf = (model: ModelInfo, category: string): number => model.strengths[category] ?? 0;

/** "low–max" for a run of consecutive efforts, else "none, high"; undefined when none are known. */
export function effortRange(efforts: readonly Effort[]): string | undefined {
  if (!efforts.length) return undefined;
  const ranks = efforts.map(effortRank).sort((a, b) => a - b);
  const consecutive = ranks.every((rank, index) => index === 0 || rank === ranks[index - 1] + 1);
  if (efforts.length > 2 && consecutive) return `${EFFORT_ORDER[ranks[0]]}–${EFFORT_ORDER[ranks[ranks.length - 1]]}`;
  return ranks.map((rank) => EFFORT_ORDER[rank]).join(', ');
}

/**
 * How a turn on this model is paid: a subscription plan, an API key, a local runtime or a keyless endpoint – the account's
 * charge (shared/model/charge.ts accountCharge: a key holding plan credits is a plan, a CLI signed in with a key pays per use);
 * without an account, by its provider (a plan CLI – Codex, Claude Code or one on the ACP engine – is a plan).
 */
export function sourceOf(model: ModelInfo, account?: Account): 'plan' | 'API key' | 'local' | 'endpoint' {
  if (account) {
    const charge = accountCharge(account);
    if (charge !== 'free') return charge === 'paid' ? 'API key' : 'plan';
    return account.auth === 'local' || LOCAL_PROVIDERS.has(account.provider) ? 'local' : 'endpoint';
  }
  if (LOCAL_PROVIDERS.has(model.provider)) return 'local';
  return isPlanProvider(model.provider) || isAcpPlan(model.provider) ? 'plan' : 'API key';
}

/**
 * The specialist kinds (decision, embeddings, media functions) of a model that is "never" for
 * every kind of agent work – it cannot run an agent's turns; undefined for general models.
 */
export function specialistKinds(model: ModelInfo): string[] | undefined {
  if (!model.functions?.length && WORK_CATEGORIES.some((category) => strengthOf(model, category) > NEVER)) return undefined;
  const kinds = Object.keys(model.strengths).filter((category) => !WORK_CATEGORIES.includes(category) && strengthOf(model, category) > NEVER);
  return [...new Set([...(model.functions ?? []), ...kinds])];
}

/** "4", "0.1", "0.05", "2.5": a price per 1M without trailing zeros. */
function dollars(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** "$4/$20" (USD per 1M input/output tokens); undefined without a known list price. */
export function priceText(model: Pick<ModelInfo, 'price'>): string | undefined {
  return model.price ? `$${dollars(model.price.inputPerM)}/$${dollars(model.price.outputPerM)}` : undefined;
}

/** B-083: "takes temperature" when the model's engine sends one beside its thinking; else undefined. Owner 09.11.: no tag for
 *  "at effort none" – a reasoning model takes one only without reasoning, and thinking is never given up for a temperature;
 *  a model whose only effort is none (every compatible model: the router clamps to it) has no thinking to give up. */
export function temperatureTag(model: { engine: string; model: string; efforts?: readonly Effort[] }): string | undefined {
  const onlyNone = !!model.efforts?.length && model.efforts.every((effort) => effort === 'none');
  return takesTemperature(model.engine, model.model, onlyNone ? 'none' : undefined) ? 'takes temperature' : undefined;
}

type Ratings = Pick<ModelInfo, 'aaIndex' | 'aaByEffort' | 'aaCostByEffort' | 'aaTaskCost'>;

export function modelLegend(models: readonly Ratings[]): string {
  const hasCost = models.some(({ aaTaskCost, aaCostByEffort }) => aaTaskCost !== undefined || aaCostByEffort);
  return 'API $in/$out per 1M tokens · AA intelligence, higher is better (Data: Artificial Analysis)'
    + (hasCost ? ' · AA $/task: benchmark only, not a forecast' : '');
}

/** Round to significant digits so that a small non-zero cost never reads as $0. */
const taskPrice = (usd: number) => `$${Number(usd.toPrecision(3))}`;

/** The top score and the cost without a named effort need not come from the same run. */
export function aaText({ efforts, aaIndex, aaByEffort, aaCostByEffort, aaTaskCost }: Ratings & Pick<ModelInfo, 'efforts'>): string {
  const measured = EFFORT_ORDER.flatMap((level) => {
    if (efforts.length && !efforts.includes(level)) return [];
    const score = aaByEffort?.[level], cost = aaCostByEffort?.[level];
    if (score === undefined && cost === undefined) return [];
    return [`${level} ${score ?? '–'}${cost === undefined ? '' : '/' + taskPrice(cost)}`];
  });
  if (aaTaskCost !== undefined) measured.push(`unspecified ${taskPrice(aaTaskCost)}`);
  if (aaIndex === undefined && !measured.length) return 'AA: no data yet';
  return ['AA', aaIndex, measured.length ? `(${measured.join(', ')})` : undefined].filter((value) => value !== undefined).join(' ');
}

const SCORE_NAMES: Record<ScoreSource, string> = { epoch: 'Epoch', arena: 'Arena', swerebench: 'SWE-rebench', deepswe: 'DeepSWE', llmbenchmark: 'LLMBenchmark' };
/** A table score: below 0 reads as "<0" (under the end of AA's scale), a gap as "–". */
const scoreCell = (value: number | undefined) => (value === undefined ? '–' : value < 0 ? '<0' : String(Math.round(value)));
/** "$2.41 (high), ~$0.5": cost per agent task in Arena's dollars at the efforts the model takes; ~ worked out from DeepSWE alone. */
const costsText = (costs: ModelScores['costs'], efforts: readonly Effort[]) => costs
  .filter((cost) => !cost.effort || !efforts.length || efforts.includes(cost.effort))
  .map((cost) => `${cost.derived ? '~' : ''}${taskPrice(cost.dollars)}${cost.effort ? ` (${cost.effort})` : ''}`).join(', ');
/** "$1.92 (SWE-rebench high)": cost per solved task, in that test's own dollars. */
const solvedText = (solved: ModelScores['solved']) => solved.map((entry) => `${taskPrice(entry.dollars)} (${SCORE_NAMES[entry.test]}${entry.effort ? ` ${entry.effort}` : ''})`).join(', ');

/**
 * The sources of the model table, each named with its link and licence as their licences ask (CC BY: attribution). The
 * credits of scripts/model-priors/sources.mts are the source of truth; a test holds every link of theirs here.
 */
export const CREDITS = 'Sources (credited as their licences ask): Artificial Analysis (https://artificialanalysis.ai); '
  + "Epoch AI, 'Epoch Capabilities Index' (https://epoch.ai/eci), CC BY; "
  + 'Arena (lmarena-ai), agent leaderboard (field score), text leaderboard with style control (field rating) and the first places on its boards (field rank) (https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset), CC BY 4.0; '
  + 'SWE-rebench (https://swe-rebench.com), dataset CC BY 4.0; '
  + 'DeepSWE (https://deepswe.datacurve.ai, as collected by Epoch AI, https://epoch.ai/benchmarks); '
  + 'LLMBenchmark.ai (https://llmbenchmark.ai), CC BY 4.0.';

/** A model in the table that Arena ranks first on no board: one sign apart from "–", not measured. */
const FIRST_ON_NONE = 'none';

/** What the model table's three values are, in the prompt table's legend and above models.list. */
const VALUES = "Overall: agent work (Arena's agent sessions), coding (SWE-rebench, DeepSWE) and general tests (Artificial Analysis, Epoch) together, each skill one vote, on AA's 0–100 scale, at the effort in brackets, the model's other efforts after it. "
  + 'Intelligence: the general tests with exact answers alone. '
  + "Arena (people's votes): people vote blind for the better of two real answers, thousands of votes per model – the best signal for how an answer feels in practice; arena.ai's default text board with style control, so style and length sway it less; 100 points apart, the higher one wins about 64 of 100 votes. "
  + "Arena rank 1 on: the Arena boards (agent sessions, text, webdev, vision) and their categories where Arena ranks the model first of all models, at any effort Arena lists it at; a board released over a week before the newest one is left out; \"none\": first on none. "
  + 'Effort note: a step up in effort that a test finds clearly better or worse value than usual, the other tests that measured it beside it; "(one test)": no other did.';

/** "64 (max), 60 (high)": a score at the rated effort, then at the other efforts the model takes; `named`: the effort stands also alone. */
function byEffort(scores: ModelScores, value: number | undefined, at: (entry: NonNullable<ModelScores['efforts']>[number]) => number | undefined, efforts: readonly Effort[], named: boolean): string {
  const others = value === undefined ? [] : (scores.efforts ?? []).flatMap((entry) => {
    const other = at(entry);
    return other === undefined || (efforts.length && !efforts.includes(entry.effort)) ? [] : [`${scoreCell(other)} (${entry.effort})`];
  });
  return [`${scoreCell(value)}${scores.effort && (named || others.length) ? ` (${scores.effort})` : ''}`, ...others].join(', ');
}

/** The effort note's steps between efforts the model takes ("low → max: …", steps apart by " · "). */
function effortNote(note: string | undefined, efforts: readonly Effort[]): string | undefined {
  const steps = (note ?? '').split(' · ').filter((step) => {
    const [, from, to] = /^(\w+) → (\w+):/.exec(step) ?? [];
    return step && (!efforts.length || !from || ([from, to] as Effort[]).every((level) => efforts.includes(level)));
  });
  return steps.join(' · ') || undefined;
}

/** The model table's sources, how to read it and its credits, once above models.list; empty when no model has a row. */
export function scoresLegend(models: readonly Pick<ModelInfo, 'scores'>[]): string {
  if (!models.some(({ scores }) => scores)) return '';
  return `${VALUES} · `
    + '$/task: one Arena agent task, solved or not (~: from DeepSWE) · $/solved: per solved task, compare only inside one test · '
    + `no overall: not in the model table · benchmarks compare models, not our price. ${CREDITS}`;
}

/** models.list: the model table's figures for one model, every source named and a gap as "–"; none when the table has no row for it. */
export function scoresText({ scores, efforts }: Pick<ModelInfo, 'scores' | 'efforts'>): string | undefined {
  if (!scores) return undefined; // the legend says so: no overall = not in the model table
  const { by } = scores;
  const coding = (['swerebench', 'deepswe'] as const).flatMap((id) => (by[id] === undefined ? [] : [`${SCORE_NAMES[id]} ${scoreCell(by[id])}`]));
  const note = effortNote(scores.note, efforts);
  return [
    `overall ${byEffort(scores, scores.overall, (entry) => entry.overall, efforts, true)}`, `intelligence ${byEffort(scores, scores.intelligence, (entry) => entry.intelligence, efforts, false)}`,
    `Arena (people's votes) ${scores.votes ?? '–'}`, `Arena rank 1 on ${scores.firsts ?? FIRST_ON_NONE}`, `Epoch ${scoreCell(by.epoch)}`, `Arena agent ${scoreCell(by.arena)}`, `coding ${coding.join(', ') || '–'}`,
    `$/task ${costsText(scores.costs, efforts) || '–'}`, `$/solved ${solvedText(scores.solved) || '–'}`, ...(note ? [`effort note ${note}`] : []),
  ].join(' · ');
}

/** Models named in the table. */
export const FACTS_MODELS = 8;

const SOURCES = ['plan', 'local', 'endpoint', 'API key'] as const;

/** One model of the prompt table with the routes to it. Only that table groups: models.list and routing keep every route,
 *  since a pin, an effort or a retry can need the other one. */
function groupRoutes<T extends { model: ModelInfo; account?: Account }>(entries: readonly T[]): Array<{ first: T; variants: T[] }> {
  const groups = new Map<string, { first: T; variants: T[] }>();
  for (const entry of entries) {
    const { model } = entry;
    const { family, version } = familyOf(model.model);
    // Don't merge unrelated private endpoints just because their server chose the same short model name.
    const key = model.provider === 'compatible' || LOCAL_PROVIDERS.has(model.provider) || !family
      ? model.id : `${family}:${version.join('.')}`;
    const group = groups.get(key);
    if (!group) {
      groups.set(key, { first: entry, variants: [entry] });
      continue;
    }
    group.variants.push(entry);
    if (SOURCES.indexOf(sourceOf(model, entry.account)) < SOURCES.indexOf(sourceOf(group.first.model, group.first.account))) {
      group.first = entry;
    }
  }
  return [...groups.values()];
}

const NOT_MEASURED = '–';

/** The one source of a table whose shown models have no model table row, only AA's figures. */
const AA_CREDIT = 'Source: Artificial Analysis (https://artificialanalysis.ai).';

/** One line, then the columns; the sources with their links and licences (CC BY) stand under the rows, the full legend in models.list. */
const TABLE_HEAD = [
  `Benchmark figures, not our price; "–" = not measured, never zero; "${FIRST_ON_NONE}" = Arena ranks it first nowhere; "~$" = from DeepSWE alone; "AA n" = Artificial Analysis alone; plan: included up to quota. Columns explained: models.list.`,
  "model | overall | intelligence | Arena (people's votes) | Arena rank 1 on | $ per 1M tokens in / out | cost per task | cost per solved task | paid by | effort note | Autark's note",
];

/** "4 / 20" */
const rates = (price: ModelInfo['price']): string => (price ? `${dollars(price.inputPerM)} / ${dollars(price.outputPerM)}` : NOT_MEASURED);

/** The cost per task: the model table's (Arena's agent tasks), else AA's – the one without a named effort, else per measured effort the model takes ("AA $0.12 (low), $0.51 (high)"). */
function taskCost({ aaTaskCost, aaCostByEffort, scores }: Ratings & Pick<ModelInfo, 'scores'>, efforts: readonly Effort[]): string {
  const table = scores && costsText(scores.costs, efforts);
  if (table) return table;
  if (aaTaskCost !== undefined) return `AA ${taskPrice(aaTaskCost)}`;
  const costs = EFFORT_ORDER.flatMap((level) => {
    const cost = aaCostByEffort?.[level];
    return cost === undefined || (efforts.length && !efforts.includes(level)) ? [] : [`${taskPrice(cost)} (${level})`];
  });
  return costs.length ? `AA ${costs.join(', ')}` : NOT_MEASURED;
}

/**
 * The live table under "# Models", most able first: the models that can run now, each once. It holds the most used ones
 * (`recent`), and while it has to leave models out, its last place goes to the best-rated one with no use there, so a new
 * release shows up. The ratings are the feed's (the model table's overall, else AA's index), never our separate internal capability estimate.
 */
export function factsTable(entries: readonly PoolEntry[], recent: readonly { model: string; count: number }[] = []): string {
  if (!entries.length) return '';
  const counts = new Map(recent.map(({ model, count }) => [model, count]));
  const options = entries.slice().sort((a, b) => a.model.id.localeCompare(b.model.id))
    .map(({ model, accounts }) => ({ model, account: accounts[0], accounts }));
  const ranked = groupRoutes(options).map(({ first, variants }) => ({
    model: first.model,
    price: first.model.price ?? variants.find(({ model }) => model.price)?.model.price,
    note: first.model.note ?? variants.find(({ model }) => model.note)?.model.note,
    aaIndex: first.model.aaIndex ?? variants.find(({ model }) => model.aaIndex !== undefined)?.model.aaIndex,
    aaCostByEffort: first.model.aaCostByEffort ?? variants.find(({ model }) => model.aaCostByEffort)?.model.aaCostByEffort,
    aaTaskCost: first.model.aaTaskCost ?? variants.find(({ model }) => model.aaTaskCost !== undefined)?.model.aaTaskCost,
    scores: first.model.scores ?? variants.find(({ model }) => model.scores)?.model.scores,
    sources: new Set(variants.flatMap(({ model, accounts }) => accounts.map((account) => sourceOf(model, account)))),
    uses: variants.reduce((sum, { model }) => sum + (counts.get(model.id) ?? 0), 0),
  }));
  type Ranked = (typeof ranked)[number];
  // the overall score is on AA's scale, so a model the table rates and one only AA rates compare
  const rating = ({ scores, aaIndex }: Ranked) => scores?.overall ?? aaIndex;
  const ablest = (a: Ranked, b: Ranked): number => (rating(b) ?? -1) - (rating(a) ?? -1) || (b.model.smarts ?? -1) - (a.model.smarts ?? -1) || a.model.name.localeCompare(b.model.name);
  ranked.sort((a, b) => b.uses - a.uses || ablest(a, b));
  const shown = ranked.slice(0, FACTS_MODELS);
  // ranked puts the unused ones by rating, so the first rated one of them is the best
  const unused = ranked.find((entry) => !entry.uses && rating(entry) !== undefined);
  if (unused && !shown.includes(unused)) shown.splice(-1, 1, unused);
  const rows = shown.sort(ablest).map(({ model, price, note, sources, ...ratings }) => {
    const { scores } = ratings;
    return [
      model.name,
      // the overall score first: AA's index stands only where the model table has no row
      scores ? byEffort(scores, scores.overall, (entry) => entry.overall, model.efforts, true) : ratings.aaIndex === undefined ? NOT_MEASURED : `AA ${ratings.aaIndex}`,
      scores ? byEffort(scores, scores.intelligence, (entry) => entry.intelligence, model.efforts, false) : NOT_MEASURED,
      scores?.votes ?? NOT_MEASURED, scores ? (scores.firsts ?? FIRST_ON_NONE) : NOT_MEASURED,
      rates(price), taskCost(ratings, model.efforts), (scores && solvedText(scores.solved)) || NOT_MEASURED, SOURCES.filter((source) => sources.has(source)).join(' or ') || NOT_MEASURED,
      effortNote(scores?.note, model.efforts) ?? NOT_MEASURED, note ?? NOT_MEASURED,
    ].join(' | ');
  });
  const more = ranked.length - rows.length;
  // the sources' names, links and licences under the rows they sourced (CC BY asks for attribution where the figures are used)
  const credits = shown.some(({ scores }) => scores) ? CREDITS
    : shown.some(({ aaIndex, aaTaskCost, aaCostByEffort }) => aaIndex !== undefined || aaTaskCost !== undefined || aaCostByEffort) ? AA_CREDIT : undefined;
  return [...TABLE_HEAD, ...rows, ...(more > 0 ? [`(+${more} more in models.list)`] : []), ...(credits ? [credits] : [])].join('\n');
}
