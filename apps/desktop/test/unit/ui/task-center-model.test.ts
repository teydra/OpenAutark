// Pure task center rules of the UI (src/ui/tasks/center-model.ts): the recipient menu (agents,
// managers' branches, teams; archived agents left out; the active people when
// the owner's composer passes them – F-52; "Me" – B-041) and its labels, what the one field sends for its receiver chip and whose\n// assistant names its default (rebuild tasks P5), and which task message is only a reference.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Agent } from '../../../src/shared/model/org.ts';
import type { Person } from '../../../src/shared/model/people.ts';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import {
  ME_RECIPIENT, ME_TARGET, TO_TASKS, isReference, lineReceiver, recipientGroups, sameTarget,
  targetLabel,
} from '../../../src/ui/tasks/center-model.ts';
import { ownAssistant } from '../../../src/shared/model/assistant.ts';

const agent = (id: string, name: string, extra: Partial<Agent> = {}) => ({ id, name, role: '', ...extra }) as Agent;
const ORG = [
  agent('ag_mia', 'Mia', { role: 'Manager' }),
  agent('ag_vic', 'Vic', { role: 'Video editor', managerId: 'ag_mia', team: 'Video' }),
  agent('ag_ted', 'Ted', { managerId: 'ag_vic', team: 'video ' }),
  agent('ag_old', 'Old', { archivedAt: 1, team: 'Sales' }),
];

const view = (patch: Partial<TaskView> = {}): TaskView => ({
  id: 'task_1', kind: 'todo', conversationId: 'ch_inbox', messageId: 'msg_1', title: 'Cut the intro', notes: '', status: 'open', assigneeKind: 'team',
  createdBy: 'human', priority: 0, ledger: {}, sort: 0, rev: 1, createdAt: 10, updatedAt: 10,
  steps: [], progress: { done: 0, total: 0 }, conversationTitle: 'Inbox', running: false, ...patch,
});

test('recipients: agents by name, managers with reports as branches, teams by name – archived agents left out', () => {
  const groups = recipientGroups(ORG);
  assert.deepEqual(groups.agents.map((entry) => entry.label), ['Mia', 'Ted', 'Vic']);
  assert.deepEqual(groups.agents.find((entry) => entry.label === 'Vic')?.hint, 'Video editor');
  assert.deepEqual(groups.branches.map((entry) => [entry.label, entry.hint, entry.target.kind]), [['Mia', '2 agents', 'branch'], ['Vic', '1 agent', 'branch']]);
  assert.deepEqual(groups.teams.map((entry) => [entry.label, entry.hint, entry.target]), [['Video', '2 agents', { kind: 'team', id: 'Video' }]], 'one team, names folded');
});

test('recipient labels: Auto, the agent, a branch, a team – undefined once it is gone', () => {
  assert.equal(targetLabel(undefined, ORG), 'Auto');
  assert.equal(targetLabel({ kind: 'agent', id: 'ag_vic' }, ORG), 'Vic');
  assert.equal(targetLabel({ kind: 'branch', id: 'ag_mia' }, ORG), "Mia's branch");
  assert.equal(targetLabel({ kind: 'team', id: 'video' }, ORG), 'Video team');
  assert.equal(targetLabel({ kind: 'team', id: 'Ops team' }, [agent('ag_o', 'O', { team: 'Ops team' })]), 'Ops team', 'no "team team"');
  assert.equal(targetLabel({ kind: 'agent', id: 'ag_old' }, ORG), undefined, 'archived');
  assert.equal(targetLabel({ kind: 'branch', id: 'ag_ted' }, ORG), undefined, 'nobody reports to Ted');
  assert.equal(targetLabel({ kind: 'team', id: 'Sales' }, ORG), undefined, 'only an archived agent was in it');
  assert.equal(sameTarget({ kind: 'team', id: 'Video' }, { kind: 'team', id: 'video ' }), true);
  assert.equal(sameTarget({ kind: 'agent', id: 'ag_vic' }, { kind: 'branch', id: 'ag_vic' }), false);
});

const person = (id: string, name: string, extra: Partial<Person> = {}) => ({ id, name, title: '', status: 'active', owner: false, ...extra }) as Person;
const PEOPLE = [
  person('human', 'Sam Owner', { owner: true, title: 'CEO' }),
  person('per_zoe', 'Zoe Hart', { title: 'Designer' }),
  person('per_ben', 'Ben Vogt'),
  person('per_ina', 'Ina Invited', { status: 'invited' }),
  person('per_rod', 'Rod Removed', { status: 'revoked' }),
];

test("recipients: the active people only when passed (the owner's composer) – never the owner, an invited or a removed person", () => {
  assert.deepEqual(recipientGroups(ORG).people, [], 'no people unless the caller passes them');
  const groups = recipientGroups(ORG, PEOPLE);
  assert.deepEqual(groups.people, [
    { target: { kind: 'person', id: 'per_ben' }, label: 'Ben Vogt' },
    { target: { kind: 'person', id: 'per_zoe' }, label: 'Zoe Hart', hint: 'Designer' },
  ]);
  assert.deepEqual(groups.agents.map((entry) => entry.label), ['Mia', 'Ted', 'Vic'], 'agents unchanged');
  assert.equal(targetLabel({ kind: 'person', id: 'per_zoe' }, ORG, PEOPLE), 'Zoe Hart');
  assert.equal(targetLabel({ kind: 'person', id: 'per_zoe' }, ORG), undefined, 'without the people list (a phone): back to Auto');
  assert.equal(targetLabel({ kind: 'person', id: 'per_ina' }, ORG, PEOPLE), undefined, 'not joined yet');
  assert.equal(targetLabel({ kind: 'person', id: 'per_rod' }, ORG, PEOPLE), undefined, 'removed');
  assert.equal(targetLabel({ kind: 'person', id: 'human' }, ORG, PEOPLE), undefined, 'never the owner');
  assert.equal(sameTarget({ kind: 'person', id: 'per_zoe' }, { kind: 'agent', id: 'per_zoe' }), false);
});

test('"Me" (B-041): a recipient right after Auto that names the person, its label, never a colleague', () => {
  assert.deepEqual(ME_RECIPIENT, { target: { kind: 'me', id: 'human' }, label: 'Me', hint: '→ Tasks' });
  assert.equal(targetLabel(ME_TARGET, ORG), 'Me');
  assert.equal(targetLabel({ kind: 'me', id: 'per_zoe' }, ORG, PEOPLE), undefined, '"me" names the person only');
  assert.equal(sameTarget(ME_TARGET, { kind: 'person', id: 'human' }), false);
  assert.equal(TO_TASKS, '→ Tasks');
});

test('a task message is a reference when the task is anchored elsewhere', () => {
  assert.equal(isReference({ id: 'msg_inbox' }, view({ messageId: 'msg_owner' })), true, 'a task anchored in another chat');
  assert.equal(isReference({ id: 'msg_1' }, view()), false, 'the anchor is the task itself');
  assert.equal(isReference({ id: 'msg_x' }, view({ messageId: undefined })), true, 'B-054: a chat-free task shared here is a reference, never a second full card');
});

test('the receiver chip (rebuild tasks P5): nothing picked is the assistant – "Only me" while "AI helps" is off –, "Me" is "Only me", anyone else gets it', () => {
  assert.deepEqual(lineReceiver(undefined, true), { onlyMe: false }, 'no target: the runtime gives it to the assistant');
  assert.deepEqual(lineReceiver(undefined, false), { onlyMe: true });
  assert.deepEqual(lineReceiver(ME_TARGET, true), { onlyMe: true });
  assert.deepEqual(lineReceiver({ kind: 'agent', id: 'ag_vic' }, false), { target: { kind: 'agent', id: 'ag_vic' }, onlyMe: false });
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