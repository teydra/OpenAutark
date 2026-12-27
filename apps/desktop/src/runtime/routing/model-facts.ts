// Model facts for agents (RT4): compact texts of what the catalog knows about one model – where it runs (plan, API key,
// local, endpoint), its efforts, prior strength per category, its list price and smarts (B-078) – and which models are
// specialists that cannot run an agent (agents.update pins). B-078 (D16): the one model table every agent carries in
// its prompt (factsTable – context/setup-facts.ts modelsTable; B-089: the volatile section 'models'): at most
// FACTS_MODELS work models that can run now, newest version per family, plan and API key as one model, the most used first,
// each with price and how a turn on it is paid (08.12.2026); since 20.12.2026 the model table's overall score of all sources,
// cost per task and per solved task beside it (scoresText for models.list) – since 21.12.2026 one column per test, each
// test's own dollars, and no Artificial Analysis column (Stanislaus), since 25.12.2026 with our estimate, marked "~", where
// SWE-rebench has not measured a model, and one cost per solved task always there (Stanislaus) –, and its intelligence, Arena's people's votes, the
// effort note and every source named with link and licence under the table (owner 20.12.2026) – the same
// text while the connections and the order of use stay the same, so the prompt cache holds. B-083: a key holding a plan's monthly API credits
// (Account.credits) is paid like a plan, as routing and booking treat it. B-083 (live 09.11.): a model whose engine sends a
// temperature carries one tag (temperatureTag, engines/http/temperature.ts) in this line and in models.list, so the agent
// can pick one when a temperature matters.
// B-089 (11.11.2026, live 10.11.: "(+387 more in models.list)" became "(+385 more …)" within an hour – a relist, a price
// refresh, an account that cools or signs out move the line – and every agent's sessions started cold): the line is no
// longer in the stable prompt but the volatile section 'models' (context/prompt-volatile.ts), sent to a resumed session
// only when it changes.
// 22.12.2026 (2.1.100): what a model takes beside text, by the route its turn would take (models/hears.ts takesIn), since
// 27.12.2026 in a column of its own for every row; a person's own text for a model (settings.json routing.notes) stands in place of our note.
// Owns: these texts and the prompt shortlist order. Never: picks a route or writes anything.

import { COST_TESTS, PROVIDER_NAMES, SCORE_SOURCES, isAcpPlan, type Account, type Effort, type ModelInfo, type ModelScores, type ScoreSource } from '../../shared/model/providers.ts';
import { accountCharge } from '../../shared/model/charge.ts';
import { isPlanProvider } from '../../shared/model/plan-roles.ts';
import { EFFORT_ORDER, effortRank } from '../models/efforts.ts';
import { CATEGORIES, orderScore } from '../models/priors.ts';
import { hearsInTurn, INPUTS_LEGEND, takesIn } from '../models/hears.ts';
import { LOCAL_PROVIDERS } from '../engines/http/common.ts';
import { takesTemperature } from '../engines/http/temperature.ts'; // B-083
import { familyOf } from '../../shared/model/family.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import type { PoolEntry } from './pool.ts';
import { personNote } from './uses-settings.ts';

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

/** Round to significant digits so that a small non-zero cost never reads as $0. */
const taskPrice = (usd: number) => `$${Number(usd.toPrecision(3))}`;

const SCORE_NAMES: Record<ScoreSource, string> = { epoch: 'Epoch', arena: 'Arena', swerebench: 'SWE-rebench', deepswe: 'DeepSWE', llmbenchmark: 'LLMBenchmark' };
/** The tests whose cost per solved task the table can carry, each its own column. */
const SOLVED_TESTS: readonly ScoreSource[] = ['swerebench', 'deepswe', 'llmbenchmark'];
/** A table score: below 0 reads as "<0" (under the end of the scale), a gap as "–". */
const scoreCell = (value: number | undefined) => (value === undefined ? '–' : value < 0 ? '<0' : String(Math.round(value)));

type Dollars = ReadonlyArray<{ test: ScoreSource; effort?: Effort; dollars: number }>;
/**
 * "max $11.01 · medium $0.77": one test's figures alone, at the efforts the model takes (a figure without a named effort
 * stands bare); '' when that test has none. 21.12.2026, Stanislaus: one column, one scheme – never another test's figures.
 * `mark`: a sign before every figure.
 */
function testDollars(items: Dollars, test: ScoreSource, efforts: readonly Effort[], join = ' · ', mark = ''): string {
  return items.filter((item) => item.test === test && (!item.effort || !efforts.length || efforts.includes(item.effort)))
    .map((item) => `${item.effort ? `${item.effort} ` : ''}${mark}${taskPrice(item.dollars)}`).join(join);
}
/** Per task, solved or not, or per solved task. */
type CostKind = 'taskCosts' | 'solved';
/** The sign of a figure no test measured (ModelScores.estimated), and what it means. */
const ESTIMATED = '~', ESTIMATED_MEANS = `"${ESTIMATED}" = our rough estimate from the other tests, not measured`;
/** What the test measured, else our estimate of it: "high ~$1.8"; '' without either. */
const costText = (scores: ModelScores, kind: CostKind, test: ScoreSource, efforts: readonly Effort[], join?: string) =>
  testDollars(scores[kind], test, efforts, join) || testDollars(scores.estimated?.[kind] ?? [], test, efforts, join, ESTIMATED);
/** models.list: "Arena max $4.03 · SWE-rebench high $1.87" – each test named before its own figures; '' without any. */
const perTest = (scores: ModelScores, kind: CostKind, tests: readonly ScoreSource[], efforts: readonly Effort[]) => tests
  .flatMap((test) => { const text = costText(scores, kind, test, efforts, ', '); return text ? [`${SCORE_NAMES[test]} ${text}`] : []; }).join(' · ');

/**
 * The sources of the model table, each named with its link and licence as their licences ask (CC BY: attribution). The
 * credits of scripts/model-priors/sources.mts are the source of truth; a test holds every link of theirs here. Artificial
 * Analysis' index reaches the table through OpenRouter and stands only inside the averages (21.12.2026, no AA column).
 */
export const CREDITS = 'Sources, rescaled and averaged by us: Epoch AI (https://epoch.ai/eci), CC BY; Arena (lmarena-ai, https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset), '
  + 'SWE-rebench (https://swe-rebench.com), LLMBenchmark.ai (https://llmbenchmark.ai), CC BY 4.0; DeepSWE (https://deepswe.datacurve.ai, via https://epoch.ai/benchmarks); '
  + 'Artificial Analysis (https://artificialanalysis.ai, via https://openrouter.ai/rankings), only inside the averages. Notes: also Design Arena (https://www.designarena.ai, via OpenRouter).';

/** A model in the table that Arena ranks first on no board: one sign apart from "–", not measured. */
const FIRST_ON_NONE = 'none';

/** What the model table's three values are, in the prompt table's legend and above models.list. */
const VALUES = "Overall: agent work (Arena's agent sessions), coding (SWE-rebench, DeepSWE) and general tests (Artificial Analysis, Epoch) together, each skill one vote, on one 0–100 scale, anchored on Artificial Analysis' index, at the effort in brackets, the model's other efforts after it. "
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
    const [, from, to] = /(?:^|: )(\w+) → (\w+):/.exec(step) ?? [];
    return step && (!efforts.length || !from || ([from, to] as Effort[]).every((level) => efforts.includes(level)));
  });
  return steps.join(' · ') || undefined;
}

/** The model table's sources, how to read it and its credits, once above models.list; empty when no model has a row. */
export function scoresLegend(models: readonly Pick<ModelInfo, 'scores'>[]): string {
  if (!models.some(({ scores }) => scores)) return '';
  return `${VALUES} · `
    + "$/task: one agent task, solved or not, in each test's own dollars (Arena, SWE-rebench, DeepSWE) · $/solved: per solved task, in each test's own dollars · compare costs only inside one test · "
    + `${models.some(({ scores }) => scores?.estimated) ? `${ESTIMATED_MEANS} · ` : ''}no overall: not in the model table · benchmarks compare models, not our price. ${CREDITS}`;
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
    `$/task ${perTest(scores, 'taskCosts', COST_TESTS, efforts) || '–'}`, `$/solved ${perTest(scores, 'solved', SCORE_SOURCES, efforts) || '–'}`, ...(note ? [`effort note ${note}`] : []),
  ].join(' · ');
}

/** Models named in the table. */
export const FACTS_MODELS = 8;

/**
 * A display name, not necessarily app text. A server can supply it. The live prompt keeps free-form names in the
 * quoted part, apart from the structured model table.
 */
export const modelLabel = (name: string): string => excerpt(name, 60) || 'unnamed';

/** A single model id, or a family and version. Other display names are mapped in the quoted part. */
export function liveModelLabel(name: string, alias: string, details: string[]): string {
  const label = modelLabel(name);
  if (/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/.test(label)
    || /^(?:GPT[- ]\d+(?:\.\d+)?(?:[- ](?:Sol|Terra|Luna|Astra))?|Claude (?:Sonnet|Haiku|Opus|Fable) \d+(?:\.\d+)?)$/i.test(label)) return label;
  details.push(alias + ': ' + label);
  return alias;
}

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

/** What the model takes by its first route (the plan before the key), and for each thing that one lacks another route that takes it ("pictures; sound on API key"). */
function inputsCell(first: { model: ModelInfo; account?: Account }, variants: ReadonlyArray<{ model: ModelInfo; account?: Account }>): string {
  const lacks = new Set([...(first.model.caps.vision ? [] : ['pictures']), ...(hearsInTurn(first.model) ? [] : ['sound'])]);
  const more = ({ model }: { model: ModelInfo }) => [...(model.caps.vision ? ['pictures'] : []), ...(hearsInTurn(model) ? ['sound'] : [])].filter((input) => lacks.has(input));
  // two routes paid the same way are told apart by their connection; the ids of one connection stand in models.list
  const named = new Set<string>([sourceOf(first.model, first.account)]);
  const nameOf = ({ model, account }: { model: ModelInfo; account?: Account }) => {
    const source = sourceOf(model, account), connection = PROVIDER_NAMES[model.provider] ?? model.provider;
    if (!named.has(source)) { named.add(source); return source; }
    return model.provider === first.model.provider ? `another ${connection} id` : connection;
  };
  const cell = [takesIn(first.model) ?? 'not known'];
  for (const other of [...variants].sort((a, b) => more(b).length - more(a).length)) {
    const adds = more(other);
    if (!adds.length) continue;
    cell.push(`${adds.join(', ')} on ${nameOf(other)}`);
    for (const input of adds) lacks.delete(input);
  }
  return cell.join('; ');
}

/** The last cell: the person's own text for the model on any of its routes, named as theirs, else our note. */
function noteCell(first: ModelInfo, variants: readonly ModelInfo[], notes: Record<string, string> | undefined): string {
  const own = personNote(notes, first, ...variants);
  return own ? `the person's own: ${own}` : first.note ?? variants.find(({ note }) => note)?.note ?? NOT_MEASURED;
}

/** The head line; the columns follow it (costColumns), the sources with their links and licences (CC BY) stand under the rows, the full legend in models.list. */
const TABLE_HEAD = 'Benchmark figures, not our price; "–" = not measured, never zero; compare costs only within one column; plan: included up to quota. A score holds for the effort in brackets: one tested only at high would score higher at max, and the order allows for that. A note holds for the day it was written; a newer model may do the same better or cheaper. Columns explained: models.list.';

/** Boards named in the prompt's "rank 1" cell; models.list has them all, with their categories. */
const FIRSTS_SHOWN = 3;
/** "agent (overall and 3 of 9 categories: …); webdev: image to webdev" → "agent; webdev (in part)": the boards alone, the first three and how many more; "in part": first in some of its categories, not on the whole board. */
function boardsOf(firsts: string | undefined): string {
  const boards = [...new Set((firsts ?? '').split('; ').map((part) => (/^[^(]*:/.test(part) ? `${part.slice(0, part.indexOf(':')).trim()} (in part)` : part.replace(/\s*\(.*$/, '').trim())).filter(Boolean))];
  if (!boards.length) return FIRST_ON_NONE;
  return `${boards.slice(0, FIRSTS_SHOWN).join('; ')}${boards.length > FIRSTS_SHOWN ? ` +${boards.length - FIRSTS_SHOWN}` : ''}`;
}

/** "4 / 20" */
const rates = (price: ModelInfo['price']): string => (price ? `${dollars(price.inputPerM)} / ${dollars(price.outputPerM)}` : NOT_MEASURED);

/** The cost columns the table can have: per task in each cost test, per solved task in each test that measures it. */
const COST_COLUMNS: ReadonlyArray<{ name: string; test: ScoreSource; kind: CostKind }> = [
  ...COST_TESTS.map((test) => ({ name: `cost per task (${SCORE_NAMES[test]})`, test, kind: 'taskCosts' as const })),
  ...SOLVED_TESTS.map((test) => ({ name: `cost per solved task (${SCORE_NAMES[test]})`, test, kind: 'solved' as const })),
];

/**
 * The live table under "# Models", most able first: the models that can run now, each once. It holds the most used ones
 * (`recent`), and while it has to leave models out, its last place goes to the best-rated one with no use there, so a new
 * release shows up. The ratings are the feed's (the model table's overall, orderScore), never our separate internal capability estimate.
 * A cost column stands when its test measured at least max(2, a quarter of the rows); one left out that some row measured is
 * named in the head line, so the reader knows the test exists and why its column is missing. One cost per solved task always
 * stands, as it decides between models wherever a bad solution is dear (25.12.2026, Stanislaus: really helpful, never hide it):
 * when no test measured enough rows, the column our estimates fill best. In a column that stands they fill the other gaps too.
 */
export function factsTable(entries: readonly PoolEntry[], recent: readonly { model: string; count: number }[] = [], notes?: Record<string, string>, details?: string[]): string {
  if (!entries.length) return '';
  const counts = new Map(recent.map(({ model, count }) => [model, count]));
  const options = entries.slice().sort((a, b) => a.model.id.localeCompare(b.model.id))
    .map(({ model, accounts }) => ({ model, account: accounts[0], accounts }));
  const ranked = groupRoutes(options).map(({ first, variants }) => ({
    model: first.model,
    price: first.model.price ?? variants.find(({ model }) => model.price)?.model.price,
    note: noteCell(first.model, variants.map(({ model }) => model), notes),
    released: first.model.released ?? variants.find(({ model }) => model.released)?.model.released,
    inputs: inputsCell(first, variants),
    scores: first.model.scores ?? variants.find(({ model }) => model.scores)?.model.scores,
    sources: new Set(variants.flatMap(({ model, accounts }) => accounts.map((account) => sourceOf(model, account)))),
    uses: variants.reduce((sum, { model }) => sum + (counts.get(model.id) ?? 0), 0),
  }));
  type Ranked = (typeof ranked)[number];
  const rating = ({ scores, model }: Ranked) => orderScore(scores, model.efforts);
  const ablest = (a: Ranked, b: Ranked): number => (rating(b) ?? -1) - (rating(a) ?? -1) || (b.model.smarts ?? -1) - (a.model.smarts ?? -1) || a.model.name.localeCompare(b.model.name);
  ranked.sort((a, b) => b.uses - a.uses || ablest(a, b));
  const shown = ranked.slice(0, FACTS_MODELS);
  // ranked puts the unused ones by rating, so the first rated one of them is the best
  const unused = ranked.find((entry) => !entry.uses && rating(entry) !== undefined);
  if (unused && !shown.includes(unused)) shown.splice(-1, 1, unused);
  shown.sort(ablest);
  const cells = shown.map(({ model, scores }) => COST_COLUMNS.map(({ kind, test }) => (scores ? costText(scores, kind, test, model.efforts) : '')));
  // a table of one model keeps a column its one row fills
  const least = Math.min(shown.length, Math.max(2, Math.ceil(shown.length / 4)));
  const filled = COST_COLUMNS.map((_, index) => cells.filter((row) => row[index]).length);
  const measured = COST_COLUMNS.map((_, index) => cells.filter((row) => row[index] && !row[index].includes(ESTIMATED)).length);
  const solved = COST_COLUMNS.flatMap(({ kind }, index) => (kind === 'solved' && filled[index] ? [index] : [])).sort((a, b) => filled[b] - filled[a] || measured[b] - measured[a]);
  const always = solved.some((index) => measured[index] >= least) ? undefined : solved[0];
  const kept = COST_COLUMNS.flatMap((_, index) => (measured[index] >= least || index === always ? [index] : []));
  const left = COST_COLUMNS.filter((_, index) => measured[index] > 0 && !kept.includes(index)).map(({ name }) => name);
  const estimated = kept.some((index) => cells.some((row) => row[index].includes(ESTIMATED)));
  // the text goes into every agent's prompt, so a column no row fills stays out
  const dated = shown.some(({ released }) => released);
  const steps = shown.map(({ model, scores }) => effortNote(scores?.note, model.efforts));
  const stepped = steps.some(Boolean);
  // With a separate channel for prose, even a one-line settings note stays out of the system message.
  const labels = shown.map(({ model }, row) => details ? liveModelLabel(model.name, `Model ${row + 1}`, details) : modelLabel(model.name));
  const field = (row: number, kind: string, value: string): string => {
    if (!details || value === NOT_MEASURED || !value) return value;
    details.push(`${labels[row]} – ${kind}: ${value.replace(/\s+/g, ' ')}`);
    return 'see Model details';
  };
  const rows = shown.map(({ price, note, sources, scores, inputs, released, model }, row) => [
    labels[row], ...(dated ? [released && details && !/^\d{4}-\d{2}-\d{2}$/.test(released) ? field(row, 'released', released) : released ?? NOT_MEASURED] : []), inputs,
    scores ? byEffort(scores, scores.overall, (entry) => entry.overall, model.efforts, true) : NOT_MEASURED,
    scores ? byEffort(scores, scores.intelligence, (entry) => entry.intelligence, model.efforts, false) : NOT_MEASURED,
    scores?.votes ?? NOT_MEASURED, scores ? (scores.firsts ? field(row, 'rank 1', boardsOf(scores.firsts)) : FIRST_ON_NONE) : NOT_MEASURED,
    rates(price), ...kept.map((index) => cells[row][index] || NOT_MEASURED), SOURCES.filter((source) => sources.has(source)).join(' or ') || NOT_MEASURED,
    ...(stepped ? [field(row, 'effort', steps[row] ?? NOT_MEASURED)] : []), field(row, 'note', note),
  ].map((cell) => String(cell).replace(/\s+/g, ' ').replace(/\\?\|/g, '\\|')).join(' | ')); // a line break or a "|" in a name or a note would open a row or a column of its own
  const head = [TABLE_HEAD, estimated ? `${ESTIMATED_MEANS}.` : '', INPUTS_LEGEND, left.length ? `Left out, too few of these models measured: ${left.join(', ')}.` : ''].filter(Boolean).join(' ');
  const columns = ['model', ...(dated ? ['released'] : []), 'takes in', 'overall', 'intelligence', "Arena (people's votes)", 'Arena rank 1 on', '$ per 1M tokens in / out', ...kept.map((index) => COST_COLUMNS[index].name), 'paid by', ...(stepped ? ['effort note'] : []), "note (Autark's or the person's own)"].join(' | ');
  const more = ranked.length - rows.length;
  // the sources' names, links and licences under the rows they sourced (CC BY asks for attribution where the figures are used)
  const credits = shown.some(({ scores }) => scores) ? CREDITS : undefined;
  return [head, columns, ...rows, ...(more > 0 ? [`(+${more} more in models.list)`] : []), ...(credits ? [credits] : [])].join('\n');
}
