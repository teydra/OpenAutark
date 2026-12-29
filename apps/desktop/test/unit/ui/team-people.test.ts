// ui/team/org-state.ts teamPeople: whom the Team screen lists, out of the people the app knows.
// Owns: these assertions. Never: a window or a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Person } from '../../../src/shared/model/people.ts';
import { people, personName } from '../../../src/ui/lib/people.ts';
import { teamPeople } from '../../../src/ui/team/org-state.ts';

const person = (id: string, name: string, extra: Partial<Person> = {}): Person => ({
  id, name, title: '', avatar: { kind: 'initials', value: '' }, status: 'active', owner: id === 'human',
  scopes: { spaces: 'all', startChats: true, assignAgents: true }, createdAt: 0, updatedAt: 0, ...extra,
});

test('the Team screen leaves out an entry that only names old lines; its name is still found', () => {
  people.value = [person('human', 'Stan'), person('per_max', 'Max'), person('owner', 'Max', { fromEmployer: true, nameOnly: true })];
  assert.deepEqual(teamPeople.value.map((one) => one.id), ['human', 'per_max']);
  assert.equal(personName('owner'), 'Max');
});
