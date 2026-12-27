// The codes of the fields that mean something here: a link (HYPERLINK "https://…" \l "place") and a page number. Every other field
// shows only what it last came to.
// Owns: reading those codes, and which line is nothing but a page number. Never: works a field out anew.

import { safeLink } from '../model.ts';

export const isPage = (code: string): boolean => /^\s*(?:PAGE|NUMPAGES|SECTIONPAGES)\b/i.test(code);

const PAGE_WORDS = new Set('page pages p pg pp of seite seiten s blatt von pagina página pagine páginas pág pag di de sur van strona str z sida sidan side av af sivu oldal sayfa страница стр из'.split(' '));

/** "Page 2 of 5", "- 3 -", "iv": says nothing on a page that has no pages. Any other word, and the line stays. */
export const onlyPage = (line: string): boolean => line.length <= 60
  && line.toLowerCase().split(/[^\p{L}]+/u).every((word) => word === '' || PAGE_WORDS.has(word) || /^[ivxlc]{1,8}$/.test(word));

/** The words of a field code; a quoted one may hold spaces. */
function words(code: string): string[] {
  const out: string[] = [];
  let at = 0;
  while (at < code.length && out.length < 40) {
    if (/\s/.test(code[at])) { at++; continue; }
    const quoted = code[at] === '"' || code[at] === '“';
    const from = quoted ? at + 1 : at;
    let end = from;
    while (end < code.length && !(quoted ? code[end] === '"' || code[end] === '”' : /\s/.test(code[end]))) end++;
    out.push(code.slice(from, end));
    at = quoted ? end + 1 : end;
  }
  return out;
}

export function linkOf(code: string): string | undefined {
  const [name, ...rest] = words(code);
  if (name?.toUpperCase() !== 'HYPERLINK') return undefined;
  let address = '';
  let place = '';
  for (let index = 0; index < rest.length; index++) {
    if (rest[index] === '\\l') place = rest[++index] ?? '';
    else if (rest[index] === '\\o' || rest[index] === '\\t') index++; // a hint, a window
    else if (!rest[index].startsWith('\\') && !address) address = rest[index];
  }
  if (!address) return place ? `#${place}` : undefined;
  return safeLink(place && !address.includes('#') ? `${address}#${place}` : address);
}
