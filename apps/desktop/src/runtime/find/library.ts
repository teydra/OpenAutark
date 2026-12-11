// The public library inside the one find (04.12.2026, lead's decision: one search, one place for the bar): up to three skills
// of the local catalogue that pass the C4 bar come after the local candidates as `library:<id>` (kind public-skill, authority
// document – a stranger's text is data), and `library:<id>` opens through the same open as every other candidate. Both the
// agent's knowledge.find and the subconscious's look go through FindService, so both get them.
// Find never touches the network (an empty or unopened catalogue gives nothing and opens in the background); open reads the
// entry's SKILL.md at the commit the index pinned (library/hub.ts readSkill: the hash must match, hidden characters go), says it
// is a stranger's text, names its scripts, and records "used" for the later rating (library/used.ts).
// There is no separate suggestion line in the prompt (lead 04.12.2026): the subconscious's hint path carries these candidates.
// Owns: the bar, the short wording of an entry's facts, the mapping of a catalogue hit to a candidate, the text of an opened
// entry or one of its files (library.open shares them). Never: ranks local candidates, writes anything, or turns a stranger's
// text into an instruction.
// 04.12.2026 (DESIGN-2 §4, no server of ours): an entry opens from GitHub at its pinned commit, its version is the first 12 hex
// of its hash, "has scripts" comes from its file names; a file beside it is read only when the index lists it.
// 06.12.2026 (review: 56 public skills shown in finds, 0 opened – they shared one word with the query): public skills only for a
// query about doing work (wantsPublic), a higher bar (name, or half the query's words; stars shared by the collection), each
// skill once, the best-fitting first, and a hit line that names the stars as the collection's ("1 of 500 skills in a 51k★ collection").

import type { RuntimeServices } from '../contracts.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { entryVersion, scriptFiles, type CatalogRow, type LibraryNote } from '../../shared/model/library.ts';
import { externalMarker, scriptsSentence, stripInvisible } from '../../shared/text/external.ts';
import { catalogEntry, catalogFileExists, catalogIfOpen, repoSizes, searchCatalog, wordWeights, type CatalogHit } from '../library/catalog.ts';
import { averageRating, matchedWords, queryWords, wordsCarried } from '../library/rank.ts';
import { readNotes, readSkill, readText } from '../library/hub.ts';
import { markUsed } from '../library/used.ts';
import { parseFrontMatter } from '../skills/frontmatter.ts';
import type { FindCaller, Found, Gather } from './candidates.ts';
import { GONE, pagesOf, type OpenInput, type Opened } from './open.ts';

export const PUBLIC_MAX = 3;
/** The ranked candidates the bar reads (all the catalogue search gives, since the bar is strict – 06.12.2026). */
const POOL = 200;
/** This project's own repository: its skills pass the bar without stars or ratings. */
const OWN_REPO = /^teydra\/openautark$/i;

/** 12000 → "12k", 1250 → "1.2k", 340 → "340". */
export function starsText(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (count >= 10_000) return `${Math.round(count / 1000)}k`;
  if (count >= 1000) return `${(count / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(count);
}

/** "★4.6 (8 teams)" or "not rated yet". */
export function ratingText(entry: Pick<CatalogRow, 'stars' | 'votes'>): string {
  const average = averageRating({ ratingSum: entry.stars, places: entry.votes });
  return average === null ? 'not rated yet' : `★${average.toFixed(1)} (${entry.votes} team${entry.votes === 1 ? '' : 's'})`;
}

/**
 * Where it comes from, honest about a collection (06.12.2026): a repository's stars belong to the whole repository, so a skill
 * of a big collection says "1 of 500 skills in a 51k★ collection (owner/repo)", a repository's only skill "the only skill in a
 * 1.5k★ repository (owner/repo)"; without the count (`size` unknown) "a 51k★ repository (owner/repo)"; "shared by an Autark
 * team" when it has no repository.
 */
export function sourceText(entry: Pick<CatalogRow, 'repo' | 'ghStars'>, size?: number): string {
  if (!entry.repo) return 'shared by an Autark team';
  const stars = `${starsText(entry.ghStars)}★`;
  if (size === undefined) return `a ${stars} repository (${entry.repo})`;
  return size > 1 ? `1 of ${size} skills in a ${stars} collection (${entry.repo})` : `the only skill in a ${stars} repository (${entry.repo})`;
}

/** The facts after a description: rating · source · licence · "has scripts"; `size`: how many entries its repository has. */
export function factsText(entry: Pick<CatalogRow, 'stars' | 'votes' | 'repo' | 'ghStars' | 'license' | 'files'>, size?: number): string {
  return [ratingText(entry), sourceText(entry, size), entry.license, scriptFiles(entry.files).length ? 'has scripts' : ''].filter(Boolean).join(' · ');
}

// ── When a find shows public skills at all (06.12.2026, review of 56 shown and 0 opened: the hits were noise – three skills
// sharing one word with a question about a person's address). Public skills come only when the query is about doing work: it
// carries a craft or task word – or, with no proper name in it and at least three ordinary words, when none of our own skills
// fits it. A query of proper names, ids and numbers ("Christina Vonblon", "Alex phone S23") gets none.

/** Words that say "how is this kind of work done": task verbs and craft nouns, as stems (≥ 4 letters also match a longer word). */
const WORK_STEMS = (
  // doing
  'writ wrote draft edit rewrit review proofread design redesign build creat develop planning test debug fix deploy releas publish ship launch signing notariz packag install configur setup migrat refactor optimi analy research translat summar record film shoot cut render animat produc compos market promot advertis sell pric pitch negotiat hire onboard interview schedul organi automat scrap crawl monitor audit secur harden backup restor clean convert export import train teach explain present outlin brainstorm prototyp validat verif measur track report document grow engag caption benchmark estimat forecast budget implement integrat scale localiz illustrat photograph coding program style format generat improv reduc structur prepar '
  // the things made
  + 'checklist template guide workflow process pipeline strategy campaign copywrit landing website webpage video reel thumbnail script screenplay story novel book chapter article blog newsletter logo brand ui ux api database sql installer deployment docker kubernetes contract proposal resume cv slide deck spreadsheet podcast music song audio image photo animation game prompt docs readme changelog dashboard chart seo crm onboarding invoice bookkeeping accounting tax legal funnel ad ads '
  // German: the same, for a person's own line the subconscious looks with
  + 'schreib entwurf entwerf bearbeit gestalt erstell bau prüf übersetz schneid veröffentlich analysier recherchier programmier einricht ausfüll verbesser formular vorlage anleitung kampagne webseite'
).split(' ').filter(Boolean).map((stem) => queryWords(stem)[0] ?? stem); // spelled as queryWords spells (ü → u)
const WORK_SET = new Set(WORK_STEMS);

/** Is this word a task or craft word ("designing" → design; a stem under 4 letters only as itself). */
const workWord = (word: string): boolean => WORK_SET.has(word) || WORK_STEMS.some((stem) => stem.length >= 4 && word.startsWith(stem));

/**
 * A proper name, id or number as typed: a digit or an id/mail/path character, or a capital letter – unless it is a task or craft
 * word ("Design a landing page", and German capitalises every noun: "das PDF-Formular").
 */
const nameLike = (raw: string, words: readonly string[]): boolean =>
  /[\d@_./\\:]/.test(raw) || (/^\p{Lu}/u.test(raw) && !words.some(workWord));

/** The shape of a query: whether it names work, its ordinary words (no filler, names, ids or numbers), whether it holds a name. */
export function queryShape(query: string): { work: boolean; plain: string[]; names: boolean } {
  const plain = new Set<string>();
  let work = false;
  let names = false;
  query.trim().split(/\s+/).filter(Boolean).forEach((raw) => {
    const words = queryWords(raw, 4);
    if (!words.length) return; // filler
    if (nameLike(raw, words)) { names = true; return; } // "Alex", "S23", "GitHub"
    if (words.some(workWord)) work = true;
    for (const word of words) plain.add(word);
  });
  return { work, plain: [...plain], names };
}

/** How many query words a skill must carry: at least half of them (and two, when there are two or more). */
const wordsNeeded = (count: number): number => Math.max(Math.min(2, count), Math.ceil(count / 2));

/** Does a text fit the query by the bar's measure (at least half of its words)? */
const fits = (words: readonly string[], text: string): boolean => words.length > 0 && matchedWords(words, text) >= wordsNeeded(words.length);

/** Whether a find shows public skills for this query, given the local candidates it found. */
export function wantsPublic(query: string, local: readonly Pick<Found, 'kind' | 'title' | 'description'>[] = []): boolean {
  const { work, plain, names } = queryShape(query);
  if (work) return true;
  if (names || plain.length < 3) return false;
  const words = queryWords(query);
  return !local.some((found) => (found.kind === 'main-skill' || found.kind === 'product-skill') && fits(words, `${found.title} ${found.description}`));
}

/** A repository's stars shared by its skills: stars ÷ √skills – a 51k★ collection of 500 counts like 2.3k★ for each (review 06.12.2026). */
export const skillStars = (ghStars: number, size = 1): number => ghStars / Math.sqrt(Math.max(1, size));
/** The stars a skill needs to come up in a find without ratings: its share of its repository's (skillStars). */
export const SKILL_STARS_BAR = 50;

/**
 * The bar (DESIGN C4, raised 06.12.2026): the skill's name carries two query words (one, for a one-word query), or name and
 * description carry at least half of them (and two, when there are two or more); and (≥ 3 raters gave it ≥ 3.5, or its share
 * of its repository's stars is ≥ 50 – before: the repository's ≥ 100, which 94 % of the catalogue passed –, or it is
 * OpenAutark's). `words` are the query's (rank.ts queryWords); `size` how many entries its repository has (unknown: one).
 */
export function passesBar(hit: Pick<CatalogHit, 'entry' | 'matched'>, words: readonly string[], size?: number): boolean {
  const { entry } = hit;
  if (!words.length) return false;
  const named = matchedWords(words, entry.name) >= Math.min(2, words.length);
  const average = averageRating({ ratingSum: entry.stars, places: entry.votes });
  const trusted = (entry.votes >= 3 && average !== null && average >= 3.5) || skillStars(entry.ghStars, size) >= SKILL_STARS_BAR || OWN_REPO.test(entry.repo);
  return (named || hit.matched >= wordsNeeded(words.length)) && trusted;
}

/** One skill once: the same name, or the same description, in another repository is a copy (the better ranked one stays). */
const copyKeys = (entry: Pick<CatalogRow, 'name' | 'description'>): string[] => [
  `n:${entry.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')}`,
  `d:${entry.description.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 160)}`,
];

/**
 * The fit a public skill needs to be shown (10.12.2026): before, any skill that passed the bar came up, and in 78 % of the searches
 * that showed one none fitted the job (3.4.62, 171 searches labelled). 0.5 kept 13 of the 16 that fitted; the three lost were long
 * queries, which library.find answers.
 */
export const PUBLIC_FIT = 0.5;

/**
 * Up to `max` skills of the catalogue that pass the bar for these words, each once, with the sizes of the repositories the search
 * met (a local read; nothing when it is empty). Among those that pass, the one that carries the query's telling words comes first
 * (06.12.2026): the weighed share of the query its name and description carry, plus the share its name carries when the name
 * carries two query words (one, for a one-word query) – a word's weight is how rare it is in the catalogue
 * (catalog.ts wordWeights), so "release checklist" in a name beats "app" and "write" in a long description; then the search's score.
 */
export function barHits(services: Pick<RuntimeServices, 'paths' | 'clock'>, words: string, max: number): { hits: CatalogHit[]; sizes: Map<string, number> } {
  const tokens = queryWords(words);
  const found = searchCatalog(services, words, { kind: 'skill', limit: POOL, wide: true }).hits;
  const sizes = repoSizes(services, found.map(({ entry }) => entry.repo));
  const passing = found.filter((hit) => passesBar(hit, tokens, sizes.get(hit.entry.repo)));
  if (!passing.length) return { hits: [], sizes };
  const weights = wordWeights(services, tokens);
  const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;
  const share = (text: string) => wordsCarried(tokens, text).reduce((sum, carried, index) => sum + (carried ? weights[index] : 0), 0) / total;
  const named = (name: string) => matchedWords(tokens, name) >= Math.min(2, tokens.length); // one shared word in a name is chance
  const fit = new Map(passing.map((hit) => [hit, share(`${hit.entry.name} ${hit.entry.description}`) + (named(hit.entry.name) ? share(hit.entry.name) : 0)]));
  const fitting = passing.filter((hit) => (fit.get(hit) ?? 0) >= PUBLIC_FIT);
  fitting.sort((a, b) => (fit.get(b) ?? 0) - (fit.get(a) ?? 0) || b.score - a.score);
  const seen = new Set<string>();
  const hits: CatalogHit[] = [];
  for (const hit of fitting) {
    if (hits.length >= max) break;
    const keys = copyKeys(hit.entry);
    if (keys.some((key) => seen.has(key))) continue;
    for (const key of keys) seen.add(key);
    hits.push(hit);
  }
  return { hits, sizes };
}

/**
 * Up to three catalogue hits that pass the bar, as candidates (no network) – only when the query is about doing work, or no own
 * skill among `local` fits it (wantsPublic).
 */
export function libraryCandidates(services: RuntimeServices, _caller: FindCaller, g: Pick<Gather, 'query' | 'kinds'>, local: readonly Found[] = []): Found[] {
  if (!g.kinds.has('public-skill')) return [];
  // a find never opens the catalogue for the first time (that starts a sync over the network): library.find does, or the
  // runtime's start (warmCatalog); until a file exists a find has nothing public to add
  if (!catalogIfOpen(services) && !catalogFileExists(services)) return [];
  if (!wantsPublic(g.query, local)) return [];
  const { hits, sizes } = barHits(services, g.query, PUBLIC_MAX);
  return hits.map(({ entry, score }) => ({
    id: `library:${entry.id}`, kind: 'public-skill' as const, authority: 'document' as const, title: entry.name, description: entry.description,
    route: entry.repo || 'public library', version: entryVersion(entry), score: Math.min(1, Number(score.toFixed(3))), why: 'public library',
    origin: `public library · ${factsText(entry, sizes.get(entry.repo))}`,
  }));
}

const clean = (text: string): string => stripInvisible(text).text;
const sourceOf = (entry: CatalogRow): string => [entry.author, entry.license].filter(Boolean).join(', ') || entry.repo || entry.id;

/** An opened entry as text for an agent: the stranger marker, the scripts sentence, its facts, then its text and notes. */
export function entryText(entry: CatalogRow, skill: { text: string; removed: number }, notes: readonly LibraryNote[], size?: number): string {
  const scripts = scriptFiles(entry.files);
  const where = entry.repo ? `Source: https://github.com/${entry.repo}/tree/${entry.commit}${entry.path ? `/${entry.path}` : ''}. ` : '';
  return [
    externalMarker({ kind: 'library', source: sourceOf(entry) }),
    ...(scripts.length ? [scriptsSentence(scripts.length)] : []),
    `# ${clean(entry.name)} (${entry.kind}, ${ratingText(entry)}, ${entry.uses} uses${entry.updated ? `, ${entry.updated}` : ''})`,
    ...(entry.repo ? [`From ${sourceText(entry, size)}.`] : []),
    ...(skill.removed ? ['Hidden characters were removed from it.'] : []),
    clean(entry.description),
    parseFrontMatter(skill.text).body.trim(),
    ...(entry.files.length ? [`Files beside it: ${entry.files.join(', ')}`] : []),
    ...(notes.length ? ['What those who used it wrote:', ...notes.map((note) => `- ★${note.stars}${note.day ? ` ${note.day}` : ''}: ${clean(note.note)}`)] : []),
    `${where}To keep it as my own: skills.save with from: "${entry.id}" (documents come along; scripts only with scripts: true). After using it: library.rate.`,
  ].join('\n\n');
}

/**
 * One entry of the catalogue opened (throws its reason in words): its SKILL.md at the pinned commit, or with `file` one file the
 * index lists beside it (a script is read before it is kept or run). Hidden characters never reach the text.
 */
export async function readEntry(services: RuntimeServices, id: string, file?: string): Promise<{ entry: CatalogRow; text: string }> {
  const entry = await catalogEntry(services, id);
  if (!entry) throw new Error(`No entry "${id}" in the public library.`);
  if (file === undefined) return { entry, text: entryText(entry, await readSkill(entry), await readNotes(entry), repoSizes(services, [entry.repo]).get(entry.repo)) };
  if (!entry.files.includes(file)) throw new Error(`Entry ${entry.id} has no file "${file}". Files beside it: ${entry.files.join(', ') || 'none'}.`);
  return { entry, text: [externalMarker({ kind: 'library', source: sourceOf(entry) }), `# ${file} (beside ${entry.name}, ${entry.id})`, clean(await readText(entry, file))].join('\n\n') };
}

/** knowledge.open of `library:<id>`: the entry from GitHub, paged like the others; it counts as used by this agent. */
export async function openLibrary(services: RuntimeServices, caller: FindCaller, id: string, input: OpenInput): Promise<Opened> {
  let opened: { entry: CatalogRow; text: string };
  try { opened = await readEntry(services, id); } catch (error) {
    throw new WorkforceError('not_found', (error as Error).message || GONE);
  }
  const { entry, text } = opened;
  if (caller.agent) markUsed(services, caller.agent.id, entry.id);
  const pages = pagesOf(text);
  const page = Math.min(Math.max(1, input.page ?? 1), pages.length);
  const shown = pages[page - 1];
  const version = entryVersion(entry);
  const candidate: Found = {
    id: `library:${entry.id}`, kind: 'public-skill', authority: 'document', title: entry.name, description: entry.description, route: entry.repo || 'public library',
    version, score: 1, why: 'opened', origin: 'public library', lines: { from: shown.firstLine, to: shown.lastLine },
  };
  const seen = input.version;
  return { candidate, text: shown.text, page, pages: pages.length, ...(seen && seen !== version ? { changed: `changed since I found it (version ${seen} → ${version})` } : {}) };
}
