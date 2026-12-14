// Colleague-picker rules.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Person } from '../../../src/shared/model/people.ts';
import { colleagues, people as peopleSignal } from '../../../src/ui/lib/people.ts';

test('a company colleague (fromEmployer) is in no chat picker and offers no New chat or Message', () => {
  const row = (id: string, extra: Partial<Person> = {}) => ({ id, name: id, title: '', avatar: { kind: 'initials', value: 'x' }, status: 'active', owner: false, scopes: { spaces: 'all', startChats: true, assignAgents: true }, createdAt: 0, updatedAt: 0, ...extra } as Person);
  peopleSignal.value = [row('human', { owner: true }), row('per_momo00000'), row('owner', { fromEmployer: true }), row('per_ceo000000', { fromEmployer: true })];
  assert.deepEqual(colleagues().map((person) => person.id), ['per_momo00000']);
  peopleSignal.value = [];
  const src = (file: string) => readFileSync(new URL(`../../../src/ui/team/${file}`, import.meta.url), 'utf8');
  assert.match(src('menus.ts'), /person\.status === 'active' && !person\.fromEmployer && directReachable\(\)/);
});
