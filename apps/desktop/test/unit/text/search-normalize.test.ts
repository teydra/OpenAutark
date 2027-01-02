// The app's one light stem and the person's search query (src/shared/text/normalize.ts, Quests round 20.11.2026): plurals
// and -ieren/-ierung/-ation forms meet, a typed ae/oe/ue meets ä/ö/ü in the tables folded ä → a, operators stay quoted,
// and the query runs against a real FTS5 table built as tasks_fts and messages_fts are (unicode61, remove_diacritics 2).
// Owns: these assertions only. Never: the runtime's stores.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { foldText, ftsQuery, ftsWordTerms, matchesQuery, stem } from '../../../src/shared/text/normalize.ts';

test('the person\'s search finds plurals, the -ieren family and Müller typed as Mueller in a table folded ä → a', () => {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE VIRTUAL TABLE t USING fts5(id UNINDEXED, text, tokenize = 'unicode61 remove_diacritics 2')");
  const rows = { invoice: 'Rechnung für Larsen schreiben', sign: 'Windows-Installer signieren', seal: 'Signatur der App prüfen', mueller: 'Herrn Müller anrufen', other: 'Untertitel brennen' };
  for (const [id, text] of Object.entries(rows)) db.prepare('INSERT INTO t (id, text) VALUES (?, ?)').run(id, foldText(text));
  const find = (query: string) => db.prepare('SELECT id FROM t WHERE t MATCH ? ORDER BY id').all(ftsQuery(query)).map((row) => String(row.id));
  assert.deepEqual(find('Rechnungen'), ['invoice']);
  assert.deepEqual(find('Signierung'), ['seal', 'sign']);
  assert.deepEqual(find('Mueller anrufen'), ['mueller']);
  assert.deepEqual(find('Rechnungen Untertitel'), [], 'every word must be there');
});

test('ranked terms group spellings, deduplicate stems and keep FTS operators literal', () => {
  assert.deepEqual(ftsWordTerms('where is the green comet and moon'), ['"gree"*', '"comet"*', '"moon"*']);
  assert.deepEqual(ftsWordTerms('the und in'), []);
  assert.deepEqual(ftsWordTerms('NEAR: green* green'), ['"near"*', '"gree"*']);
  assert.deepEqual(ftsWordTerms('Mueller Rechnung Rechnungen'), ['("muell"* OR "mull"*)', '"rechnung"*']);
  assert.deepEqual(ftsWordTerms('AI'), ['"ai"']);
  assert.deepEqual(ftsWordTerms('AI', 0), []);
  assert.equal(ftsWordTerms(Array.from({ length: 20 }, (_, i) => `word${i}`).join(' ')).length, 12);
});
