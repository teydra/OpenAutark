// The overview of a to-do: the few words the Tasks list shows under its title (22.12.2026, 2.1.103, owner: "ein Teil der
// ersten Nachricht ist praktisch auch eine Übersicht … und dann kann sie noch was Weiteres schreiben, das ist nur im Chat
// sichtbar"). Its mark is the blank line an agent writes anyway: the notes' first paragraph is the overview, the rest stands
// only in the chat. Notes written before that order give their first real paragraph; a to-do without notes shows its title alone.
// Owns: which words those are and how long. Never: the notes themselves, or a second copy of them on the task.

import { askContext } from '../../shared/model/ask-view.ts';
import type { Task } from '../../shared/model/tasks.ts';
import { plainPreview } from '../lib/format.ts';

const MAX = 200;

/** Nothing said yet: a heading alone, a greeting ("Hi Anna,"), the title once more. */
const empty = (paragraph: string, words: string, title: string): boolean =>
  !words || /^\s*#{1,6}\s[^\n]*$/.test(paragraph) || (words.endsWith(',') && words.length < 40) || words === title.trim();

/** Ends at a sentence where one closes late enough, else at a word. */
function short(words: string): string {
  if (words.length <= MAX) return words;
  const cut = words.slice(0, MAX);
  const sentence = Math.max(...['. ', '! ', '? '].map((end) => cut.lastIndexOf(end)));
  return sentence >= MAX / 3 ? cut.slice(0, sentence + 1) : `${cut.slice(0, cut.lastIndexOf(' ')).replace(/[,;:–-]$/, '')}…`;
}

/** What an agent waits for, as its row says it to the person: the line without their own name before the colon. */
export function waitText(why: string, person: string): string {
  const words = plainPreview(why, Infinity);
  const [head, name] = [/^([^:–]{1,60}?)\s*[:–]\s*(?=\S)/.exec(words), person.trim().toLowerCase()];
  const said = head && [name, name.split(/\s+/)[0]].includes(head[1]!.trim().toLowerCase()) ? words.slice(head[0].length) : words;
  return short(said.charAt(0).toUpperCase() + said.slice(1));
}

export function overviewOf(task: Pick<Task, 'title' | 'notes' | 'widget'>): string {
  for (const paragraph of askContext(task).split(/\r?\n[ \t]*\r?\n/)) {
    const words = plainPreview(paragraph, Infinity);
    if (!empty(paragraph.trim(), words, task.title)) return short(words);
  }
  return '';
}
