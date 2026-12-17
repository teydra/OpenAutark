// Where a search query's words occur in a text (lib/mark.tsx draws them): case-insensitive, words of
// two or more characters, overlapping hits merged, in text order. A query word that starts a word of
// the text is marked only there ("la" marks "Launch plan" once, not also inside "plan"); one found
// only inside words is marked where it is.
// Owns: the ranges. Never: markup.

// A combining mark continues the word it sits on ("Cafe\u0301plan" has no word start before "plan").
const WORD_CHAR = /[\p{L}\p{N}\p{M}]/u;

/** [start, end) ranges of the query's words in `text`, merged and sorted. */
export function markRanges(text: string, query: string): Array<[number, number]> {
  const words = [...new Set(query.toLowerCase().split(/\s+/).filter((word) => word.length >= 2))];
  if (!words.length || !text) return [];
  // Lowercasing can change a character's length ("İ" becomes two units): fold character by character and
  // remember, per folded unit, where its original character starts and ends, so a hit marks the real word.
  let lower = '';
  const from: number[] = [];
  const to: number[] = [];
  for (let at = 0; at < text.length; ) {
    const char = String.fromCodePoint(text.codePointAt(at)!);
    const folded = char.toLowerCase();
    for (let i = 0; i < folded.length; i++) { from.push(at); to.push(at + char.length); }
    lower += folded;
    at += char.length;
  }
  const found: Array<[number, number]> = [];
  for (const word of words) {
    const all: Array<[number, number]> = [];
    for (let at = lower.indexOf(word); at !== -1; at = lower.indexOf(word, at + word.length)) all.push([from[at], to[at + word.length - 1]]);
    const starts = all.filter(([at]) => at === 0 || !WORD_CHAR.test(text[at - 1]));
    found.push(...(starts.length ? starts : all));
  }
  found.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: Array<[number, number]> = [];
  for (const range of found) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([range[0], range[1]]);
  }
  return merged;
}
