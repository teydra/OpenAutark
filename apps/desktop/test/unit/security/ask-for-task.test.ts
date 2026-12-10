// 09.12.2026 (task 24.1.16, Sara's Gerda case on 0.3.42): the person's to-do for a permission ask names the agent's work
// task that waits for the answer (ledger.askedFor), so every list and header can say "Waits for you: allow a step" from the
// pending ask itself – no status is stored on the work task, and the line ends with the ask (answered, declined, released).
// 10.12.2026 (Sara on public 0.3.44): "make yourself a task and list my Documents" – the step is held in the chat turn,
// which has no task, so the ask names the one to-do that turn made for itself.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { agent, harness } from '../chat/harness.ts';
import { ctxFor, setup as toolSetup, tool, WORKSPACE } from '../tools/helpers.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { Security } from '../../../src/runtime/security/service.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { waitingCards } from '../../../src/shared/model/waiting-cards.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';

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

/** A chat turn of Tom's as the run journal knows it: its chat, no task. */
function chatTurn(h: ReturnType<typeof setup>, chat: string): string {
  const run = { id: 'run_chat', agentId: 'ag_tom', conversationId: chat, startedAt: h.clock.now() };
  (h.services as RuntimeServices).runs = { get: (id: string) => (id === run.id ? run : undefined) } as unknown as RuntimeServices['runs'];
  return run.id;
}
const own = (h: ReturnType<typeof setup>, title: string, chat: string, assigneeId = 'ag_tom') =>
  h.tasks.create({ title, createdBy: 'ag_tom', assigneeKind: 'agent', assigneeId, conversationId: chat, doneWhen: 'listed' });
const askedFor = (h: ReturnType<typeof setup>) => h.tasks.todos(50).map((todo) => todo.ledger.askedFor);
const cards = (h: ReturnType<typeof setup>) =>
  waitingCards(new Map([...h.tasks.todos(50), ...h.tasks.list({ status: ['open', 'waiting'] })].map((task) => [task.id, task])).values(), h.clock.now());

test('Sara\'s sequence: tasks.add in a chat turn, then a held command – the ask names that to-do', async () => {
  const h = toolSetup();
  h.settings.update({ profile: { name: 'Mia' }, security: securityDefaults('secure') } as never);
  const services = h.services as RuntimeServices;
  services.paths = { data: path.join(root, 'data'), workspace: WORKSPACE, resources: path.join(root, 'res'), temp: path.join(root, 'data', 'tmp') } as RuntimeServices['paths'];
  const run = { id: 'run_1', agentId: 'ag_tom', conversationId: h.chat.id, startedAt: h.clock.now() };
  services.runs = { item: () => ({ id: 'ri_1' }), get: (id: string) => (id === run.id ? run : undefined) } as unknown as RuntimeServices['runs'];
  const security = new Security({ services: () => services, waitMs: 5_000 });
  services.security = security;
  const registry = new Registry({ services: () => services });
  for (const def of taskTools) registry.register(def);
  registry.register(tool('shell.exec', 'write_system', { needs: { gate: 'commands' }, describe: () => ({ summary: 'Run: ls ~/Documents', external: false }) }));
  const { services: _s, ...base } = ctxFor(h);

  await registry.call('tasks.add', { title: 'List my Documents', plan: [{ text: 'List the folder', done: false }] }, base, 'call_1');
  const [work] = h.tasks.list({ assigneeId: 'ag_tom', status: ['open'] });
  assert.equal(work.title, 'List my Documents');
  const held = registry.call('shell.exec', { command: 'ls Documents' }, base, 'call_2');
  for (let i = 0; i < 200 && !security.requests().length; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(h.tasks.todos(50).map((todo) => todo.ledger.askedFor), [work.id]);
  security.answer(security.requests()[0].id, 'once');
  await held;
});

test('that to-do then waiting on the person makes no second card next to the permission ask', async () => {
  const h = setup();
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' }).id;
  const runId = chatTurn(h, chat);
  const todo = own(h, 'List my Documents', chat);
  const held = h.sec.gate(req({ chatId: chat, runId }));
  // the held call gave up: Tom marks his to-do as waiting on the person
  h.tasks.update(todo.id, { status: 'waiting', waitingOn: { on: 'who', who: HUMAN_ID, why: 'Mia: may I read Documents?' } }, 'ag_tom');
  assert.deepEqual(cards(h), []);
  h.sec.answer(h.sec.requests()[0].id, 'once');
  await held;
  assert.equal(cards(h).length, 1); // a wait that outlives the ask is its own question again
});

test('no guess: a to-do from before the turn, one given to a colleague, or two of the turn\'s own are not named', async () => {
  const h = setup();
  h.org.add(agent('ag_lea', 'Lea'));
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' }).id;
  own(h, 'Old work', chat);
  const now = h.clock.now();
  h.clock.now = () => now + 1_000;
  const runId = chatTurn(h, chat);
  own(h, 'For Lea', chat, 'ag_lea');
  const first = h.sec.gate(req({ chatId: chat, runId }));
  own(h, 'One', chat);
  own(h, 'Two', chat);
  const second = h.sec.gate(req({ chatId: chat, runId, fingerprint: 'fp_2', summary: 'Run: ls /tmp' }));
  assert.deepEqual(askedFor(h), [undefined, undefined]);
  for (const request of h.sec.requests()) h.sec.answer(request.id, 'decline');
  await Promise.all([first, second]);
});
