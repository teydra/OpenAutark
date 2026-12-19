// "Close programs nobody uses" in the PC's settings (19.12.2026, ui/settings/clean-view.ts): the hint says when it works and
// what it closed last, and names the PC as the screen does.
// Owns: these assertions only.

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { cleanHint } from '../../../src/ui/settings/clean-view.ts';

test('closing unused programs: the hint says in which mode it works, when, and what it closed last', () => {
  assert.equal(cleanHint('this PC', false, { names: ['chrome'], when: '16:30' }), 'Works in Trust AI and Full Autark');
  assert.equal(cleanHint('your PC', true, undefined), 'When memory is short and nobody used your PC for 30 minutes');
  assert.equal(cleanHint('this PC', true, { names: ['chrome', 'steam'], when: '16:30' }), 'When memory is short and nobody used this PC for 30 minutes. Last: chrome, steam, 16:30 (logs/pc-cleanup.md)');
});
