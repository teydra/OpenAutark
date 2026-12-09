// Owns: what an address condition matches (browser.wait, `waitFor.url`, the side browser's wait). Never: parses or opens a URL.
// Matching runs synchronously, so a timeout or a stop cannot interrupt it: no regex (a `*` pattern would backtrack), a
// two-pointer wildcard walk instead, and a longest pattern and address it will look at.

import { WorkforceError } from '../errors.ts';

export const URL_PATTERN_MAX = 2048;
export const URL_MAX = 8192;

/** An address pattern: with * a whole-address pattern, otherwise a part of the address (both case-insensitive). */
export function urlMatcher(pattern: string): (url: string) => boolean {
  if (pattern.length > URL_PATTERN_MAX) throw new WorkforceError('bad_request', `An address pattern is at most ${URL_PATTERN_MAX} characters; this one has ${pattern.length}.`);
  const low = pattern.toLowerCase();
  if (!low.includes('*')) return (url) => url.toLowerCase().includes(low);
  return (url) => url.length <= URL_MAX && wildcard(low, url.toLowerCase()); // an address longer than URL_MAX is not matched by a * pattern
}

/** `*` = any characters, everything else itself; one pass with a single backtrack point, so at most pattern × text steps. */
function wildcard(pattern: string, text: string): boolean {
  let p = 0, t = 0, star = -1, mark = 0;
  while (t < text.length) {
    if (pattern[p] === '*') { star = p++; mark = t; }
    else if (p < pattern.length && pattern[p] === text[t]) { p++; t++; }
    else if (star >= 0) { p = star + 1; t = ++mark; }
    else return false;
  }
  while (pattern[p] === '*') p++;
  return p === pattern.length;
}
