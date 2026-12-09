// Find browser passwords, the panel's pure rules (owner 09.12.2026; settings/browser-import.ts): which sources start ticked,
// what a row says, which ids "Take all" and "Take selected" send, the summary lines (the existing importLine, one per source)
// and the reasons a browser gave; plus the first-run order – the new card comes after About you.
// Owns: these assertions only. Never: renders or calls the runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BrowserSource } from '../../../src/shared/model/browser-export.ts';
import type { SecretImportSummary } from '../../../src/shared/model/security.ts';
import { reasonLines, sourceText, startTicks, takeIds, takenLines } from '../../../src/ui/settings/browser-import.ts';
import { CARDS, nextStep, previousStep, stepText } from '../../../src/ui/onboarding/first-run-model.ts';

const sources: BrowserSource[] = [
  { id: 'chrome:Default', browser: 'chrome', label: 'Chrome (Person 1)', method: 'direct', logins: 142 },
  { id: 'chrome:Profile_1', browser: 'chrome', label: 'Chrome (Work)', method: 'direct', logins: 1 },
  { id: 'firefox', browser: 'firefox', label: 'Firefox', method: 'guided', page: 'about:logins' },
];
const summary = (patch: Partial<SecretImportSummary>): SecretImportSummary => ({ format: 'Chrome (Work)', added: 0, cards: 0, keys: 0, unchanged: 0, differing: 0, skipped: 0, failed: 0, tag: 't', ...patch });

test('every direct source starts ticked, a guided one has an Export… button instead of a tick', () => {
  assert.deepEqual([...startTicks(sources)], ['chrome:Default', 'chrome:Profile_1']);
  assert.equal(sourceText(sources[0]), 'Chrome (Person 1) · 142 logins');
  assert.equal(sourceText(sources[1]), 'Chrome (Work) · 1 login');
  assert.equal(sourceText(sources[2]), 'Firefox');
});

test('Take all sends every direct source, Take selected the ticked ones; a guided source is never sent', () => {
  assert.deepEqual(takeIds(sources, new Set(['chrome:Profile_1']), true), ['chrome:Default', 'chrome:Profile_1']);
  assert.deepEqual(takeIds(sources, new Set(['chrome:Profile_1']), false), ['chrome:Profile_1']);
  assert.deepEqual(takeIds(sources, new Set(['firefox']), false), []);
});

test('the lines after Take: one import summary per source, no "export file" sentence, and the keyring reason in the browser\'s words', () => {
  const lines = takenLines([
    summary({ added: 142, format: 'Chrome (Person 1)' }),
    summary({ skipped: 9, notImported: [{ name: 'Chrome (Work)', outcome: 'skipped', reason: "Found Chrome logins but couldn't unlock them – the keyring on this PC may differ from where Chrome saved them" }] }),
  ]);
  assert.deepEqual(lines, [
    '142 logins added (Chrome (Person 1)).',
    '9 skipped (Chrome (Work)).',
    "Found Chrome logins but couldn't unlock them – the keyring on this PC may differ from where Chrome saved them",
  ]);
  assert.deepEqual(reasonLines([summary({ notImported: [{ name: 'a.test', outcome: 'failed', reason: 'the vault could not store it' }] })]), ['a.test: the vault could not store it']);
});

test('first run: the saved-passwords card comes after About you and is the last one', () => {
  assert.deepEqual([...CARDS], ['ai', 'about', 'browsers']);
  assert.equal(nextStep('about'), 'browsers');
  assert.equal(nextStep('browsers'), 'done');
  assert.equal(previousStep('browsers'), 'about');
  assert.equal(stepText('browsers'), 'Step 3 of 3');
});
