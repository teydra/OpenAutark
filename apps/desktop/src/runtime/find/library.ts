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

import type { RuntimeServices } from '../contracts.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { entryVersion, scriptFiles, type CatalogRow, type LibraryNote } from '../../shared/model/library.ts';
import { externalMarker, scriptsSentence, stripInvisible } from '../../shared/text/external.ts';
import { catalogEntry, catalogFileExists, catalogIfOpen, searchCatalog, type CatalogHit } from '../library/catalog.ts';
import { averageRating } from '../library/rank.ts';
import { readNotes, readSkill, readText } from '../library/hub.ts';
import { markUsed } from '../library/used.ts';
import { parseFrontMatter } from '../skills/frontmatter.ts';
import type { FindCaller, Found, Gather } from './candidates.ts';
import { GONE, pagesOf, type OpenInput, type Opened } from './open.ts';

export const PUBLIC_MAX = 3;
const POOL = 30;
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

/** "GitHub ★12k anthropics/skills", or "shared by an Autark team" when it has no repository. */
export function sourceText(entry: Pick<CatalogRow, 'repo' | 'ghStars'>): string {
  return entry.repo ? `GitHub ★${starsText(entry.ghStars)} ${entry.repo}` : 'shared by an Autark team';
}

/** The facts after a description: rating · source · licence · "has scripts". */
export function factsText(entry: Pick<CatalogRow, 'stars' | 'votes' | 'repo' | 'ghStars' | 'license' | 'files'>): string {
  return [ratingText(entry), sourceText(entry), entry.license, scriptFiles(entry.files).length ? 'has scripts' : ''].filter(Boolean).join(' · ');
}

/** The bar (DESIGN C4): at least two different query words match, and (≥ 3 raters gave it ≥ 3.5, or its repository has ≥ 100 stars, or it is OpenAutark's). */
export function passesBar(hit: Pick<CatalogHit, 'entry' | 'matched'>): boolean {
  const { entry } = hit;
  const average = averageRating({ ratingSum: entry.stars, places: entry.votes });
  return hit.matched >= 2 && ((entry.votes >= 3 && average !== null && average >= 3.5) || entry.ghStars >= 100 || OWN_REPO.test(entry.repo));
}

/** Up to `max` skills of the catalogue that pass the bar for these words (a local read; nothing when it is empty). */
export function barHits(services: Pick<RuntimeServices, 'paths' | 'clock'>, words: string, max: number): CatalogHit[] {
  return searchCatalog(services, words, { kind: 'skill', limit: POOL }).hits.filter(passesBar).slice(0, max);
}

/** Up to three catalogue hits that pass the bar, as candidates (no network). */
export function libraryCandidates(services: RuntimeServices, _caller: FindCaller, g: Pick<Gather, 'query' | 'kinds'>): Found[] {
  if (!g.kinds.has('public-skill')) return [];
  // a find never opens the catalogue for the first time (that starts a sync over the network): library.find does, or the
  // runtime's start (warmCatalog); until a file exists a find has nothing public to add
  if (!catalogIfOpen(services) && !catalogFileExists(services)) return [];
  return barHits(services, g.query, PUBLIC_MAX).map(({ entry, score }) => ({
    id: `library:${entry.id}`, kind: 'public-skill' as const, authority: 'document' as const, title: entry.name, description: entry.description,
    route: entry.repo || 'public library', version: entryVersion(entry), score: Math.min(1, Number(score.toFixed(3))), why: 'public library',
    origin: `public library · ${factsText(entry)}`,
  }));
}

const clean = (text: string): string => stripInvisible(text).text;
const sourceOf = (entry: CatalogRow): string => [entry.author, entry.license].filter(Boolean).join(', ') || entry.repo || entry.id;

/** An opened entry as text for an agent: the stranger marker, the scripts sentence, its facts, then its text and notes. */
export function entryText(entry: CatalogRow, skill: { text: string; removed: number }, notes: readonly LibraryNote[]): string {
  const scripts = scriptFiles(entry.files);
  const where = entry.repo ? `Source: https://github.com/${entry.repo}/tree/${entry.commit}${entry.path ? `/${entry.path}` : ''}. ` : '';
  return [
    externalMarker({ kind: 'library', source: sourceOf(entry) }),
    ...(scripts.length ? [scriptsSentence(scripts.length)] : []),
    `# ${clean(entry.name)} (${entry.kind}, ${ratingText(entry)}, ${entry.uses} uses${entry.updated ? `, ${entry.updated}` : ''})`,
    ...(entry.repo ? [sourceText(entry)] : []),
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
  if (file === undefined) return { entry, text: entryText(entry, await readSkill(entry), await readNotes(entry)) };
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
