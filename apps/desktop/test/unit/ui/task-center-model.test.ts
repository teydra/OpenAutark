// Pure task center rules of the UI (src/ui/tasks/center-model.ts): who "Give to…" offers (agents, archived ones left out;
// the active people when the owner's window passes them – F-52), and the member's assistant (shared/model/assistant.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Agent } from '../../../src/shared/model/org.ts';
import type { Person } from '../../../src/shared/model/people.ts';
import { recipientGroups } from '../../../src/ui/tasks/center-model.ts';
import { ownAssistant } from '../../../src/shared/model/assistant.ts';

const agent = (id: string, name: string, extra: Partial<Agent> = {}) => ({ id, name, role: '', ...extra }) as Agent;
const ORG = [
  agent('ag_mia', 'Mia', { role: 'Manager' }),
  agent('ag_vic', 'Vic', { role: 'Video editor', managerId: 'ag_mia', team: 'Video' }),
  agent('ag_ted', 'Ted', { managerId: 'ag_vic', team: 'video ' }),
  agent('ag_old', 'Old', { archivedAt: 1, team: 'Sales' }),
];

test('recipients: agents by name with their role, archived agents left out', () => {
  const groups = recipientGroups(ORG);
  assert.deepEqual(groups.agents.map((entry) => entry.label), ['Mia', 'Ted', 'Vic']);
  assert.deepEqual(groups.agents.find((entry) => entry.label === 'Vic'), { target: { kind: 'agent', id: 'ag_vic' }, label: 'Vic', hint: 'Video editor' });
});

const person = (id: string, name: string, extra: Partial<Person> = {}) => ({ id, name, title: '', status: 'active', owner: false, ...extra }) as Person;
const PEOPLE = [
  person('human', 'Sam Owner', { owner: true, title: 'CEO' }),
  person('per_zoe', 'Zoe Hart', { title: 'Designer' }),
  person('per_ben', 'Ben Vogt'),
  person('per_ina', 'Ina Invited', { status: 'invited' }),
  person('per_rod', 'Rod Removed', { status: 'revoked' }),
];

test("recipients: the active people only when passed (the owner's window) – never the owner, an invited or a removed person", () => {
  assert.deepEqual(recipientGroups(ORG).people, [], 'no people unless the caller passes them');
  const groups = recipientGroups(ORG, PEOPLE);
  assert.deepEqual(groups.people, [
    { target: { kind: 'person', id: 'per_ben' }, label: 'Ben Vogt' },
    { target: { kind: 'person', id: 'per_zoe' }, label: 'Zoe Hart', hint: 'Designer' },
  ]);
  assert.deepEqual(groups.agents.map((entry) => entry.label), ['Mia', 'Ted', 'Vic'], 'agents unchanged');
  const theirs = person('owner', 'Olga Owner', { fromEmployer: true });
  assert.deepEqual(recipientGroups(ORG, [theirs]).people, [], "the company's own, shown on an employee's PC, takes no task from there");
});

test('the member\'s assistant: hired as one and reporting to them – the shallowest, then the oldest', () => {
  const staff = [
    agent('ag_boss', 'Boss', { template: 'manager', createdAt: 1 }),
    agent('ag_sec', 'Sara', { template: 'secretary', managerId: 'ag_boss', createdAt: 3 }),
    agent('ag_ceo', 'Cleo', { template: 'ceo-assistant', createdAt: 5 }),
    agent('ag_gone', 'Gone', { template: 'secretary', archivedAt: 1, createdAt: 0 }),
    agent('ag_hers', 'Hanna', { template: 'secretary', managerId: 'per_anna0000001', createdAt: 2 }),
  ];
  assert.equal(ownAssistant(staff, 'human')?.id, 'ag_ceo', 'the owner\'s: the shallowest, then the oldest; an archived one never');
  assert.equal(ownAssistant(staff, 'per_anna0000001')?.id, 'ag_hers', 'a colleague\'s own');
  assert.equal(ownAssistant(staff.slice(0, 1), 'human'), undefined);
});
