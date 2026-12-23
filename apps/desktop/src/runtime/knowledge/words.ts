// The one word index: an in-memory SQLite FTS5 table (title, description, body; folded ä→a, bm25 10 / 4 / 1) that the memory search,
// the secrets search and the related-tasks search rank by. A query is the OR of its words, each a prefix (ae/oe/ue also as a/o/u, stemmed); words
// more than half the texts hold are left out, so no hand-made stop-word list is needed. sync() makes the table hold exactly the given
// texts and rewrites only the ones whose version changed. The table keeps the words alone, not the texts (contentless, 23.12.2026):
// a caller has them, and every agent's saved answers take 5 MB instead of 9.
// Owns: the table, the query and the ranking (score = bm25 relative to the best kept hit, 0..1). Never: decides which texts a caller
// may see (`keep`), reads a file or calls a model.

import { Db } from '../db/database.ts';
import { foldText, spellings, stem } from '../../shared/text/normalize.ts';

/** Words of a query at most (a find's text is often a whole message). */
export const QUERY_WORDS = 48;
/** A body is indexed up to this many characters: as much as memory.write takes, so nothing a writer saved is unsearchable. */
export const BODY_CHARS = 50_000;
/** From this many texts on, a word most of them hold says nothing. */
const COMMON_FROM = 20;

export interface WordText { title: string; description: string; body: string }
/** One text of a corpus: its id, a version that changes with its text, and the text (read only when the version is new). */
export interface WordDoc { id: string; version: string; text: () => WordText }
export interface WordHit { id: string; score: number }

/** The distinct folded words of a text, two letters or more, in order. */
export function queryTerms(text: string, max = QUERY_WORDS): string[] {
  return [...new Set(foldText(text).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1))].slice(0, max);
}

/** What a query word looks for. A two-letter spelling would prefix too much ("due" is not "du"). */
const spelled = (word: string): string[] => spellings(word).filter((form) => form === word || form.length > 2);

export class WordIndex {
  private readonly db = new Db(':memory:');
  /** id → the version and row of the text the table holds, and back. */
  private readonly rows = new Map<string, { version: string; rowid: number }>();
  private readonly ids = new Map<number, string>();
  /** word → how many texts hold it (fts5vocab), read again after a change. */
  private vocab?: Map<string, number>;

  constructor() {
    this.db.exec(`CREATE VIRTUAL TABLE words USING fts5(title, description, body, content = '', contentless_delete = 1, tokenize = 'unicode61 remove_diacritics 2');
      CREATE VIRTUAL TABLE words_vocab USING fts5vocab('words', 'row');`);
  }

  /** Texts held now. */
  get size(): number {
    return this.rows.size;
  }

  /** The table holds exactly `docs` afterwards; only a new id or version is read and written. With `most`, at most so many texts
   *  are, and false says some are left: a large corpus is read in several calls, with a breath between them. */
  sync(docs: readonly WordDoc[], most = Infinity): boolean {
    const wanted = new Map<string, WordDoc>();
    for (const doc of docs) if (!wanted.has(doc.id)) wanted.set(doc.id, doc);
    const gone = [...this.rows.keys()].filter((id) => !wanted.has(id));
    const news = [...wanted.values()].filter((doc) => this.rows.get(doc.id)?.version !== doc.version);
    const changed = news.slice(0, most);
    if (!gone.length && !changed.length) return true;
    this.db.tx(() => {
      for (const id of [...gone, ...changed.map((doc) => doc.id)]) {
        const row = this.rows.get(id);
        if (!row) continue;
        this.db.run('DELETE FROM words WHERE rowid = ?', [row.rowid]);
        this.rows.delete(id);
        this.ids.delete(row.rowid);
      }
      for (const doc of changed) {
        let text: WordText;
        try { text = doc.text(); } catch { continue; } // unreadable now: the next sync tries again
        const rowid = Number(this.db.run('INSERT INTO words (title, description, body) VALUES (?, ?, ?)',
          [foldText(text.title), foldText(text.description), foldText(text.body.slice(0, BODY_CHARS))]).lastInsertRowid);
        this.rows.set(doc.id, { version: doc.version, rowid });
        this.ids.set(rowid, doc.id);
      }
    });
    this.vocab = undefined;
    return changed.length === news.length;
  }

  /** How many texts hold the (folded) word. */
  df(word: string): number {
    this.vocab ??= new Map(this.db.all<{ term: string; doc: number }>('SELECT term, doc FROM words_vocab').map((row) => [row.term, Number(row.doc)]));
    return this.vocab.get(word) ?? 0;
  }

  /** About how many texts a query word finds (it searches as the prefix of its stem): the texts of each word it prefixes, summed
   *  (a text with two of them counts twice – an estimate, enough to tell a rare word from a common one). 0: it finds nothing. */
  found(word: string): number {
    const forms = [...new Set(spelled(word).map(stem))];
    return forms.reduce((sum, form) => sum + Number(this.db.get<{ n: number | null }>(
      `SELECT sum(doc) AS n FROM words_vocab WHERE term >= ? AND term < ?`, [form, `${form}\u{10FFFF}`])?.n ?? 0), 0);
  }

  /** The best `limit` texts for `text` among those `keep` lets through, best first; `weigh` re-ranks them all before the cut. Of
   *  `text` the first `most` words count (recall passes its chosen words and so its own number). */
  search(text: string, limit: number, keep: (id: string) => boolean = () => true, weigh: (id: string, score: number) => number = (_, score) => score, most = QUERY_WORDS): WordHit[] {
    if (!this.rows.size) return [];
    const words = queryTerms(text, most);
    const rare = this.size < COMMON_FROM ? words : words.filter((word) => spelled(word).every((form) => this.df(form) <= this.size / 2));
    const rowsOf = (list: string[]): Array<{ id: string; s: number }> => {
      const terms = new Set(list.flatMap(spelled).map(stem));
      if (!terms.size) return [];
      const match = [...terms].map((term) => `"${term.replace(/"/g, '')}"*`).join(' OR ');
      try {
        return this.db.all<{ row: number; s: number }>('SELECT rowid AS row, bm25(words, 10.0, 4.0, 1.0) AS s FROM words WHERE words MATCH ? ORDER BY s', [match])
          .map(({ row, s }) => ({ id: this.ids.get(Number(row))!, s })).filter((row) => keep(row.id));
      } catch { return []; }
    };
    // The rare words found nothing to keep: the common ones may still (one word that matches nothing must not hide them).
    let kept = rowsOf(rare);
    if (!kept.length && rare.length < words.length) kept = rowsOf(words);
    const best = kept.length ? -kept[0].s : 0;
    return kept.map((row) => ({ id: row.id, score: weigh(row.id, best > 0 ? Number((-row.s / best).toFixed(3)) : 1) }))
      .sort((a, b) => b.score - a.score).slice(0, Math.max(1, limit));
  }
}
