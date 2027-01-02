// Prompt fragment tests: generated from the catalog, tiered, small, deterministic.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockHelp, blockPrompt, helpTopics } from '../../../src/shared/blocks/prompt.ts';
import { CATALOG } from '../../../src/shared/blocks/catalog.ts';
import { parseDuration, toNumber } from '../../../src/shared/blocks/coerce.ts';

/** Rough token estimate (~4 chars per token for English prose + JSON-ish signatures). */
const tokens = (text: string): number => Math.ceil(text.length / 4);

test('parseDuration reads ISO, shorthand and words', () => {
  assert.equal(parseDuration('PT1H30M'), 5_400_000);
  assert.equal(parseDuration('P1D'), 86_400_000);
  assert.equal(parseDuration('90s'), 90_000);
  assert.equal(parseDuration('1h30m'), 5_400_000);
  assert.equal(parseDuration('10 minutes'), 600_000);
  assert.equal(parseDuration('2 Stunden'), 7_200_000);
  assert.equal(parseDuration('1 hour and 5 min'), 3_900_000);
  assert.equal(parseDuration('1,5 h'), 5_400_000);
  assert.equal(parseDuration('300'), 300_000);
  assert.equal(parseDuration('PT'), undefined);
  assert.equal(parseDuration('later'), undefined);
  assert.equal(parseDuration('5 bananas'), undefined);
});

test('toNumber handles locales and suffixes', () => {
  assert.equal(toNumber('1,234.5'), 1234.5);
  assert.equal(toNumber('1.234,5'), 1234.5);
  assert.equal(toNumber('1.2k'), 1200);
  assert.equal(toNumber('€ 12'), 12);
  assert.equal(toNumber('abc'), undefined);
});
