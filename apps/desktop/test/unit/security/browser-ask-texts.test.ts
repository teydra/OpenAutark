// Browser-Ask texts (Konrad 05.12.2026, #251): the card of a browser step the app held itself says what it looks like and
// to check target and content; only a payment adds the saved-card limit; every other request keeps its card. Under messages,
// publishing and money set to Ask in Trust AI mode, the switch's line names both Autark browsers and the known limits.
// Owns: these assertions only. Never: the gate's decision (commit-gate / policy tests).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approvalNotes, BROWSER_COMMIT_NOTE, BROWSER_MONEY_LIMIT } from '../../../src/runtime/tasks/approval-todo.ts';
import { BROWSER_ASK_HINT, SWITCH_HINT, switchHint } from '../../../src/ui/settings/security-model.ts';

test('a held browser step: the card warns, a payment adds the saved-card limit, other requests stay as they were', () => {
  const message = approvalNotes({ capability: 'message', kind: 'browser-commit' }, 'PC1');
  assert.ok(message.startsWith(BROWSER_COMMIT_NOTE));
  assert.ok(!message.includes(BROWSER_MONEY_LIMIT));
  assert.ok(!approvalNotes({ capability: 'publish', kind: 'browser-commit' }, 'PC1').includes(BROWSER_MONEY_LIMIT));
  const money = approvalNotes({ capability: 'money', kind: 'browser-commit' }, 'PC1');
  assert.deepEqual(money.split('\n\n').slice(0, 2), [BROWSER_COMMIT_NOTE, BROWSER_MONEY_LIMIT]);
  for (const capability of ['money', 'message', 'read'] as const) {
    const plain = approvalNotes({ capability }, 'PC1');
    assert.ok(!plain.includes(BROWSER_COMMIT_NOTE) && !plain.includes(BROWSER_MONEY_LIMIT), `${capability} without kind keeps its card`);
    assert.ok(plain.endsWith('is closed on PC1 until you answer.'));
  }
  assert.ok(message.endsWith('is closed on PC1 until you answer.'));
});

test('Trust AI, Ask on messages, publishing or money: the line names both browsers and the limits; Yes and other switches unchanged', () => {
  for (const key of ['message', 'publish', 'money'] as const) {
    const line = switchHint('trust', key, 'ask');
    assert.ok(line.startsWith(SWITCH_HINT[key]) && line.endsWith(BROWSER_ASK_HINT), key);
    assert.equal(switchHint('trust', key, 'yes'), SWITCH_HINT[key]);
  }
  for (const words of ['both Autark browsers', 'German or English', 'not full protection', 'icon-only buttons', 'Instagram', 'card saved in a shop', 'code a page runs', 'whole screen']) {
    assert.ok(BROWSER_ASK_HINT.includes(words), words);
  }
  assert.equal(switchHint('trust', 'web', 'ask'), SWITCH_HINT.web);
});
