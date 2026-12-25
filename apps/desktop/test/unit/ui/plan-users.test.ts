// "Who uses it" on a plan's row (ui/settings/plan-users.ts): which choices there are, which one a plan has, and what is sent.
// Owns: these assertions only.

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Person } from '../../../src/shared/model/people.ts';
import { people } from '../../../src/ui/lib/people.ts';
import { planUsers, usersPatch } from '../../../src/ui/settings/plan-users.ts';

const person = (id: string, more: Partial<Person>): Person => ({ id, name: id, status: 'active', ...more }) as Person;
const ME = person('human', { role: 'ceo' });
const values = (): string[] => planUsers({}).options.map((one) => one.value);
afterEach(() => { people.value = []; });

test('"CEOs" is there only where another CEO works, not for a member, one who left, or the CEO of an employer', () => {
  people.value = [ME, person('per_member', { role: 'member' }), person('per_left', { role: 'ceo', status: 'revoked' }), person('per_boss', { role: 'ceo', fromEmployer: true })];
  assert.deepEqual(values(), ['me', 'everyone']);
  assert.doesNotMatch(planUsers({}).title, /CEO/);
  people.value = [ME, person('per_second', { role: 'ceo' })];
  assert.deepEqual(values(), ['me', 'ceos', 'everyone']);
  assert.match(planUsers({}).title, /CEOs: the other CEOs too/);
});

test('a plan that is kept but names nobody is the CEOs\' where there are several, and "Only me" where there is one', () => {
  const plans = [{}, { thisPcOnly: true }, { thisPcOnly: true, onlyFor: { was: 'per_second', at: 2 } }, { thisPcOnly: true, onlyFor: { ref: 'human', at: 1 } }];
  people.value = [ME];
  assert.deepEqual(plans.map((plan) => planUsers(plan).value), ['everyone', 'me', 'me', 'me']);
  people.value = [ME, person('per_second', { role: 'ceo' })];
  assert.deepEqual(plans.map((plan) => planUsers(plan).value), ['everyone', 'ceos', 'ceos', 'me']);
});

test('the choice as it is sent: "ceos" only where it is meant', () => {
  assert.deepEqual((['me', 'ceos', 'everyone'] as const).map(usersPatch), [{ thisPcOnly: true }, { thisPcOnly: true, ceos: true }, { thisPcOnly: false }]);
});
