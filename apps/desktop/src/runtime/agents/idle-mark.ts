// The idle mark in an agent's text (04.12.2026, DESIGN B1): `<idle/>` ends a turn with nothing left to do and is never shown.
// Owns: finding the mark outside code and taking it out of a text. Never: decides what an idle turn does.

import { quotedTags } from './chat-quoted.ts';

/** The idle marks of `text` (`<idle/>`, `<idle>`, `<idle />`, `<idle></idle>`) outside code. */
const IDLE = /<idle\s*\/?>(?:\s*<\/idle>)?/gi;
export const idleMarks = (text: string, quoted: ReadonlySet<number>): Array<{ at: number; length: number }> =>
  [...text.matchAll(IDLE)].filter((match) => !quoted.has(match.index ?? 0)).map((match) => ({ at: match.index ?? 0, length: match[0].length }));

const GONE = '\u0000';

/** `text[from, to)` with each of `marks` in it replaced by GONE – tidy() then takes the marks out line by line. */
export function markedAt(text: string, marks: ReadonlyArray<{ at: number; length: number }>, from = 0, to = text.length): string {
  let out = '';
  let at = from;
  for (const mark of marks) {
    if (mark.at < at || mark.at + mark.length > to) continue;
    out += text.slice(at, mark.at) + GONE;
    at = mark.at + mark.length;
  }
  return out + text.slice(at, to);
}

/** A text with GONE where marks were: a line the mark leaves empty goes, one with words keeps them without the space at its end. */
export function tidy(text: string): { text: string; idle: boolean } {
  if (!text.includes(GONE)) return { text, idle: false };
  const kept = text.split('\n').flatMap((line) => {
    if (!line.includes(GONE)) return [line];
    const bare = line.split(GONE).join('');
    return bare.trim() ? [bare.trimEnd()] : [];
  });
  return { text: kept.join('\n').trimEnd(), idle: true }; // the blank line before the mark goes with it
}

/** `text` without its idle marks (outside fences and inline code) and whether one was there; unchanged when none. */
export function stripIdle(text: string): { text: string; idle: boolean } {
  if (!/<idle/i.test(text)) return { text, idle: false };
  const marks = idleMarks(text, quotedTags(text).at);
  return marks.length ? tidy(markedAt(text, marks)) : { text, idle: false };
}
