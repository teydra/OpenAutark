// Team tree drop and colleague-picker rules.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Person } from '../../../src/shared/model/people.ts';
import { colleagues, people as peopleSignal } from '../../../src/ui/lib/people.ts';
import { dropChange } from '../../../src/ui/team/drop-model.ts';

const agent = (id: string, managerId?: string, archivedAt?: number) => ({ id, ...(managerId ? { managerId } : {}), ...(archivedAt ? { archivedAt } : {}) });
const person = (id: string, extra: { managerId?: string; owner?: boolean; fromEmployer?: true } = {}) => ({ id, owner: extra.owner ?? id === 'human', ...extra });

const agents = [agent('jonas'), agent('social', 'jonas'), agent('writer', 'social'), agent('old', undefined, 5)];
const people = [person('human'), person('per_momo00000', { managerId: 'human' }), person('per_lea0000000', { managerId: 'writer' }), person('owner', { fromEmployer: true })];

test('an agent dropped on an agent reports to it', () => {
  assert.deepEqual(dropChange({ kind: 'agent', id: 'writer' }, { kind: 'agent', id: 'jonas' }, agents, people), { agentId: 'writer', managerId: 'jonas' });
});

test('a person dropped on an agent makes that agent theirs; an agent dropped on a person reports to them', () => {
  assert.deepEqual(dropChange({ kind: 'person', id: 'per_momo00000' }, { kind: 'agent', id: 'jonas' }, agents, people), { agentId: 'jonas', managerId: 'per_momo00000' });
  assert.deepEqual(dropChange({ kind: 'agent', id: 'social' }, { kind: 'person', id: 'per_momo00000' }, agents, people), { agentId: 'social', managerId: 'per_momo00000' });
});

test('the owner as the new manager is the top (cleared)', () => {
  assert.deepEqual(dropChange({ kind: 'agent', id: 'social' }, { kind: 'person', id: 'human' }, agents, people), { agentId: 'social', managerId: null });
  assert.equal(dropChange({ kind: 'person', id: 'human' }, { kind: 'agent', id: 'jonas' }, agents, people), null, 'already at the top');
});

test('no drop onto itself, into a loop, as a no-op or with archived agents', () => {
  assert.equal(dropChange({ kind: 'agent', id: 'jonas' }, { kind: 'agent', id: 'jonas' }, agents, people), null);
  assert.equal(dropChange({ kind: 'agent', id: 'jonas' }, { kind: 'agent', id: 'writer' }, agents, people), null, 'jonas under its own report');
  assert.equal(dropChange({ kind: 'person', id: 'per_lea0000000' }, { kind: 'agent', id: 'jonas' }, agents, people), null, 'Lea reports up to jonas already: jonas cannot report to her');
  assert.equal(dropChange({ kind: 'agent', id: 'social' }, { kind: 'agent', id: 'jonas' }, agents, people), null, 'already its manager');
  assert.equal(dropChange({ kind: 'agent', id: 'social' }, { kind: 'agent', id: 'old' }, agents, people), null);
  assert.equal(dropChange({ kind: 'person', id: 'per_momo00000' }, { kind: 'person', id: 'human' }, agents, people), null, 'person onto person is no drop');
});

test('a company colleague on an employee PC is read-only', () => {
  assert.equal(dropChange({ kind: 'person', id: 'owner' }, { kind: 'agent', id: 'jonas' }, agents, people), null);
  assert.equal(dropChange({ kind: 'agent', id: 'jonas' }, { kind: 'person', id: 'owner' }, agents, people), null);
});

test('a company colleague (fromEmployer) is in no chat picker and offers no New chat or Message', () => {
  const row = (id: string, extra: Partial<Person> = {}) => ({ id, name: id, title: '', avatar: { kind: 'initials', value: 'x' }, status: 'active', owner: false, scopes: { spaces: 'all', startChats: true, assignAgents: true }, createdAt: 0, updatedAt: 0, ...extra } as Person);
  peopleSignal.value = [row('human', { owner: true }), row('per_momo00000'), row('owner', { fromEmployer: true }), row('per_ceo000000', { fromEmployer: true })];
  assert.deepEqual(colleagues().map((person) => person.id), ['per_momo00000']);
  peopleSignal.value = [];
  const src = (file: string) => readFileSync(new URL(`../../../src/ui/team/${file}`, import.meta.url), 'utf8');
  assert.match(src('menus.ts'), /person\.status === 'active' && !person\.fromEmployer && directReachable\(\)/);
});
