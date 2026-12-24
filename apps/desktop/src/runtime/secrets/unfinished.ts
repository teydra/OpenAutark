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

/** The values as an end is compared with them: folded → as written, where that ends in a separator. */
export type Known = ReadonlyMap<string, ReadonlySet<string>>;
/** Made once for many ends: a command's log asks at each piece of its output (6.1.22). */
export function known(values: Iterable<string>): Known {
  const all = new Map<string, Set<string>>();
  for (const value of values) {
    const key = folded(value);
    if (!key) continue;
    const ends = all.get(key) ?? all.set(key, new Set()).get(key)!;
    if (!fold(value[value.length - 1])) ends.add(value);
  }
  return all;
}

/** How many characters at the end of `output` may be the start of one of `values` whose rest is still to come; 0: none. */
export function unfinishedEnd(output: string, values: Known): number {
  const text = wholeLetters(output);
  if (!text) return 0;
  const chars: string[] = []; // the text's end, folded, last character first
  const at: number[] = []; // where each stands in the text
  let next = text.length - 1;
  const reach = (count: number): string => {
    for (; next >= 0 && chars.length < count; next--) {
      const char = fold(text[next]);
      if (char) { chars.push(char); at.push(next); }
    }
    return chars.slice(0, count).reverse().join('');
  };
  const last = reach(LEAST);
  let held = 0;
  for (const [key, ends] of values) {
    const few = least(key.length);
    // An end this value begins with has its last characters in it: that alone rules out nearly every value, however long.
    if (last.length >= few && key.includes(last.slice(-few))) {
      const length = overlap(reach(key.length - 1), key);
      if (length >= few) held = Math.max(held, text.length - at[length - 1]);
    }
    // All but its last separators, "a.b.c.d." without the last dot: folded that is the whole value.
    for (const value of ends) {
      for (let k = value.length - 1; k > 0 && !fold(value[k]); k--) if (text.endsWith(value.slice(0, k))) held = Math.max(held, k);
    }
  }
  return held && held + output.length - text.length;
}
