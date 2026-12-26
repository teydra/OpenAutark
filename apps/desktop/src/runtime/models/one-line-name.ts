// One line out of a name somebody else gives: a provider's server for its models, a plugin for its provider. Such a name stands in
// the pickers, in Settings and in the text every agent reads, so it keeps to its line and shows whole what it is.
// Owns: that line, and which signs nobody sees. Never: which models or providers count (catalog-merge.ts,
// plugins/provider-offer.ts), or a text of several lines (shared/text/plugin-label.ts).

/** Control, direction and other signs that take no room, and the blank ones that are no white space. */
export const UNSEEN = /[\p{C}\p{Default_Ignorable_Code_Point}\u2800]/u;
const EVERY_UNSEEN = new RegExp(UNSEEN.source, 'gu');
/** Read of a text before anything runs over it. */
const TEXT_READ = 1000;

/** At most `most` characters, never half of one. */
export const cutText = (text: string, most: number): string => text.slice(0, most).replace(/[\uD800-\uDBFF]$/, '').trimEnd();

/** One line without unseen signs; "<" and ">" go, because Autark puts its own words to an agent between them. '' = nothing to see. */
export function oneLineName(text: unknown, most: number): string {
  if (typeof text !== 'string') return '';
  const spaced = text.slice(0, TEXT_READ).replace(/[\s\u0085\u2800]+/g, ' ').replace(EVERY_UNSEEN, '');
  return cutText(spaced.replace(/[<>]/g, ' ').replace(/ {2,}/g, ' ').trim(), most);
}

/** An id that would show as another one than it is. A space may stand in it: a local server names a model after its file. */
export const unclearId = (id: string): boolean => UNSEEN.test(id) || /[<>\u2028\u2029]/.test(id);
