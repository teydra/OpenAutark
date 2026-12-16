// German-aware text folding for search (FTS5 indexes and queries) and fuzzy name matching.
// Owns: the one folding rule used everywhere text is indexed or compared ("Straße" = "strasse",
// "Müller" = "muller"), the app's one light stemmer (stem – the word index's query reads it too), the FTS5 MATCH
// query builder and where a query's word stands in an original text (every search preview).
// Never: imports anything outside src/shared; never changes stored originals (fold copies only).

/** Lowercase, ß→ss, NFKD and strip combining marks. Stable: fold(fold(x)) === fold(x). */
export function foldText(text: string): string {
  return text
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '');
}

/** Folded word tokens (letters/digits), in order. */
export function tokens(text: string): string[] {
  return foldText(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

const SUFFIXES = ['ungen', 'ing', 'ies', 'en', 'er', 'es', 'ed', 'e', 's', 'n'];
/** Verbs on -ieren and their nouns share a root: "Signierung" finds "signieren" and "Signatur", "Installation" "installieren". */
const ROOT = /(?:ierungen|ierung|ieren|iert|ationen|ation)$/;

/**
 * The app's one light stem of a folded token (the word index's query, the search boxes): a shared -ieren/-ation root, else the
 * longest common inflection suffix removed ("rechnungen" → "rechnung", "meetings" → "meeting"); at least 4 letters stay,
 * a token with digits (an id) stays whole. A stem is a prefix of its token, so a prefix query on it finds the token too.
 */
export function stem(token: string): string {
  if (token.length < 5 || /\d/.test(token)) return token;
  const root = ROOT.exec(token);
  if (root && token.length - root[0].length >= 4) return token.slice(0, -root[0].length);
  for (const suffix of SUFFIXES) {
    if (token.endsWith(suffix) && token.length - suffix.length >= 4) return suffix === 'ungen' ? `${token.slice(0, -suffix.length)}ung` : token.slice(0, -suffix.length);
  }
  return token;
}

/** A typed ae/oe/ue may stand for ä/ö/ü, which foldText writes a/o/u: "Mueller" also looks for "muller" (Müller). */
export function spellings(token: string): string[] {
  const plain = token.replace(/([aou])e/g, '$1');
  return plain === token ? [token] : [token, plain];
}

/** The prefixes one typed token looks for: its stem, and the stem of its umlaut spelling. */
const prefixes = (token: string): string[] => [...new Set(spellings(token).map(stem))];

/**
 * Safe FTS5 MATCH expression from free user text: every token becomes a quoted prefix term of its stem
 * ("ann"* AND "video"*; "Rechnungen" → "rechnung"*, "Mueller" → ("mueller"* OR "muller"*)), AND-ed. Returns '' when nothing
 * searchable remains, so callers can skip the query. Quoting neutralizes FTS operators typed by users (AND, NEAR, -, :, *).
 * The stored tables keep their tokenizer and folding (ä → a); only the query reads more spellings.
 */
export function ftsQuery(text: string, maxTokens = 12): string {
  return tokens(text)
    .slice(0, maxTokens)
    .map(token => {
      const terms = prefixes(token).map(term => `"${term.replace(/"/g, '')}"*`);
      return terms.length > 1 ? `(${terms.join(' OR ')})` : terms[0];
    })
    .join(' AND ');
}

// Ignore common English and German glue words when any term can match.
const WORD_SEARCH_STOP = new Set(`a an and are as at be by for from in is it of on or that the this to was were with what when where which who why how i we you your der die das den dem des ein eine einer eines einem einen und oder ist sind war mit von zu zur zum im in am auf fur bei als dass was wann wo wie wer ich wir du ihr es nicht`.split(' '));

/** One safe FTS5 expression per meaningful word. Alternate spellings count as one match. */
export function ftsWordTerms(text: string, maxTokens = 12): string[] {
  const all = tokens(text);
  // An intentional short query such as AI is useful, but a short prefix matches too broadly.
  if (maxTokens > 0 && all.length === 1 && all[0].length === 2 && !WORD_SEARCH_STOP.has(all[0])) return [`"${all[0]}"`];
  const terms = new Set<string>();
  for (const word of all) {
    if (terms.size >= maxTokens) break;
    if (WORD_SEARCH_STOP.has(word) || (word.length < 3 && !/\d/u.test(word))) continue;
    terms.add(ftsQuery(word));
  }
  return [...terms];
}

/** True when every folded token of `query` (by its stem, as ftsQuery) prefixes some word of `text` (client-side filter). */
export function matchesQuery(text: string, query: string): boolean {
  const wanted = tokens(query);
  if (!wanted.length) return true;
  const words = tokens(text);
  return wanted.every(token => prefixes(token).some(prefix => words.some(word => word.startsWith(prefix))));
}

/**
 * Where the first word of the ORIGINAL text starts that a useful query word finds (its stem or umlaut spelling); -1 without one.
 * Glue words and single letters count only when the query has nothing else. (Offsets in a folded copy would drift: ß → ss.)
 */
export function matchAt(text: string, query: string): number {
  const all = tokens(query);
  const useful = all.filter(token => token.length > 1 && !WORD_SEARCH_STOP.has(token));
  // A two-letter spelling would prefix too much ("due" is not "du").
  const wanted = (useful.length ? useful : all).flatMap(token => prefixes(token).filter(prefix => prefix === token || prefix.length > 2));
  for (const word of text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
    const folded = foldText(word[0]);
    if (wanted.some(prefix => folded.startsWith(prefix))) return word.index;
  }
  return -1;
}
