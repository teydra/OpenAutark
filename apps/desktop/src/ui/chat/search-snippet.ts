// The text of a message hit in the chat list's search (ChatList.tsx): the message as written
// (plainPreview), cut so the first searched word sits near the start of the two lines the hit shows –
// a long message shows where it matched, not its opening. Without a visible match (the runtime folds
// accents and matches word starts) the runtime's own snippet is used; a hit that is only code (no visible\n// text at all) shows that code's own words rather than a blank.
// Owns: the window. Never: what matches (lib/mark-ranges.ts) or the markup (lib/mark.tsx).

import { excerpt } from '../../shared/text/chat-names.ts';
import { plainPreview } from '../lib/format.ts';
import { markRanges } from '../lib/mark-ranges.ts';

/** Characters before the first hit at most (two 13 px lines in the sidebar hold about 70). */
const LEAD = 24;
const MAX = 160;

/** At most `max` units, "…" last; never ends inside a surrogate pair (half an emoji). */
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  let end = max - 1;
  if (/[\uD800-\uDBFF]/.test(text[end - 1] ?? '') && /[\uDC00-\uDFFF]/.test(text[end] ?? '')) end -= 1;
  return `${text.slice(0, end).trimEnd()}…`;
}

/** The matching content as plain words when markdown leaves nothing: its code, without the fence lines. */
function codeWords(body: string, query: string): string {
  return clip(excerpt(body.replace(/^[ \t]*(?:`{3,}|~{3,}).*$/gm, ' '), 4000, query), MAX);
}

/** The hit's text: from a word boundary shortly before the first match ("…" in front), at most 160 characters. */
export function hitSnippet(body: string, query: string, fallback: string): string {
  const plain = plainPreview(body, 4000);
  const first = markRanges(plain, query)[0];
  if (!first) {
    const own = clip(plainPreview(fallback, 4000), MAX);
    return /[\p{L}\p{N}]/u.test(own) ? own : codeWords(body, query); // a lone "…" is no text
  }
  if (first[0] <= LEAD) return clip(plain, MAX);
  const space = plain.indexOf(' ', first[0] - LEAD);
  const start = space !== -1 && space < first[0] ? space + 1 : first[0] - LEAD;
  return `…${clip(plain.slice(start), MAX - 1)}`;
}
