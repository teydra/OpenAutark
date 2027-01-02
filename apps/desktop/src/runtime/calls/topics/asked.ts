// A cheap sign that somebody in a room may be asking for a colleague right now: a name that is not in the room, or words people ask
// with. It decides only how soon the one small model call comes (offers.ts) and who is surely on its list. Whether anybody was
// really asked for, the model says. A language without words here still gets its answer, with the next regular look.
// Owns: reading that sign. Never: a model, an offer or a seat.

const words = (text: string): string[] => text.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

const START = '(?<![\\p{L}\\p{N}])', END = '(?![\\p{L}\\p{N}])';
const NEAR = '[^.?!]{1,60}?';
const ASKS = new RegExp(START + '(?:' + [
  // English
  'invit(?:e|ing)', '(?:some|any)(?:one|body)', 'who (?:can|could|knows|would)', `(?:bring|get|pull|call|add)${NEAR}(?:in|on|over|here)`,
  `(?:join|hop|come|jump)(?: on| in)? (?:us|in|on|this|the)`,
  // German
  'einladen', `lad(?:e|et|en)?${NEAR}ein`, 'jemand(?:en|em)?', 'irgendwer', 'irgendjemand(?:en|em)?', 'wer (?:kann|könnte|weiß|kennt|würde)',
  `(?:hol|komm|nehm|nimm|schalt|ruf|frag)\\p{L}*${NEAR}(?:dazu|hinzu|rein|herein|her|ran)`,
  '(?:dazu|hinzu|rein|herein|her|ran)(?:zu)?(?:hol|komm|nehm|schalt|ruf)\\p{L}*',
  // the app itself
  'autark',
].join('|') + ')' + END, 'iu');

/** Whose name is said. Every part of a name counts, except the short ones that are also words. */
export function named<C extends { name: string }>(text: string, people: readonly C[]): C[] {
  const said = new Set(words(text));
  return people.filter((one) => words(one.name).some((part) => part.length > 2 && said.has(part)));
}

export function mayAsk(text: string, outside: ReadonlyArray<{ name: string }>): boolean {
  return ASKS.test(text.normalize('NFC')) || named(text, outside).length > 0;
}
