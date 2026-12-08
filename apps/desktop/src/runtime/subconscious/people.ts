// The mind's notes about people (company/people, 08.12.2026): one note per person, many facts, their name as its title.
// A person's note is found by that name alone – likeness of words would mix up two colleagues of one firm –, and the mind, which
// read only its first words, never rewrites it: what it does not hold yet comes below as a dated line.
// Owns: the folder, finding a person's note and adding to it. Never: replaces or removes what a person's note says.

import type { RuntimeServices } from '../contracts.ts';
import { profileZone } from '../context/time.ts';
import { dayText } from '../knowledge/age.ts';
import { slugOf } from '../knowledge/memory-tree.ts';
import { foldText } from '../knowledge/normalize.ts';
import { notesOf } from '../tools/builtin/memory.ts';
import { safe } from './mind-opening.ts';

export const PEOPLE = 'company/people';

/** The note of the person this title names. */
export async function personNote(services: RuntimeServices, name: string): Promise<string | undefined> {
  const key = foldText(name);
  const listed = (await notesOf(services, PEOPLE)).find((item) => foldText(item.title) === key);
  if (listed) return listed.id;
  // the list holds the company's newest entries only: an older person's file still lies under their name
  const file = `${PEOPLE}/${slugOf(name)}.md`;
  const old = safe(() => services.knowledge.memoryRead(file), undefined);
  return old && foldText(old.title) === key ? file : undefined;
}

/**
 * Where a text is cut into sentences: at a line break, and after . ! ? – not after a title, a short abbreviation or the number
 * of a day ("Dr. Weber", "z. B.", "am 3. Mai"), where a cut would leave half a sentence.
 */
const SENTENCE_END = /\n+|(?<=[.!?])(?<!(?:^|[\s(])(?:\p{L}{1,3}|\d{1,2}|Prof|Dipl|geb|inkl)\.|\.\p{L}\.)[ \t]+/u;
/** What an added line begins with: its day and source. */
const DATED = /^\d{4}-\d{2}-\d{2}, \S+: /;

const sentencesOf = (text: string): string[] => text.split(SENTENCE_END).map((one) => one.trim()).filter(Boolean);
/** A sentence as it is compared: without a list mark, the day and source in front and the closing mark. */
const sayingOf = (sentence: string): string => foldText(sentence.replace(/^[-*•]\s+/, '').replace(DATED, '')).replace(/[.!?;,]+$/, '');

/**
 * What an update of the note at `path` writes. A person's note keeps its title, text and source, and the sentences it does not
 * hold yet come below, dated (08.12.2026, live: a switchboard number replaced the note's text) – null when it holds them all.
 * Nothing for any other note: the answer rewrites it.
 */
export function addedToPerson(services: RuntimeServices, path: string, text: string, source: string): { title?: string; text?: string; source?: string } | null {
  const old = safe(() => services.knowledge.memoryRead(path), undefined);
  if (!old?.path.startsWith(`${PEOPLE}/`)) return {};
  const held = new Set(sentencesOf(old.text).map(sayingOf));
  const added = sentencesOf(text).filter((one) => {
    const saying = sayingOf(one);
    if (!saying || held.has(saying)) return false;
    held.add(saying);
    return true;
  });
  if (!added.length) return null;
  const day = dayText(services.clock.now(), profileZone(services));
  return { title: old.title, text: `${old.text}\n\n${day}, ${source}: ${added.join('\n')}`, source: old.source ?? source };
}
