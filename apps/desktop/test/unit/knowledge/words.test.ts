// The word index (knowledge/words.ts): bm25 over folded title, description and text with the title weighing most, scores relative
// to the best kept hit, `keep` picks the hits, sync reads only a new or changed text and drops what is gone. No word lists: a
// word most texts hold says nothing and is left out; words match by their stem.
// Owns: these assertions only. Never: files, models or the runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WordIndex, queryTerms, type WordDoc } from '../../../src/runtime/knowledge/words.ts';

const reads: string[] = [];
const doc = (id: string, title: string, body: string, version = '1', description = ''): WordDoc => ({
  id, version, text: () => { reads.push(id); return { title, description, body }; },
});

test('the title weighs most, scores are relative to the best kept hit, keep picks, only changed texts are read', () => {
  const index = new WordIndex();
  reads.length = 0;
  const others = [doc('d', 'Oma Hilde', 'Schalentierallergie.'), doc('e', 'Dr. Amrein', 'Documents only through the client portal.')];
  index.sync([doc('a', 'Larsen Marine AS', 'Preise und Rechnungen nur in NOK.'), doc('b', 'Studio Bellavista', 'No calls before 10:00.'), doc('c', 'Wochenplan', 'Larsen kommt am Montag vorbei.'), ...others]);
  assert.deepEqual(reads, ['a', 'b', 'c', 'd', 'e']);
  const hits = index.search('Larsen Marine', 5);
  assert.deepEqual(hits.map((hit) => hit.id), ['a', 'c'], 'the title match first, the text match after');
  assert.equal(hits[0].score, 1);
  assert.ok(hits[1].score > 0 && hits[1].score < 1, String(hits[1].score));
  assert.deepEqual(index.search('Larsen', 5, (id) => id === 'c').map((hit) => [hit.id, hit.score]), [['c', 1]], 'relative to the best kept hit');
  reads.length = 0;
  index.sync([doc('a', 'Larsen Marine AS', 'Preise nur in NOK.', '2'), doc('b', 'Studio Bellavista', 'No calls before 10:00.'), ...others]);
  assert.deepEqual(reads, ['a'], 'the others unchanged: not read again');
  assert.equal(index.size, 4, 'c is gone');
  assert.deepEqual(index.search('Wochenplan Montag', 5), []);
});

test('a word weighs most in the title, then in the description, then in the body', () => {
  const index = new WordIndex();
  index.sync([doc('body', '', 'bubble'), doc('description', '', '', '1', 'bubble'), doc('title', 'bubble', '')]);
  const hits = index.search('bubble', 3);
  assert.deepEqual(hits.map((hit) => hit.id), ['title', 'description', 'body']);
  assert.ok(hits[1].score > hits[2].score, `description ${hits[1].score} over body ${hits[2].score}`);
});

test('a typed ae/oe/ue finds the umlaut, under the same rules as the umlaut itself', () => {
  const index = new WordIndex();
  const others = Array.from({ length: 30 }, (_, n) => doc(`n${n}`, `Notiz ${n}`, 'Für die Arbeit.'));
  index.sync([doc('mueller', 'Müller', ''), doc('run', 'Durchlauf', ''), ...others]);
  assert.deepEqual(index.search('Mueller', 3).map((hit) => hit.id), ['mueller']);
  assert.deepEqual(index.search('fuer Mueller', 3).map((hit) => hit.id), ['mueller'], 'most texts hold "für": "fuer" says as little');
  assert.deepEqual(index.search('due', 3), [], '"due" is not "du", which would prefix too much');
});

test('a word most texts hold is left out; folding and stems find other forms', () => {
  const index = new WordIndex();
  index.sync([
    doc('foundry', 'Hartwig Gießerei', 'The offers go out against prepayment.'),
    ...Array.from({ length: 30 }, (_, n) => doc(`n${n}`, `Note ${n}`, 'The usual text about the work.')),
  ]);
  assert.deepEqual(index.search('the Giessereien', 5).map((hit) => hit.id), ['foundry'], 'ß folded, the plural stemmed, "the" says nothing');
  assert.deepEqual(queryTerms('?!'), []);
});

test('a body as long as memory.write allows is indexed to its last word', () => {
  const index = new WordIndex();
  index.sync([doc('long', 'Long note', `${'filler word '.repeat(4_000)}Zeppelinwerft`.slice(0, 50_000))]);
  assert.deepEqual(index.search('Zeppelinwerft', 5).map((hit) => hit.id), ['long']);
});

test('words of five and six letters are stemmed like longer ones', () => {
  const index = new WordIndex();
  index.sync([doc('rule', 'Rule', ''), doc('agent', 'Agent', '')]);
  assert.deepEqual(index.search('rules', 5).map((hit) => hit.id), ['rule']);
  assert.deepEqual(index.search('agents', 5).map((hit) => hit.id), ['agent']);
});
