// End-to-end flows over the real headless runtime (demo engine, temp profile):
//  1. Agents may do everything (Umbau Einfachheit): an agent's command runs at once – no approval to-do.
//  2. One tier: the phone page's socket manages agents, chats and appearance and answers a secret form field (PM6: the
//     PC stores the value, the agent gets a handle). identity-sync P5/P8: phones join with a code and talk over their link
//     with the scope their row gives (scope and removal:
//     test/unit/phones); the browser pairing link, its exchange and device tokens went – the socket here is the profile's
//     token on loopback (lib/runtime-client.mjs phoneClient).
//  3. Restart: chats, tasks and agents survive a runtime restart on the same data dir.
// Run: npm run build && node --test test/e2e/runtime-flows.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MESSAGE_EVENTS, phoneClient, startRuntime } from './lib/runtime-client.mjs';

const finalFrom = (chatId, agentId, pattern) => (message) =>
  message.conversationId === chatId && message.authorId === agentId && message.state === 'final' && pattern.test(message.body);

async function managerChat(client, title) {
  const manager = (await client.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await client.call('chats.create', { title, agentIds: [manager.id] });
  await client.call('events.subscribe', { topics: ['chats', 'tasks', 'org', `chat:${chat.id}`] });
  return { manager, chat };
}

test('agents may do everything: a command runs at once, no approval to-do', { timeout: 180_000 }, async (t) => {
  const runtime = await startRuntime();
  t.after(() => runtime.stop());
  const { client } = runtime;
  const { manager, chat } = await managerChat(client, 'No approvals');

  await client.call('messages.send', { conversationId: chat.id, body: 'Run it [[tool:shell.exec {"command":"echo approved-run"}]]' });
  const reply = await client.waitFor(MESSAGE_EVENTS, finalFrom(chat.id, manager.id, /shell\.exec/), 90_000);
  assert.match(reply.body, /approved-run/, 'the command ran at once');
  const approvals = (await client.call('todos.list')).filter((task) => task.widget?.type === 'approve' && task.createdBy === 'system');
  assert.deepEqual(approvals, [], 'no binding approval card');
});

test('one tier: the phone page manages agents and chats and answers a secret form field', { timeout: 120_000 }, async (t) => {
  const runtime = await startRuntime();
  t.after(() => runtime.stop());
  const { client } = runtime;
  const full = await phoneClient(runtime);
  t.after(() => full.close());

  // Hire, chat, rename, models/usage/modes/knowledge reads, appearance.
  assert.ok((await full.call('agents.templates')).length > 0, 'templates reach the phone');
  const hired = await full.call('agents.create', { name: 'Phone Hire' });
  assert.equal(hired.name, 'Phone Hire');
  const chat = await full.call('chats.create', { title: 'From the phone', agentIds: [hired.id] });
  assert.equal((await full.call('chats.update', { id: chat.id, title: 'Renamed on the phone' })).title, 'Renamed on the phone');
  assert.ok(Array.isArray(await full.call('models.list')));
  assert.ok(Array.isArray(await full.call('usage.list')));
  assert.ok((await full.call('modes.list')).length > 0, 'modes reach the phone');
  assert.ok(Array.isArray(await full.call('skills.list')));
  assert.ok(Array.isArray((await full.call('knowledge.list', {})).items));
  assert.equal((await full.call('settings.update', { preferences: { theme: 'dark' } })).preferences.theme, 'dark');
  assert.ok(Array.isArray(await full.call('accounts.list')), 'B-078: accounts reach the phone on a secure transport');
  await full.call('ui.saveDraft', { conversationId: chat.id, text: 'Half a thought' });
  assert.equal((await full.call('ui.state')).drafts[chat.id], 'Half a thought');

  // PM6: an agent asks for a login in a form; the phone types the secret (loopback is a secure transport). The PC
  // stores it in the catalog for every agent, saved from the domain (29.10.2026: no binding); only the handle reaches
  // the to-do, the chat and the agent.
  await client.call('events.subscribe', { topics: ['chats', `chat:${chat.id}`] });
  // 04.12.2026 (A3 rule 3, catalog.ts askProblem): an ask that becomes the person's to-do says what and why – a title of
  // at least 12 characters and the text around it.
  const form = { type: 'form', title: 'Login for the shop account', fields: [{ name: 'user', label: 'User' }, { name: 'password', label: 'Password', kind: 'secret', domain: 'login.shop.example', required: true }] };
  await client.call('messages.send', { conversationId: chat.id, body: `Ask me for the login, the order waits for it [[ui:${JSON.stringify(form)}]]` });
  await client.waitFor(MESSAGE_EVENTS, finalFrom(chat.id, hired.id, /```ui/), 60_000);
  let ask;
  for (let i = 0; i < 40 && !ask; i++) {
    ask = (await full.call('todos.list')).find((item) => item.widget?.type === 'form' && item.widget.title === form.title);
    if (!ask) await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.ok(ask, 'the form reaches the phone\'s list');
  await full.call('tasks.finish', { id: ask.id, answer: { values: { user: 'ada', password: 'Phone-typed-Secret-42' } } });
  const stored = (await client.call('secrets.list')).find((entry) => entry.label === `${form.title} · Password`);
  assert.ok(stored, 'stored in the vault');
  const done = await client.call('tasks.get', { id: ask.id });
  assert.equal(done.status, 'done');
  assert.ok(JSON.stringify(done).includes(`secret://${stored.id}`), 'the to-do keeps the handle');
  const seen = JSON.stringify([done, await client.call('messages.list', { conversationId: chat.id })]);
  assert.ok(!seen.includes('Phone-typed-Secret-42'), 'the value is nowhere in the to-do or the chat');
});

test('restart keeps chats, tasks and agents', { timeout: 120_000 }, async (t) => {
  const first = await startRuntime({ keepData: true });
  const { client } = first;
  const { manager, chat } = await managerChat(client, 'Persistence');
  await client.call('messages.send', { conversationId: chat.id, body: 'Note [[tool:tasks.add {"title":"Survives restart"}]] [[tool:tasks.add {"title":"Sign the shop lease","for":"person"}]]' });
  const task = await client.waitFor('task.upserted', (item) => item.title === 'Survives restart', 90_000);
  const mine = await client.waitFor('task.upserted', (item) => item.title === 'Sign the shop lease' && item.assigneeKind === 'human', 90_000);
  await client.waitFor(MESSAGE_EVENTS, finalFrom(chat.id, manager.id, /tasks\.add/), 90_000);
  await first.stop();

  const second = await startRuntime({ dataDir: first.dataDir });
  t.after(() => second.stop());
  const chats = await second.client.call('chats.list');
  assert.ok(chats.some((item) => item.id === chat.id), 'the chat is still there');
  // A task an agent makes from a chat lives in no chat (tasks rebuild P2: the chat is its origin), so it is read by its
  // id and on the list of all tasks, not under the chat.
  const kept = await second.client.call('tasks.get', { id: task.id });
  assert.deepEqual([kept.title, kept.assigneeId, kept.origin?.source], ['Survives restart', manager.id, `chat:${chat.id}`], 'the task is still there');
  assert.ok((await second.client.call('tasks.list', {})).some((item) => item.id === task.id), 'and on the list of tasks');
  assert.ok((await second.client.call('todos.list')).some((item) => item.id === mine.id), "the person's to-do is still on their list");
  const agents = await second.client.call('agents.list');
  assert.equal(agents.filter((agent) => agent.template === 'manager').length, 1, 'no second manager is seeded');
});
