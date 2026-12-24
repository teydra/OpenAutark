// What each model is good for, in one short text the agents read beside its scores (24.12.2026, Stanislaus: nobody writes
// these texts, the system sees by itself what a model is good at, for every model to come and without any company running).
// A rule writes it from what others measured, never an AI and never a stranger's sentence: the text goes into every agent's
// prompt, so nothing but our own words, model names, ranks and dollars gets into it.
//   role      – how close its overall score is to the best model anyone can buy (ROLES)
//   input     – what its API takes beside text (pictures, files, sound)
//   strong at – where people's blind votes rank it among the best five: Design Arena (animation, 3D, games, apps, documents, …)
//               and Arena's categories (writing, law, …); weaker at – where it ranks far below its own usual place
//   price     – an equal model at a much lower list price, or very cheap for how good it is; an older version names the newer one
//   estimate  – its cost in SWE-rebench where that test has not measured it, from its cost in Arena
// Owns: the texts and their rules. Never: fetches (sources.mts), scores (table.mts), or writes the feed (generate.mts).

import type { Effort } from '../../apps/desktop/src/shared/model/providers.ts';
import { NOTE_MAX, orderScore } from '../../apps/desktop/src/runtime/models/priors.ts';
import { later, latestFirst, lineOf, type First, type Listed, type Version } from './sources.mts';
import type { Row } from './table.mts';

/** What a score near the best one's allows, from the top down: the share of the best orderable score, and the words. */
const ROLES: ReadonlyArray<{ from: number; words: string }> = [
  { from: 0.9, words: 'for leading, hard decisions, final judgement' },
  { from: 0.75, words: 'for most parts of a job, not final judgement' },
  { from: 0.55, words: 'for simple parts with clear instructions' },
  { from: 0, words: 'weak overall: only bulk work and tiny pieces with an example' },
];
/** Below this share of the best score a low price is no bargain. */
const BARGAIN_FROM = 0.55;
/** A score one test alone gives says too little to measure other models by. */
const LEAST_TESTS = 2;

/** Design Arena's categories in plain words, the most telling first; '' = says nothing a job could use. A category it adds later shows under its own name. */
const DESIGN_AREAS: Record<string, string> = {
  codetovideo: 'animation by code', '3d': '3D scenes', blender3d: '3D in Blender', gamedev: 'games', godotgamedev: 'games in Godot', agenticgamedev: 'games',
  website: 'websites', uicomponent: 'UI parts', webapps: 'web apps', fullstack: 'full-stack apps', mobileapps: 'mobile apps', androidnative: 'Android apps',
  dataviz: 'charts', svg: 'drawings (SVG)', pdf: 'PDF documents', spreadsheet: 'spreadsheets', 'python-pptxslides': 'slides', htmlslides: 'slides',
  codecategories: '', asciiart: '',
};
/** The categories of Arena's boards that name a kind of work; the others (languages, longer questions, …) are left out. */
const ARENA_AREAS: Record<string, string> = {
  'text_style_control/creative_writing': 'creative writing', 'text_style_control/industry_business_and_management_and_financial_operations': 'business and finance',
  'text_style_control/industry_legal_and_government': 'law', 'text_style_control/industry_medicine_and_healthcare': 'medicine', 'text_style_control/math': 'maths',
  'vision_style_control/overall': 'understanding pictures', 'vision_style_control/ocr': 'reading text in pictures',
};
const AREA_ORDER = [...new Set([...Object.values(DESIGN_AREAS), ...Object.values(ARENA_AREAS)])];
const areaRank = (area: string) => (AREA_ORDER.includes(area) ? AREA_ORDER.indexOf(area) : AREA_ORDER.length);

/** A board with fewer models ranks too few to call anything strong or weak. */
const LEAST_RANKED = 20;
const STRONG = { place: 5, share: 0.2 };
/** Areas named in one text; the rest is counted. */
const AREAS_NAMED = 5;
/** Weaker: in the lower part of a board (share of its length), and this far below the model's usual place, known from as many boards. */
const WEAK = { place: 0.4, below: 0.3, boards: 4, named: 2 };
/** At this share of the other list price a model counts as much cheaper. */
const MUCH_CHEAPER = 0.6;
/** So many models both tests measured before their middle one says what the two differ by. */
const LEAST_COMPARED = 5;

/** One place of a model in one area; `of`: how many models are ranked, where the source says so. */
interface Place { area: string; rank: number; of?: number }
/** One version of a line, whether a test of the table knows it or only the public list. */
interface Known extends Version { key: string; name: string; row?: Row; entry?: Listed }

const nth = (rank: number) => `${rank}${rank % 100 > 10 && rank % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][rank % 10] ?? 'th'}`;
const middle = (values: readonly number[]) => values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)];
const twoDigits = (usd: number) => `$${Number(usd.toPrecision(2))}`;
/** A list price as one number: a turn of an agent reads far more than it writes (as priors.ts relCostOfPrices). */
const blended = ({ input, output }: Listed) => (3 * input + output) / 4;

/** An area more than one board ranks counts once, by the board with the most models. */
function placesOf(entry: Listed | undefined, firsts: readonly First[]): Place[] {
  const design = (entry?.places ?? []).filter((place) => place.of >= LEAST_RANKED).sort((a, b) => b.of - a.of)
    .map(({ category, rank, of }): Place => ({ area: DESIGN_AREAS[category] ?? category.replace(/[^a-z0-9]+/g, ' ').trim(), rank, of }));
  const arena = firsts.map((first): Place => ({ area: ARENA_AREAS[`${first.board}/${first.category}`] ?? '', rank: first.rank ?? 1 })).sort((a, b) => a.rank - b.rank);
  const all = [...design, ...arena].filter(({ area }) => area);
  return all.filter((place, index) => all.findIndex((other) => other.area === place.area) === index).sort((a, b) => areaRank(a.area) - areaRank(b.area));
}

/** "strong at (blind votes): 1st in animation by code, games; 3rd in creative writing" → the two parts strong and weak. */
function skillsText(places: readonly Place[], despite = ''): string[] {
  const strong = places.filter(({ rank, of }) => rank <= STRONG.place && (!of || rank / of <= STRONG.share)).sort((a, b) => a.rank - b.rank);
  const named = strong.slice(0, AREAS_NAMED);
  const ranks = [...new Set(named.map(({ rank }) => rank))].map((rank) => `${nth(rank)} in ${named.filter((place) => place.rank === rank).map(({ area }) => area).join(', ')}`);
  const shares = places.flatMap(({ rank, of }) => (of ? [rank / of] : []));
  const weak = shares.length < WEAK.boards ? [] : places.flatMap((place) => (place.of ? [{ ...place, of: place.of, share: place.rank / place.of }] : []))
    .filter(({ share }) => share >= WEAK.place && share - middle(shares) >= WEAK.below).sort((a, b) => b.share - a.share).slice(0, WEAK.named);
  return [
    ...(ranks.length ? [`${despite}strong at (blind votes): ${ranks.join(', ')}${strong.length > named.length ? ` and ${strong.length - named.length} more` : ''}`] : []),
    ...(weak.length ? [`weaker at ${weak.map(({ area, rank, of }) => `${area} (${nth(rank)} of ${of})`).join(', ')}`] : []),
  ];
}

/** What SWE-rebench costs per dollar in Arena, for each effort Arena measured: at the same effort where both have it, else at SWE-rebench's own. */
interface Factor { from?: Effort; to?: Effort; factor: number }
function factorsOf(row: Row): Factor[] {
  const of = (test: 'arena' | 'swerebench') => row.taskCosts.filter((cost) => cost.test === test && cost.dollars > 0);
  const swe = of('swerebench');
  return of('arena').flatMap((arena) => {
    const other = swe.find(({ effort }) => effort === arena.effort) ?? swe[0];
    return other ? [{ from: arena.effort, to: other.effort, factor: other.dollars / arena.dollars }] : [];
  });
}

/**
 * A model's cost per task in SWE-rebench where that test has not measured it: its cost in Arena times what the two tests
 * differ by – for the version before it (`older`, the latest first) when both measured that one, else for the middle model
 * of those both measured at the same two efforts.
 */
function estimate(row: Row, older: readonly Row[], rows: readonly Row[]): string | undefined {
  if (row.taskCosts.some(({ test }) => test === 'swerebench')) return undefined;
  const arena = row.taskCosts.filter(({ test }) => test === 'arena'), own = arena.find(({ effort }) => effort === row.effort) ?? arena[0];
  if (!own) return undefined;
  const fits = (list: readonly Row[]) => list.flatMap(factorsOf).filter(({ from }) => from === own.effort);
  const all = fits(rows), groups = [...new Set(all.map(({ to }) => to))].map((to) => all.filter((factor) => factor.to === to)).sort((a, b) => b.length - a.length);
  const group = groups[0] && groups[0].length >= LEAST_COMPARED ? groups[0] : undefined;
  const found = fits(older)[0] ?? (group && { to: group[0].to, factor: middle(group.map(({ factor }) => factor)) });
  return found && `SWE-rebench cost not measured, roughly ${twoDigits(own.dollars * found.factor)} per task${found.to ? ` at ${found.to}` : ''} by its Arena cost`;
}

/** The parts as one text of at most NOTE_MAX characters: the last ones go first when it is too long. */
function fitted(parts: ReadonlyArray<string | undefined>): string {
  const kept = parts.filter(Boolean);
  while (kept.length > 1 && kept.join('; ').length > NOTE_MAX) kept.pop();
  return kept.join('; ');
}

/**
 * The text of every model of the table, and of every newer version of one that only the public list knows, by the model's
 * base key. `keyFor`: the table's key of a name (sources.mts matchModels).
 */
export function aboutTexts(input: { rows: readonly Row[]; listed: readonly Listed[]; firsts: readonly First[]; keyFor: (name: string) => string }): Record<string, string> {
  const { rows, firsts, keyFor } = input;
  if (!input.listed.length) return {}; // no prices and no day of any model: every text would be a guess, so the feed keeps its last ones
  const listed = new Map<string, Listed>();
  for (const entry of input.listed) { // two names of one model: the one more boards rank
    const key = keyFor(entry.name), other = listed.get(key);
    if (!other || entry.places.length > other.places.length) listed.set(key, entry);
  }
  const known: Known[] = rows.map((row) => ({ ...lineOf(row.name, row.released ?? listed.get(row.key)?.released), key: row.key, name: listed.get(row.key)?.name ?? row.name, row, entry: listed.get(row.key) }));
  const tested = new Set(rows.map(({ key }) => key));
  for (const [key, entry] of listed) if (!tested.has(key)) known.push({ ...lineOf(entry.name, entry.released), key, name: entry.name, entry });

  const scoreOf = ({ row, entry }: Known) => orderScore(row, entry && !entry.max ? ['low', 'medium', 'high', 'xhigh'] : ['low', 'medium', 'high', 'xhigh', 'max']) ?? 0;
  const costOf = ({ entry }: Known) => (entry ? blended(entry) : undefined);
  const newest = (own: Known) => known.filter((other) => later(other, own)).sort(latestFirst)[0];
  const olderRows = (own: Known) => known.filter((other) => other.row && later(own, other)).sort(latestFirst);
  const placed = (own: Known, despite?: string) => skillsText(placesOf(own.entry, firsts.filter((first) => keyFor(first.name) === own.key)), despite);
  const current = known.filter((own) => own.row && own.row.sources.length >= LEAST_TESTS && costOf(own) !== undefined && !newest(own));
  const best = Math.max(0, ...current.map(scoreOf));
  const roleOf = (score: number) => ROLES.find(({ from }) => score >= best * from)!.words;

  const valueOf = (own: Known): string => {
    const cost = costOf(own), score = scoreOf(own);
    if (cost === undefined) return 'no public list price found';
    const asGood = current.filter((other) => other !== own && scoreOf(other) >= score).sort((a, b) => scoreOf(b) - scoreOf(a));
    const cheaper = asGood.find((other) => costOf(other)! <= cost * MUCH_CHEAPER);
    if (cheaper) return `${cheaper.name} is as good or better overall at ${Math.round(costOf(cheaper)! / cost * 100)}% of its list price`;
    const costs = asGood.map((other) => costOf(other)!);
    return costs.length && score >= best * BARGAIN_FROM && cost < Math.min(...costs) && cost <= middle(costs) * MUCH_CHEAPER ? 'very cheap for how good it is' : '';
  };
  const inputOf = ({ entry }: Known) => (entry ? (entry.inputs.length ? `multimodal (${entry.inputs.join(', ')})` : 'text only') : undefined);
  const textOf = (own: Known): string | undefined => {
    const newer = newest(own);
    if (!own.row) { // a new version no test of the table knows yet: the votes on it, and the version before it by name
      const [before] = olderRows(own);
      return newer || !before ? undefined : fitted(['new, no test of the table has rated it yet', inputOf(own), `${before.name} before it: ${roleOf(scoreOf(before))}`, ...placed(own)]);
    }
    const score = scoreOf(own);
    if (newer && (!newer.row || scoreOf(newer) >= score)) {
      const [cost, next] = [costOf(own), costOf(newer)];
      const priced = cost === undefined || next === undefined ? '' : `, at ${next > cost * 1.05 ? 'a higher' : next < cost * 0.95 ? 'a lower' : 'the same'} list price`;
      return `older version: take ${newer.name}, ${newer.row ? 'newer and better' : 'newer'}${priced}`;
    }
    return fitted([roleOf(score), inputOf(own), valueOf(own), ...placed(own, roleOf(score) === ROLES.at(-1)!.words ? 'but ' : ''), estimate(own.row, olderRows(own).map(({ row }) => row!), rows)]);
  };
  return Object.fromEntries(known.flatMap((own): Array<[string, string]> => {
    const text = /^[a-z0-9]{1,80}$/.test(own.key) ? textOf(own) : undefined; // two snapshots of one version: the app could not tell them apart
    return text ? [[own.key, text]] : [];
  }).sort(([a], [b]) => a.localeCompare(b)));
}
