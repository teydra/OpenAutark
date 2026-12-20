// An entry of the public library as an agent reads it: the short facts of a catalogue row, and the text of an opened entry or one of
// the files beside it (knowledge.find with public / knowledge.open library:<id>). Opening reads the entry's SKILL.md at the commit the index pinned
// (hub.ts readSkill: the hash must match, hidden characters go), says it is a stranger's text and names its scripts.
// Owns: that wording. Never: writes anything or turns a stranger's text into an instruction.

import type { RuntimeServices } from '../contracts.ts';
import { scriptFiles, type CatalogRow, type LibraryNote } from '../../shared/model/library.ts';
import { externalMarker, scriptsSentence, stripInvisible } from '../../shared/text/external.ts';
import { catalogEntry, repoSizes } from './catalog.ts';
import { averageRating } from './rank.ts';
import { readNotes, readSkill, readText } from './hub.ts';
import { parseFrontMatter } from '../skills/frontmatter.ts';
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
