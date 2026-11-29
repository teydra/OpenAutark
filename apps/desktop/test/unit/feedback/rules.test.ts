// Einfach-Runde 29.11.2026: the feedback database's rules say exactly one thing about reports – anyone may write ONE new row
// (create), nobody reads, lists, updates or deletes one – with the size and shape limits of the letter (v = 1, sealed bytes
// < 1,000,000, optional exp ≤ 31 days, document id of [A-Za-z0-9_-]{1,64}, no other field). This reads the shipped rules file
// (apps/desktop/resources/feedback/firestore.rules); services/firestore-rules/check.mjs runs the same cases against the Firestore
// emulator (node services/firestore-rules/run.mjs, needs Java and the Firebase CLI).
// Owns: these assertions. Never: an emulator or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const rules = readFileSync(new URL('../../../resources/feedback/firestore.rules', import.meta.url), 'utf8');
const checks = readFileSync(new URL('../../../../../services/firestore-rules/check.mjs', import.meta.url), 'utf8');
const block = (start: string): string => {
  const at = rules.indexOf(start);
  assert.ok(at >= 0, start);
  return rules.slice(at, rules.indexOf('\n    }\n', at));
};

test('feedback/{id}: create for anyone, read/update/delete for no one', () => {
  const feedback = block('match /feedback/{id}');
  assert.match(feedback, /allow create: if request\.auth == null/, 'a device with the app, no sign-in');
  assert.match(feedback, /allow read, update, delete: if false;/, 'nobody reads, changes or deletes a row');
  assert.doesNotMatch(feedback, /allow (read|get|list|update|delete|write)[^:]*: if (?!false)/, 'no other allowance');
});

test('the row\'s shape and size limits are kept', () => {
  const feedback = block('match /feedback/{id}');
  assert.match(feedback, /id\.matches\('\^\[A-Za-z0-9_-\]\{1,64\}\$'\)/);
  assert.match(feedback, /hasOnly\(\['v', 'sealed', 'exp'\]\)/);
  assert.match(feedback, /hasAll\(\['v', 'sealed'\]\)/);
  assert.match(feedback, /data\.v == 1/);
  assert.match(feedback, /sealed is bytes/);
  assert.match(feedback, /sealed\.size\(\) < 1000000/);
  assert.match(feedback, /duration\.value\(31, 'd'\)/);
});

test('nothing else is open: the catch-all denies, and the emulator script covers create and the denials', () => {
  assert.match(rules, /match \/\{document=\*\*\} \{\s*allow read, write: if false;/);
  for (const name of ['feedback: public list', 'feedback: public get', 'feedback: public delete', 'feedback: public overwrite', 'feedback: v + sealed', 'feedback: extra field', 'feedback: sealed 1 MB']) {
    assert.ok(checks.includes(`'${name}'`), name);
  }
});