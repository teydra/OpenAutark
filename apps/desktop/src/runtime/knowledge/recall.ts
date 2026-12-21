// Recall: the few earlier pieces a fresh turn starts with because they most likely belong to what it is asked now – a tagged chat
// range with its key and matching lines whole, a note, a runtime range with its best turns, a skill or one of its pages. Two
// searches vote (Stanislaus 21.12.2026: plain search finds the same words, the tags are there for the other words): the knowledge
// index over notes, tags, later situations and skills, and the agent's own chat lines weighted by how rare their words are among
// its lines (MessageRepo.weighted). A line inside a tagged range counts for that range, so the range's tags and its lines add up,
// and a range the tagger marked as nothing for later is never passed on. Searcher.recall finds; context/fresh-start.ts renders.
// Owns: the fusion, the pieces' shape and their budget. Never: calls a model, reads a file or decides who may see what (the
// Searcher's reach does).

import { QUERY_WORDS, queryTerms } from './words.ts';

export type { RecallLine, RecallPiece } from '../../shared/model/knowledge.ts';

/** Pieces a turn gets at most, and their characters together; one piece's at most, a line shown whole at most. */
export const RECALL_PIECES = 5;
/** Pieces recall finds by default: three times as many, since the turn drops those whose lines it already shows – above all the
 *  person's new line itself, which matches its own words best – and then keeps the first RECALL_PIECES (fresh-start.ts). */
export const RECALL_FETCH = 3 * RECALL_PIECES;
export const RECALL_CHARS = 6000;
export const PIECE_CHARS = 1600;
export const WHOLE_LINE = 1200;
/** Lines of a range shown at most (key lines first, then the matching ones). */
export const RANGE_LINES = 4;
/** Reciprocal rank fusion: a place's vote is 1 / (K + rank); a small K trusts each list's top more. */
export const FUSE_K = 5;
/** Words of the focus searched at most, the rarest first: as many as a word search takes (QUERY_WORDS). On the recall bench's tune
 *  half (49 cases) 20 to 80 words moved the target hits by two to three cases; 48 with K 5 had the most. */
export const FOCUS_WORDS = QUERY_WORDS;

/** A vote of one search for one piece: its rank in that search's list (0 = best). */
export interface Vote { piece: string; rank: number }

/** Each piece's fused score: the sum of its votes, a second line voting for the same range a little less than the first. */
export function fuse(lists: Vote[][]): Map<string, number> {
  const score = new Map<string, number>();
  for (const list of lists) {
    const seen = new Map<string, number>();
    for (const { piece, rank } of list) {
      const n = seen.get(piece) ?? 0;
      seen.set(piece, n + 1);
      if (n >= 3) continue;
      score.set(piece, (score.get(piece) ?? 0) + 1 / (FUSE_K + rank) / (n + 1));
    }
  }
  return score;
}

/** The focus words to search with: those that find a few of the index's texts (`found`, WordIndex.found), rarest first, then in
 *  reading order; a word that finds nothing or a quarter of the texts is left out. */
export function focusWords(focus: string, found: (word: string) => number, size: number): string[] {
  const words = queryTerms(focus, 1000).filter((word) => word.length >= 3 || /\d/.test(word));
  const held = words.map((word, at) => ({ word, at, n: found(word) })).filter((item) => item.n > 0);
  const useful = size < 20 ? held : held.filter((item) => item.n <= size / 4);
  return useful.sort((a, b) => a.n - b.n || a.at - b.at).slice(0, FOCUS_WORDS).sort((a, b) => a.at - b.at).map((item) => item.word);
}
