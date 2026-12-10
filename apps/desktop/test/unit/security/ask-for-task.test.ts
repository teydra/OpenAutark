// 09.12.2026 (task 24.1.16, Sara's Gerda case on 0.3.42): the person's to-do for a permission ask names the agent's work
// task that waits for the answer (ledger.askedFor), so every list and header can say "Waits for you: allow a step" from the
// pending ask itself – no status is stored on the work task, and the line ends with the ask (answered, declined, released).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { agent, harness } from '../chat/harness.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { Security } from '../../../src/runtime/security/service.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

const root = path.resolve('ask-for-task-root');

function setup() {
  const h = harness();
  const settings = new SettingsStore({ db: h.db, bus: h.bus, clock: h.clock, env: { locale: 'en-US', timezone: 'UTC' } });
  settings.update({ profile: { name: 'Mia' }, security: securityDefaults('secure') } as never);
  const services = h.services as RuntimeServices;
  services.settings = settings;
  services.paths = { data: path.join(root, 'data'), workspace: path.join(root, 'Workforce'), resources: path.join(root, 'res'), temp: path.join(root, 'data', 'tmp') } as RuntimeServices['paths'];
  h.org.add(agent('ag_tom', 'Tom'));
  const sec = new Security({ services: () => services, waitMs: 5_000 });
  services.security = sec;
  return { ...h, sec };
}

const req = (extra: Partial<Parameters<Security['gate']>[0]> = {}) => ({ agentId: 'ag_tom', capability: 'commands' as const, summary: 'Run: ls ~', fingerprint: 'fp_1', ...extra });

test('the to-do of an ask made inside a work task names that task; an ask outside any task names none', async () => {
  const h = setup();
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' }).id;
  const inTask = h.sec.gate(req({ chatId: chat, taskId: 'task_work000001' }));
  const noTask = h.sec.gate(req({ fingerprint: 'fp_2', summary: 'Run: ls /tmp', chatId: chat }));
  const found = Object.fromEntries(h.tasks.todos(50).map((todo) => [todo.title, todo.ledger.askedFor]));
  assert.deepEqual(found, { 'Tom asks: Run: ls ~': 'task_work000001', 'Tom asks: Run: ls /tmp': undefined });
  for (const request of h.sec.requests()) h.sec.answer(request.id, 'decline');
  await Promise.all([inTask, noTask]);
});

test('the answer ends the to-do, so nothing points at the work task any more', async () => {
  const h = setup();
  const pending = h.sec.gate(req({ taskId: 'task_work000001' }));
  const [todo] = h.tasks.todos(50);
  assert.equal(todo.status, 'open');
  h.sec.answer(h.sec.requests()[0].id, 'once');
  await pending;
  assert.equal(h.tasks.get(todo.id)?.status, 'done');
});
