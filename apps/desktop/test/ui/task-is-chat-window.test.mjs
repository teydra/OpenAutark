// Electron window check of 2.1.103 (Stanislaus, 22.12.2026: "you tap a task and are in its chat, not in this odd small
// overview") with the fake engine in an isolated profile, at PC and at phone width. The to-dos are parts of one quest; each
// has its own chat, where its message, the person's answer and the agent's reply stand:
//   * the list shows each task's title and its overview – the first paragraph of the agent's message – and not the rest;
//   * a click on a task shows its chat at the agent's message, whole, with no details view over or beside it – also for a
//     to-do from before that has no message of its own yet, and for one the person made themselves, which never gets one;
//   * the message an older to-do gets at the first start with this version rings nobody and starts no agent its words name;
//   * the person's button – a choice, a form, a plain Done tapped twice – is one message of theirs in that chat, the agent
//     answers it like a typed one, and the task leaves the list.
// Run: npm run build && node --test test/ui/task-is-chat-window.test.mjs   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('a task is a chat: its overview in the list, one tap to its chat, its button as the person\'s message', { timeout: 420_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-task-is-chat-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const env = testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' });
  env.WORKFORCE_FEEDBACK_RECEIVER = path.join(profile, 'no-receiver.json');
  let app, rpc, page;
  const start = async () => {
    const launchedAt = Date.now(); // the second start must not read the first one's runtime.json
    app = await electron.launch({ executablePath: electronPath, args: [root], cwd: root, timeout: 60_000, env });
    page = await app.firstWindow();
    await page.waitForSelector('.shell', { timeout: 60_000 });
    const info = await runtimeInfo(profile, 60_000, launchedAt);
    rpc = await connect(info.port, info.token, 'cli');
    await rpc.call('settings.update', { onboarding: { step: 'done' } });
  };
  const stop = async () => { rpc?.close?.(); await app?.close().catch(() => undefined); };
  t.after(async () => {
    await stop();
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  const until = async (what, check) => {
    for (let i = 0; i < 120; i++) { const hit = await check(); if (hit) return hit; await sleep(500); }
    throw new Error(`waited 60 s for ${what}`);
  };

  // ---- the agent asks: a choice, a form and a plain to-do in one quest; an older to-do there has no message of its own
  await start();
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const ava = await rpc.call('agents.create', { name: 'Ava', role: 'Researcher', managerId: manager.id });
  const chat = await rpc.call('chats.create', { title: 'Bakery', agentIds: [manager.id] });
  const save = async (args) => {
    await rpc.call('messages.send', { conversationId: chat.id, body: `Please [[tool:tasks.save ${JSON.stringify(args)}]]` });
    return until(`"${args.title}"`, async () => (await rpc.call('tasks.list', { includeSteps: true })).find((task) => task.title === args.title));
  };
  const quest = await save({ title: 'New website for the bakery', quest: 'new', doneWhen: 'The new page is online' });
  const ask = (title, notes, more = {}) => save({ title, notes, quest: quest.id, for: 'person', ...more });
  const choice = await ask('Which logo goes on the new website?', 'Two logos are ready. I build the header with the one you pick.\n\nThe bread sign is known in town since 1987.',
    { ask: { type: 'choice', options: [{ label: 'Bread sign' }, { label: 'Wheat ear' }] } });
  const form = await ask('What are the opening hours over Christmas?', 'The hours go on the start page.\n\nLast year you were closed from 24 to 26 December.',
    { ask: { type: 'form', fields: [{ name: 'dec24', label: '24 December', type: 'text' }] } });
  const plain = await ask('Call the printer about the paper bags', 'The bags run out on Thursday.\n\nThe number is on the old invoice.');
  await stop();
  const old = { id: 'task_oldone01', title: 'Check the imprint with the tax adviser' };
  const own = { id: 'task_oldown01', title: 'Measure the shop window' }; // the person's own part of the agent's quest
  const db = new DatabaseSync(path.join(profile, 'workforce.db'), { timeout: 5000 });
  const at = Date.now() - 20 * 86_400_000;
  const insert = db.prepare(`INSERT INTO tasks (id, parent_id, kind, title, notes, status, assignee_kind, created_by, created_at, updated_at) VALUES (?, ?, 'todo', ?, ?, 'open', 'human', ?, ?, ?)`);
  insert.run(old.id, quest.id, old.title, 'The imprint needs the right tax number.\n\nMs Berger answers calls in the morning, @Ava has her number.', manager.id, at, at);
  insert.run(own.id, quest.id, own.title, 'The foil is cut to size.\n\nThe ladder stands in the cellar.', 'human', at, at);
  const runs = () => db.prepare('SELECT COUNT(*) AS n FROM runs WHERE agent_id = ?').get(ava.id).n;
  const before = runs();
  await start();
  t.after(() => db.close());

  const width = (w, h) => app.evaluate(({ BrowserWindow }, [x, y]) => {
    const [win] = BrowserWindow.getAllWindows(); win.setMinimumSize(320, 480); win.setContentSize(x, y);
  }, [w, h]);
  const row = (task) => page.locator(`.tasks-list li[data-task-id="${task.id}"]`);
  const list = async () => { await page.evaluate(() => { location.hash = '#/tasks'; }); await page.locator('.tasks-list li').first().waitFor({ timeout: 20_000 }); };
  const lines = page.locator('.chat-view article.message');
  /** A click on the task's title in the list: its chat stands there, at the agent's message, and nothing else opened. */
  const open = async (task, rest) => {
    await row(task).locator('.todo-open').click();
    await lines.filter({ hasText: rest }).waitFor({ timeout: 20_000 });
    await until(`"${task.title}" in view`, () => lines.filter({ hasText: rest }).evaluate((line) => {
      const box = line.getBoundingClientRect(), view = line.closest('.message-scroller').getBoundingClientRect();
      return box.top >= view.top && box.bottom <= view.bottom;
    }));
    assert.equal(await page.locator('.chat-panel').count(), 0, `"${task.title}": no details view`);
  };
  const room = (task) => rpc.call('messages.list', { conversationId: task.id, limit: 100 });
  const answers = async (task) => (await room(task)).filter((line) => line.kind === 'answer');
  /** The person's answer to `task`: one message of theirs that shows in the chat, answered by the agent, off the list. */
  const answered = async (task, words) => {
    await lines.filter({ hasText: words }).last().waitFor({ timeout: 20_000 });
    const line = await until('the answer', async () => (await answers(task))[0]);
    await until('the agent\'s answer', async () => (await room(task)).some((item) => item.authorId === manager.id && item.kind === 'text' && item.seq > line.seq));
    assert.equal((await answers(task)).length, 1, `"${task.title}": one message`);
    assert.equal(line.authorKind, 'human');
    await list();
    await row(task).waitFor({ state: 'detached', timeout: 20_000 });
  };

  const oldLine = await until('the older to-do\'s message', async () => (await room(old)).find((line) => line.authorKind === 'agent'));
  assert.equal(oldLine.authorId, manager.id);
  assert.equal(oldLine.silent, true, 'written at the start: it rings nobody');

  // ---- PC width: the list, a choice, the older to-dos
  await width(1280, 860);
  await list();
  for (const [task, first, rest] of [[choice, 'I build the header', '1987'], [form, 'on the start page', 'Last year'], [plain, 'run out on Thursday', 'old invoice'], [old, 'right tax number', 'Ms Berger'], [own, 'cut to size', 'ladder']]) {
    const text = await row(task).innerText();
    assert.ok(text.includes(task.title) && text.includes(first), `the list shows the overview: ${text}`);
    assert.ok(!text.includes(rest), `the rest stands only in the chat: ${text}`);
  }
  await page.screenshot({ path: path.join(shots, '01-pc-list.png') });
  await open(old, 'Ms Berger answers calls');
  await list();
  await open(own, 'The ladder stands in the cellar');
  await page.screenshot({ path: path.join(shots, '02-pc-own.png') });
  assert.equal(runs(), before, 'Ava, named in the older to-do, was not started');
  await list();
  await open(choice, 'known in town since 1987');
  await page.screenshot({ path: path.join(shots, '02-pc-choice.png') });
  await list(); // its button in the list, tapped twice, is the same one message in the chat
  await row(choice).locator('.w-option', { hasText: 'Wheat ear' }).dblclick();
  await until('the answer', async () => (await answers(choice)).length === 1);
  await open(form, 'closed from 24 to 26 December');
  assert.equal(await lines.filter({ hasText: 'Wheat ear' }).count(), 0, 'another to-do of the quest shows its own lines only');
  await page.evaluate((id) => { location.hash = `#/tasks/${id}`; }, choice.id);
  await answered(choice, 'Wheat ear');

  // ---- phone width: a plain to-do's Done, tapped twice, and a form
  await width(390, 844);
  await list();
  await page.screenshot({ path: path.join(shots, '03-phone-list.png') });
  await open(plain, 'The number is on the old invoice');
  await page.screenshot({ path: path.join(shots, '04-phone-plain.png') });
  await page.locator(`.todo-line[data-task-id="${plain.id}"]`).getByRole('button', { name: 'Done' }).dblclick();
  await answered(plain, 'Done');
  await open(form, 'closed from 24 to 26 December');
  await page.locator('.chat-view .answer-field textarea').fill('8 to 13');
  await page.locator('.chat-view .answer-field button[type="submit"]').click();
  await answered(form, '8 to 13');
  await page.screenshot({ path: path.join(shots, '05-phone-list-after.png') });
  await open(old, 'Ms Berger answers calls');
  await list();
  await open(own, 'The ladder stands in the cellar'); // the person's own part: its text, and its Done under it
  await page.screenshot({ path: path.join(shots, '06-phone-own.png') });
  await page.locator(`.task-start-tool [data-task-id="${own.id}"]`).getByRole('button', { name: 'Done' }).dblclick();
  await until('the own part done', async () => (await rpc.call('tasks.get', { id: own.id })).status === 'done');
  await list();
  await row(own).waitFor({ state: 'detached', timeout: 20_000 });
});
