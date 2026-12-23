// 6.1.14: what a command wrote may stop in the middle of a stored value: a program writes to a pipe in blocks and keeps the rest
// to itself. The redactor (redact.ts) knows whole values only, so before such an end is shown it is asked whether a value begins there.
// Compared without case and grouping and across lines, so also a value a program wraps or groups is found; rather one hit too many.
// Owns: that comparison. Never: which values there are (redact.ts), or what is shown instead (tools/builtin/shell-output.ts).

import { looseKey } from '../../shared/secrets/secret-places.ts';

/** Fewer characters than this say nothing: nearly every text ends in the first letter or two of some value. */
const LEAST = 3;
/** A value as it is compared: one entry per kept character, so an index of a text's end leads back to the text. */
const fold = (char: string): string => { const lower = char.toLowerCase(); return looseKey(lower.length === char.length ? lower : char); };
const folded = (value: string): string => { let out = ''; for (const char of value.split('')) out += fold(char); return out; };
/** Of a short value half is enough. */
const least = (length: number): number => Math.min(LEAST, Math.ceil(length / 2));

/** The longest end of `text` that `value` begins with, `value` itself not counted (Knuth, Morris, Pratt: no step back in the text). */
function overlap(text: string, value: string): number {
  if (!value.includes(text[text.length - 1])) return 0;
  const back = new Int32Array(value.length);
  for (let i = 1, k = 0; i < value.length; i++) {
    while (k > 0 && value[i] !== value[k]) k = back[k - 1];
    if (value[i] === value[k]) k++;
    back[i] = k;
  }
  let k = 0;
  for (let i = Math.max(0, text.length - value.length + 1); i < text.length; i++) {
    while (k > 0 && text[i] !== value[k]) k = back[k - 1];
    if (text[i] === value[k]) k++;
  }
  return k;
}

/** Without the marks at its end that stand for a letter cut in two between its bytes: they belong to no value. */
function wholeLetters(text: string): string {
  let end = text.length;
  while (text[end - 1] === '\ufffd') end--;
  return text.slice(0, end);
}

/** How many characters at the end of `output` may be the start of one of `values` whose rest is still to come; 0: none. */
export function unfinishedEnd(output: string, values: Iterable<string>): number {
  const text = wholeLetters(output);
  if (!text) return 0;
  const known = new Map<string, Set<string>>(); // folded → as written, where that ends in a separator
  let most = 0;
  for (const value of values) {
    const key = folded(value);
    if (!key) continue;
    const ends = known.get(key) ?? known.set(key, new Set()).get(key)!;
    if (!fold(value[value.length - 1])) ends.add(value);
    most = Math.max(most, key.length);
  }
  const chars: string[] = []; // the text's end, folded, last character first
  const at: number[] = []; // where each stands in the text
  for (let i = text.length - 1; i >= 0 && chars.length < most - 1; i--) {
    const char = fold(text[i]);
    if (char) { chars.push(char); at.push(i); }
  }
  const end = chars.reverse().join('');
  let held = 0;
  for (const [key, ends] of known) {
    const length = end ? overlap(end, key) : 0;
    if (length >= least(key.length)) held = Math.max(held, text.length - at[length - 1]);
    // All but its last separators, "a.b.c.d." without the last dot: folded that is the whole value.
    for (const value of ends) {
      for (let k = value.length - 1; k > 0 && !fold(value[k]); k--) if (text.endsWith(value.slice(0, k))) held = Math.max(held, k);
    }
  }
  return held && held + output.length - text.length;
}
