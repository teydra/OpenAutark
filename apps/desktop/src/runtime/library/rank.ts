// The one ranking of public skills (DESIGN 04.12.2026 C2): relevance first, ratings before stars. One pure function, no I/O.
//   text   = 0..1 within the candidates (the best match is 1)
//   rating = ((ratingSum + 15) / (places + 5) − 3) / 2      a Bayesian mean on 1..5, mapped to −1..+1; unrated = 0
//   trust  = min(1, log10(1 + ghStars) / 5)                 stars of the repository: 10★ 0.21 · 1k★ 0.60 · 100k★ 1.00
//   used   = min(1, log10(1 + uses) / 4)
//   score  = text × (1 + 0.35·rating + 0.15·trust + 0.05·used);  no words: 0.6·rating + 0.3·trust + 0.1·used
// Multiplying keeps relevance first: stars never lift a skill that does not match; they add at most 15 %, ratings move ±35 %.
// Owns: the formula, the query words and the "which query words does this text carry" count. Never: reads the catalogue or the network.

/** What the formula needs of one entry. `ratingSum` is the sum of the stars people gave, `places` how many rated. */
export interface RankFacts {
  ratingSum: number;
  places: number;
  ghStars: number;
  uses: number;
}

export const ratingOf = (facts: Pick<RankFacts, 'ratingSum' | 'places'>): number => ((facts.ratingSum + 15) / (facts.places + 5) - 3) / 2;
export const trustOf = (ghStars: number): number => Math.min(1, Math.log10(1 + Math.max(0, ghStars)) / 5);
export const usedOf = (uses: number): number => Math.min(1, Math.log10(1 + Math.max(0, uses)) / 4);

/** The score of one entry: `text` is its 0..1 match within the candidates, or undefined when no words were given. */
export function rankScore(facts: RankFacts, text?: number): number {
  const rating = ratingOf(facts);
  const trust = trustOf(facts.ghStars);
  const used = usedOf(facts.uses);
  if (text === undefined) return 0.6 * rating + 0.3 * trust + 0.1 * used;
  return text * (1 + 0.35 * rating + 0.15 * trust + 0.05 * used);
}

/** The average of the ratings, one decimal (null: nobody rated). */
export const averageRating = (facts: Pick<RankFacts, 'ratingSum' | 'places'>): number | null =>
  facts.places > 0 ? Math.round((facts.ratingSum / facts.places) * 10) / 10 : null;

/** The text scores 0..1 of bm25 values (SQLite's: lower = better, negative) – the best one is 1. */
export function textScores(bm25: readonly number[]): number[] {
  const best = Math.max(0, ...bm25.map((value) => -value));
  return bm25.map((value) => (best > 0 ? Math.max(0, -value) / best : 1));
}

const STOP = new Set(('the and for with that this from into your have has are was were not but you can all any how what when where which who will would should could about over under than then them they their its out use using used make made need needs want to of in on at by an as is it be or if so do we my our me i a und der die das ein eine mit für von zu ist nicht ich wir sie er es im am auf den dem des als auch wie was wenn oder aber').split(' '));

/** The words of a query: letters and digits, lower case, at least 2 characters, no filler words, each once, at most `max`. */
export function queryWords(text: string, max = 12): string[] {
  const seen = new Set<string>();
  for (const word of text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[^\p{L}\p{N}]+/u)) {
    if (word.length >= 2 && !STOP.has(word)) seen.add(word);
    if (seen.size >= max) break;
  }
  return [...seen];
}

/** How many different query words a text carries (a word counts when a word of the text starts with it, or it with ≥ 4 letters of one). */
export function matchedWords(words: readonly string[], text: string): number {
  return wordsCarried(words, text).filter(Boolean).length;
}

/** For each query word, whether the text carries it (by matchedWords' rule). */
export function wordsCarried(words: readonly string[], text: string): boolean[] {
  const have = queryWords(text, 400);
  return words.map((word) => have.some((item) => item.startsWith(word) || (word.length >= 4 && word.startsWith(item) && item.length >= 4)));
}
