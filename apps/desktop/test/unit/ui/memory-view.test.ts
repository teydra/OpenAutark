// Settings › General, "Memory for Autark" (18.12.2026, ui/settings/memory-view.ts): the field takes automatic or 3 GB and more,
// and the hint names the number that counts on the PC, also when another company set it.
// "Close programs nobody uses" (19.12.2026) says when it works and what it closed last.
// Owns: these assertions only.

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { cleanHint, memoryHint, memoryTaken } from '../../../src/ui/settings/memory-view.ts';

test('the field: 0 is automatic, else at least 3 GB; the steps lead from automatic to 3 and back', () => {
  assert.deepEqual([memoryTaken(0, 5), memoryTaken(-4, 5), memoryTaken(Number.NaN, 5)], [0, 0, 0]);
  assert.deepEqual([memoryTaken(1, 8), memoryTaken(2, 0), memoryTaken(5.4, 0), memoryTaken(99_999, 0)], [3, 3, 5, 1024]);
  assert.deepEqual([memoryTaken(1, 0), memoryTaken(2, 3)], [3, 0], '+ from automatic, − from 3 GB');
});

test('the hint names the number that counts, not only the one set here', () => {
  assert.match(memoryHint(0, 6), /^Now 6 GB for all companies, 0 = automatic\./);
  assert.match(memoryHint(5, 5), /^Now 5 GB for all companies\./);
  assert.match(memoryHint(8, 5), /^Now 5 GB for all companies, another one set less\./);
  assert.match(memoryHint(8, undefined), /^For all companies/, 'not said yet, or an older Autark on the PC');
});

test('closing unused programs: the hint says in which mode it works, when, and what it closed last', () => {
  assert.equal(cleanHint(false, { names: ['chrome'], when: '16:30' }), 'Works in Trust AI and Full Autark');
  assert.equal(cleanHint(true, undefined), 'When memory is short and nobody used this PC for 30 minutes');
  assert.equal(cleanHint(true, { names: ['chrome', 'steam'], when: '16:30' }), 'When memory is short and nobody used this PC for 30 minutes. Last: chrome, steam, 16:30 (logs/pc-cleanup.md)');
});
