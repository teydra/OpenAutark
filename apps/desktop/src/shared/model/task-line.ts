// The line rule of every task input, pure (owner 20.11.2026: "morgen … dass am Freitag" must not be read as Friday; owner
// 29.11.2026: whatever a person sends as a task – the Tasks page's line, the PC's floating to-do button, the Android bubble
// – goes through ONE door, tasks.addLine, which runs this rule): the time phrases findTimes marks in the typed text, and
// which one becomes the to-do's time – a single phrase with a clock time is used at once (its × drops it); a day alone
// ("Freitag", "morgen") or two or more phrases are offered: one click uses one, else the assistant decides when it sorts
// the line. What a send makes of the text: one to-do per non-empty line (typed or pasted; dictation stays one line and the
// assistant splits it), each title without the used phrase when it stands in that line, its time there; a click into a
// calendar slot gives every line the slot's time instead (the used phrase still leaves its title). A day without a time is
// that day's start without minutes (shared/model/day-settings.ts isDayOnly); a clock time at 00:00 carries minutes, so it
// stays a time.
// Einfach-Runde 29.11.2026: one task door (tasks.addLine) – this rule moved here from ui/tasks/input-model.ts so the
// runtime runs it for every input.
// Owns: that rule (phrase choice, the used phrase, the line's to-dos). Never: finds times itself (shared/text/when.ts),
// the DOM, rpc, a timer or a clock (`now` comes in).

import { DEFAULT_MINUTES } from './calendar.ts';
import { isDayOnly } from './day-settings.ts';
import { findTimes, stripTime, type TimePhrase } from '../text/when.ts';

/** A phrase with its key across keystrokes (spans move while typing; its words do not): the words lowercased, and "#2", "#3"
 *  for the same words again further on ("Call 9 Uhr" / "Shop 9 Uhr": "9 uhr", "9 uhr#2"). */
export interface KeyedPhrase extends TimePhrase { key: string }

/** What the person did with the phrases: the one they picked, and the ones they dropped with ×. */
export interface PhraseChoice { picked: string | null; dropped: ReadonlySet<string> }

export const NO_CHOICE: PhraseChoice = { picked: null, dropped: new Set() };

/** The time phrases of the text, found in each task line alone (a phrase never crosses a line), offsets in the whole text. */
export function timesOf(text: string, now: number, zone?: string): KeyedPhrase[] {
  const seen = new Map<string, number>();
  return linesOf(text).flatMap(({ line, start }) => findTimes(line, now, zone).map((phrase) => {
    const words = phrase.text.trim().toLowerCase();
    const n = (seen.get(words) ?? 0) + 1;
    seen.set(words, n);
    return { ...phrase, start: phrase.start + start, end: phrase.end + start, key: n === 1 ? words : `${words}#${n}` };
  }));
}

/** The phrase that gives the to-do its time: the picked one, else the only one when it names a clock time and was not dropped. */
export function usedPhrase(phrases: readonly KeyedPhrase[], choice: PhraseChoice): KeyedPhrase | undefined {
  if (choice.picked !== null) return phrases.find((phrase) => phrase.key === choice.picked);
  const only = phrases.length === 1 ? phrases[0] : undefined;
  return only && !only.allDay && !choice.dropped.has(only.key) ? only : undefined;
}

/** Picking a phrase uses it (and takes back an earlier ×); × on the used one drops it. */
export function pick(choice: PhraseChoice, phrase: KeyedPhrase): PhraseChoice {
  const dropped = new Set(choice.dropped);
  dropped.delete(phrase.key);
  return { picked: phrase.key, dropped };
}

export function drop(choice: PhraseChoice, phrase: KeyedPhrase): PhraseChoice {
  return { picked: choice.picked === phrase.key ? null : choice.picked, dropped: new Set([...choice.dropped, phrase.key]) };
}

/** The time a phrase gives a to-do (`zone`: the person's): a day alone without minutes, a clock time at 00:00 with them. */
export function phraseTime(phrase: TimePhrase, zone?: string): { at: number; minutes?: number } {
  return !phrase.allDay && isDayOnly({ at: phrase.at }, zone) ? { at: phrase.at, minutes: DEFAULT_MINUTES } : { at: phrase.at };
}

export interface LineTodo { title: string; at?: number; minutes?: number }

/** The non-empty lines of the text with where each starts in it. */
export function linesOf(text: string): Array<{ line: string; start: number }> {
  const out: Array<{ line: string; start: number }> = [];
  let start = 0;
  for (const part of text.split('\n')) {
    const line = part.endsWith('\r') ? part.slice(0, -1) : part;
    if (line.trim()) out.push({ line, start });
    start += part.length + 1;
  }
  return out;
}

/** The to-dos a send (or a slot click at `slotAt`) makes of the text – one per non-empty line; empty for an empty text. */
export function lineTodos(text: string, used: TimePhrase | undefined, slotAt?: number, zone?: string): LineTodo[] {
  return linesOf(text).map(({ line, start }) => {
    const here = used && used.start >= start && used.end <= start + line.length ? used : undefined;
    const title = (here ? stripTime(line, { start: here.start - start, end: here.end - start }) : '') || line.trim();
    if (slotAt !== undefined) return { title, at: slotAt, minutes: DEFAULT_MINUTES };
    return here ? { title, ...phraseTime(here, zone) } : { title };
  });
}

/** The whole rule in one call: the times in the text (person's `zone`, at `now`), the used one by `choice`, the to-dos. */
export function lineTodosOf(text: string, now: number, zone: string | undefined, choice: PhraseChoice = NO_CHOICE, slotAt?: number): LineTodo[] {
  return lineTodos(text, usedPhrase(timesOf(text, now, zone), choice), slotAt, zone);
}
