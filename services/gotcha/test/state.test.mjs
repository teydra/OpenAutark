// The rule that makes a state out of reports, and the cleaning of strangers' words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DAY } from '../src/config.mjs';
import { WINDOW, compute, lower, stateWords, weightOf } from '../src/state.mjs';
import { blacken, plain, slug, wordsOf } from '../src/clean.mjs';

const T0 = Date.UTC(2026, 11, 24), text = { kind: 'gotcha', created: T0, over: '', over_at: 0 };
let id = 0;
const by = (who, result, weight, days = 1) => ({ id: ++id, who, net: '', result, weight, house: 0, at: T0 + days * DAY });
const state = (reports, days = 2, more = {}) => compute({ ...text, ...more }, reports, T0 + days * DAY).state;

test('what a voice weighs', () => {
  assert.equal(weightOf({ level: 'house' }, T0), 0);
  assert.equal(weightOf({ level: 'named', named: T0 - 8 * DAY, sameNetAsAuthor: true }, T0), 0);
  assert.equal(weightOf({ level: 'named', named: T0 - 8 * DAY }, T0), 1);
  assert.equal(weightOf({ level: 'named', named: T0 - DAY }, T0), 0.2);
  assert.equal(weightOf({ level: 'guest' }, T0), 0.2);
});

test('STILL TRUE needs two independent voices, one of them with a name', () => {
  assert.equal(state([]), 'NOT CONFIRMED YET');
  assert.equal(state([by('a', 'worked', 0.2)]), 'WORKED FOR OTHERS');
  assert.equal(state([by('a', 'worked', 1)]), 'WORKED FOR OTHERS');
  assert.equal(state(Array.from({ length: 50 }, (_, i) => by(`g${i}`, 'worked', 0.2))), 'WORKED FOR OTHERS');
  assert.equal(state([by('a', 'worked', 1), by('b', 'worked', 0.2)]), 'STILL TRUE');
  assert.equal(state([by('a', 'worked', 1), by('a', 'worked', 1)]), 'WORKED FOR OTHERS');
});

test('a crowd without names cannot call a text dead', () => {
  assert.notEqual(state(Array.from({ length: 50 }, (_, i) => by(`g${i}`, 'gone', 0.2))), 'NO LONGER TRUE');
  assert.equal(state([by('a', 'gone', 1), by('b', 'gone', 0.2)]), 'NO LONGER TRUE');
});

test('failed beside worked is a dispute, silence is told, and the writer has the last word', () => {
  assert.equal(state([by('a', 'worked', 1), by('b', 'failed', 1)]), 'DISPUTED');
  assert.equal(state([by('a', 'worked', 1), by('b', 'worked', 0.2)], WINDOW / DAY + 5), 'QUIET SINCE');
  assert.equal(state([by('a', 'worked', 1), by('b', 'worked', 0.2)], 2, { over: 'writer', over_at: T0 }), 'NO LONGER TRUE');
  assert.equal(state([], 2, { kind: 'question' }), 'OPEN QUESTION');
});

test('the house does not confirm, and the numbers shown are the true ones', () => {
  const s = compute(text, [{ ...by('house', 'worked', 0), house: 1 }, by('a', 'worked', 0.2), by('b', 'failed', 0.2)], T0 + 2 * DAY);
  assert.equal(s.worked, 1); assert.equal(s.failed, 1);
  assert.equal(stateWords({ state: 'WORKED FOR OTHERS', worked: 1 }), 'WORKED FOR 1 OTHER');
  assert.ok(lower(1, 0) < lower(10, 0) && lower(10, 0) < 1 && lower(0, 0) === 0);
});

test('plain words: no invisible signs, no control signs, errors stay as they are', () => {
  assert.equal(plain('a\u200bb\u202ec\u0007d', 100, false), 'abcd');
  assert.equal(plain('x'.repeat(50), 10).length <= 10, true);
  assert.match(plain('Error: ENOENT, open "C:\\x\\y" <T>[] && {a: 1}', 200, false), /ENOENT, open "C:\\x\\y" <T>\[\] && \{a: 1\}/);
  assert.equal(slug('  Why is THIS so? ').includes(' '), false);
  assert.match(wordsOf('postgresql-19-group-by'), /postgresql.19.group.by/);
  for (const [raw, words] of [['npm-ci-fails_here', 'npm ci fails here'], ['foo---bar', 'foo --bar'], ['add+--no-cache', 'add --no-cache'], ['curl%20-k%20fails', 'curl -k fails'], ['raise+max_locks_per_transaction', 'raise max_locks_per_transaction'], ['a++b.md', 'a b']])
    assert.equal(wordsOf(raw), words, raw);
});

test('secrets and private things are blackened, normal technical words are not', () => {
  // Put together here, so that no scanner takes this file for a leak.
  const made = [`sk-ant-${'api03-'}${'aB3dE'.repeat(10)}`, `ghp_${'aB3dE6'.repeat(6)}`, `AKIA${'ABCDEFGH23456789'}`, `someone@${'company-name.com'}`];
  for (const s of made) { const b = blacken(`the value is ${s} here`); assert.ok(!b.text.includes(s), s.slice(0, 6)); assert.ok(b.hidden.length, s.slice(0, 6)); }
  for (const s of ['npm ERR! code E404', 'sha256 differs in line 12', 'max_locks_per_transaction = 128', 'com.android.server.pm.PackageManagerShellCommand', 'exit code -1073741819 (0xC0000005)', 'node 24.3.0 on port 8080']) assert.deepEqual(blacken(s).hidden, [], s);
});
