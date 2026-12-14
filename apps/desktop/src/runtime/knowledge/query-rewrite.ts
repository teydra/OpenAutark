// Ids in a text: the letter-and-digit tokens a search or a mention check must match as a whole.
// Owns: that rule. Never: calls a model or stores a text.

import { foldText } from './normalize.ts';

/** Tokens that look like identifiers: letters and digits mixed, or long digit runs, as typed. */
export function idTokens(text: string): string[] {
  const out = new Set<string>();
  for (const match of text.matchAll(/[A-Za-z0-9][A-Za-z0-9_.:/#-]*[A-Za-z0-9]/g)) {
    const value = match[0];
    const mixed = /\d/.test(value) && /[A-Za-z]/.test(value) && value.length >= 4;
    if (mixed || /^\d{5,}$/.test(value) || (/[-_.:/#]/.test(value) && /\d/.test(value) && value.length >= 5)) out.add(value);
  }
  return [...out].slice(0, 4);
}

/** Does `text` contain one of the query's IDs as the same word sequence ("INV-2024-0042" ~ "inv 2024 0042")? */
export function exactId(ids: readonly string[], text: string): boolean {
  if (!ids.length) return false;
  const words = ` ${foldText(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')} `;
  return ids.some((id) => words.includes(` ${foldText(id).split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')} `));
}
