// Tasks open directly on the list; the team works out ownership. Also checks the member's assistant.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Agent } from '../../../src/shared/model/org.ts';
import { ownAssistant } from '../../../src/shared/model/assistant.ts';

const agent = (id: string, name: string, extra: Partial<Agent> = {}) => ({ id, name, role: '', ...extra }) as Agent;
const source = (file: string) => readFileSync(new URL('../../../src/ui/tasks/' + file, import.meta.url), 'utf8');

test('ordinary rows and questions open without a task menu on mobile or desktop', () => {
  const row = source('TodoRow.tsx');
  assert.doesNotMatch(row, /menuOfTask|[Cc]ontextMenu|aria-haspopup|MoreButton/);
  assert.match(row, /onClick=\{open\}/);
  assert.match(row, /tick\(task\)/);
  assert.doesNotMatch(row, /todo-check/, 'one button "Done", no circle (Stanislaus, 30.12.2026)');
});

test('the chat still offers personal actions, never a roster for assigning work', () => {
  const chat = source('task-menu.ts');
  assert.doesNotMatch(chat, /Give to|Autark picks|recipientGroups|tasks\.give|people\.value|agents\.value/);
  assert.match(chat, /tasks\.undoFiles/);
  assert.match(chat, /tasks\.pause/);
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
