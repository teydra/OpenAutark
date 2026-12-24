// What stands beside the list stays readable however much comes (person/notes.ts): names go before anything that decides who
// still has to hear of a removal.

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { Notes } from '../../../src/runtime/person/notes.ts';

const MOST = 512 * 1024;
const id = (kind: string, i: number) => `${kind}${String(i).padStart(5, '0')}`.padEnd(43, 'x');

function notes(t: TestContext) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'my-id-notes-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const file = path.join(dir, 'legacy.my-id.notes');
  return { file, one: new Notes(file) };
}
/** `rows` removals, each known by `each` devices. */
const knows = (rows: number, each: number) => Object.fromEntries(Array.from({ length: rows }, (_, i) => [id('r', i), Array.from({ length: each }, (_, k) => id('d', k))]));

test('more than the file may hold: the names of agents go first, the oldest before the others, and what counts stays', (t) => {
  const { file, one } = notes(t);
  assert.equal(one.change((kept) => {
    Object.assign(kept, { company: 'one', number: 'the root' });
    for (let i = 0; i < 300; i++) { kept.agents[id('a', i)] = '\u{1F600}'.repeat(60); kept.heard[id('h', i)] = i; kept.cards[id('c', i)] = { name: `PC ${i}`, kind: 'pc' }; kept.told[id('o', i)] = i; }
  }), true);
  const many = knows(160, 60);
  assert.equal(one.change((kept) => { kept.knows = many; }), true);
  const { size } = statSync(file);
  assert.ok(size <= MOST && size > MOST - 1_000, `${size} bytes`);
  const kept = one.read();
  assert.deepEqual([kept.company, kept.number], ['one', 'the root']);
  assert.deepEqual({ ...kept.knows }, many);
  assert.deepEqual([kept.told, kept.heard, kept.cards].map((rows) => Object.keys(rows).length), [300, 300, 300]);
  const left = Object.keys(kept.agents);
  assert.ok(left.length > 0 && left.length < 300, `${left.length} names`);
  assert.deepEqual(left, Array.from({ length: left.length }, (_, i) => id('a', 300 - left.length + i)), 'the newest ones');

  // With more still, when a device was heard goes next, and then names of devices.
  assert.equal(one.change((now) => { now.knows = knows(180, 60); }), true);
  const less = one.read();
  assert.equal(Object.keys(less.knows).length, 180);
  assert.deepEqual([less.agents, less.heard, less.told].map((rows) => Object.keys(rows).length), [0, 0, 300]);
  assert.equal(less.number, 'the root');
  const named = Object.keys(less.cards);
  assert.ok(named.length > 0 && named.length < 300 && named.at(-1) === id('c', 299), `${named.length} devices`);
});

test('where even that does not fit, the old file stays as it is', (t) => {
  const { file, one } = notes(t);
  const few = knows(3, 5);
  one.change((kept) => { kept.number = 'the root'; kept.knows = few; kept.agents[id('a', 1)] = 'Scout'; });
  const before = readFileSync(file, 'utf8');
  assert.equal(one.change((kept) => { kept.knows = knows(300, 60); }), false);
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.deepEqual([one.read().number, { ...one.read().knows }], ['the root', few]);
  assert.equal(one.change((kept) => { kept.told[id('o', 1)] = 1; }), true, 'and what fits is written again');
});
