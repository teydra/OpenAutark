// An answer is keyed by a form field's name and a choice option's value: two that end up the same are refused.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIMITS } from '../../../src/shared/blocks/catalog.ts';
import { validateBlock } from '../../../src/shared/blocks/validate.ts';

function refused(block: unknown): string {
  const result = validateBlock(block);
  return result.ok ? assert.fail(`expected a refusal, got: ${JSON.stringify(result.block)}`) : result.error;
}

test('form: two fields whose names end up the same are refused', () => {
  const form = (...fields: unknown[]) => ({ type: 'form', fields });
  const said = 'two fields end up with the same "name" (only a-z, 0-9, _ and - count) in form';
  assert.equal(refused(form({ name: 'billing address', label: 'Billing' }, { name: 'billing-address', label: 'Shipping' })), said);
  assert.equal(refused(form('Address', 'address:')), said);
  // Fields with nothing to show are dropped before the check.
  assert.equal(validateBlock(form('A', {}, {})).ok, true);
});

test('choice: two options with the same value are refused, before a deadline can take one', () => {
  const choice = (options: unknown[], extra = {}) => ({ type: 'choice', question: 'Which colour?', options, ...extra });
  const said = 'two options have the same "value" (an option without one uses its label) in choice';
  const twice = [{ label: 'Blue', value: 'blue' }, { label: 'Green', value: 'blue', recommended: true }];
  assert.equal(refused(choice(twice, { deadline: 'PT2H' })), said);
  assert.equal(refused(choice(['Blue', { label: 'Green', value: 'Blue' }])), said);
  // An option cut by the cap does not count.
  const many = Array.from({ length: LIMITS.choiceOptions }, (_, i) => `o${i}`);
  assert.equal(validateBlock(choice([...many, 'o0'])).ok, true);
});
