// Electron window check of "Team activity" (C1) with the demo engine in an isolated test profile:
//   * the Manager opens a room without the human (chat.create) and adds a to-do of its own (tasks.add), finished; the human
//     leaves another chat; a to-do of the person's own (tasks rebuild P2: a task never enters a chat – there is no To-do
//     chat to make; the checks below hold that nothing called To-do shows);
//   * after a window reload the collapsed "Team activity" section still lists both rooms (they are
//     not in the main list) and no To-do chat appears in any list;
//   * the command palette finds the room (hint "Team activity") but never the To-do chat;
//   * screenshots light, dark and 640×480; no renderer errors.
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const exactly = (text) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);

test('Team activity: agent rooms stay listed after a reload; the To-do chat is in no list', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-team-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await app.close().catch(() => undefined);
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });

  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => { const [win] = BrowserWindow.getAllWindows(); win.setMinimumSize(320, 480); win.setSize(w, h); }, [width, height]);
  await size(1280, 820);
  const go = (hash) => page.evaluate((target) => { location.hash = target; }, hash);
  const shot = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };

  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } }); // B-044: past the first-run layer (first-run-window covers it)
  await rpc.call('events.subscribe', { topics: ['chats', 'tasks'] });
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  assert.ok(manager, 'seed Manager exists');
  const first = (await rpc.call('chats.list'))[0];

  // The Manager opens a room without the human and finishes a task there.
  await rpc.call('messages.send', { conversationId: first.id, body: `Open a room [[tool:chat.create {"title":"Launch research","members":["${manager.id}"]}]]` });
  const room = await rpc.waitFor('conversation.upserted', (chat) => chat.title === 'Launch research', 90_000);
  // Quests round 20.11.2026: an agent's to-do (tasks.add) belongs to no chat it names – it is the Manager's own.
  await rpc.call('messages.send', { conversationId: first.id, body: 'Plan it [[tool:tasks.add {"title":"Compare venues","doneWhen":"Three venues compared"}]]' });
  const task = await rpc.waitFor('task.upserted', (item) => item.title === 'Compare venues', 90_000);
  assert.equal(task.assigneeId, manager.id, 'the Manager\'s own to-do');
  await rpc.call('tasks.finish', { id: task.id });

  // A notice can still be on screen when the person leaves its chat on another device.
  const left = await rpc.call('chats.create', { title: 'Old project', agentIds: [manager.id] });
  const ownRow = page.locator('.chat-list .chat-rows .row-title', { hasText: 'Old project' });
  const fromOtherChat = async (text) => {
    await go('#/chat/' + first.id);
    await page.waitForFunction((id) => location.hash === '#/chat/' + id, first.id);
    await ownRow.waitFor({ timeout: 15_000 });
    const body = 'Please [[tool:chat.send ' + JSON.stringify({ to: left.id, text, push: true }) + ']]';
    await rpc.call('messages.send', { conversationId: first.id, body });
    const note = page.locator('.status-note[data-notice^="toast-"]', { hasText: text });
    const open = note.getByRole('button', { name: 'Open', exact: true });
    await open.waitFor({ timeout: 20_000 });
    return { note, open };
  };
  const current = await fromOtherChat('First venue confirmed');
  await current.open.click();
  await page.waitForFunction((id) => location.hash === '#/chat/' + id, left.id);
  await current.note.waitFor({ state: 'detached' });
  const stale = await fromOtherChat('Second venue confirmed');
  await rpc.call('chats.members', { id: left.id, remove: ['human'] });
  await ownRow.waitFor({ state: 'detached', timeout: 5_000 });
  await stale.open.waitFor({ state: 'detached', timeout: 5_000 });
  assert.ok(await stale.note.isVisible(), 'Open was removed before the notice expired');
  assert.equal(await page.evaluate(() => location.hash), '#/chat/' + first.id);
  await stale.note.getByRole('button', { name: 'Dismiss' }).click();
  await rpc.call('settings.update', { day: { aiHelps: false } }); // the person's own to-do
  await rpc.call('tasks.addLine', { text: 'Sign the delivery note', clientId: 'ui-note' }); // tasks rebuild P2: a to-do opens no chat
  await rpc.call('settings.update', { day: { aiHelps: true } });

  // A reload loads the chat snapshot afresh (no conversation.upserted from this connection).
  await page.evaluate(() => localStorage.setItem('wf.teamActivityOpen', '1')); // an older window left it open
  await page.reload();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await go('#/chats');
  const teamSection = page.locator('.chat-list .team-activity:not(.older-chats):not(.archived-chats)');
  await teamSection.waitFor({ timeout: 20_000 });
  const toggle = teamSection.locator(':scope > .section-toggle');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false', 'Team activity always starts closed');
  await toggle.click();
  await teamSection.locator('.row-title', { hasText: exactly('Launch research') }).waitFor({ timeout: 15_000 });
  assert.equal(await teamSection.locator('.row-title', { hasText: exactly('Old project') }).count(), 1, 'the room the human left is under Team activity');
  const mainRows = page.locator('.chat-list .chat-rows .row-title');
  // B-050 K1/K2: the first chat is the default 1:1 with the Manager – untitled, named after it.
  assert.ok(await mainRows.filter({ hasText: exactly(first.title || manager.name) }).count() >= 1, 'the main list still has the first chat');
  assert.equal(await mainRows.filter({ hasText: exactly('Launch research') }).count(), 0, 'agent rooms are not in the main list');
  assert.equal(await page.locator('.chat-list .row-title').filter({ hasText: exactly('To-do') }).count(), 0, 'To-do is in no list');
  await shot('team-01-sidebar-light');

  // The palette finds the room, never the To-do chat.
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+K' : 'Control+K');
  const palette = page.locator('.palette-input');
  await palette.waitFor({ timeout: 10_000 });
  await palette.fill('To-do');
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.palette-label').filter({ hasText: exactly('To-do') }).count(), 0, 'the To-do chat is not offered');
  await palette.fill('Launch');
  const roomEntry = page.locator('.palette-row', { has: page.locator('.palette-label', { hasText: exactly('Launch research') }) });
  await roomEntry.waitFor({ timeout: 10_000 });
  assert.equal((await roomEntry.locator('.menu-hint').textContent())?.trim(), 'Team activity');
  await shot('team-02-palette-light');

  // The dialog stays open with the same query. It must not keep an old name or a row no longer listed.
  const fresh = await rpc.call('chats.create', { title: 'Launch outline', agentIds: [manager.id] });
  const outline = page.locator('.palette-label').filter({ hasText: exactly(`${manager.name} · Launch outline`) });
  const revised = page.locator('.palette-label').filter({ hasText: exactly(`${manager.name} · Launch revised`) });
  await outline.waitFor({ timeout: 10_000 });
  await rpc.call('chats.update', { id: fresh.id, title: 'Launch revised' });
  await revised.waitFor({ timeout: 10_000 });
  assert.equal(await outline.count(), 0, 'old title gone');
  // Without touching the arrow keys, the first match is selected. Enter must not follow its replacement.
  await palette.fill('revised');
  const selected = page.locator('.palette-row[aria-selected="true"]');
  await selected.filter({ hasText: 'Launch revised' }).waitFor();
  const backup = await rpc.call('chats.create', { title: 'Launch revised backup', agentIds: [manager.id] });
  const other = page.locator('.palette-label').filter({ hasText: exactly(manager.name + ' · Launch revised backup') });
  await other.waitFor();
  const beforeEnter = page.url();
  await rpc.call('chats.archive', { id: fresh.id });
  await revised.waitFor({ state: 'detached', timeout: 10_000 });
  assert.ok(await other.isVisible());
  assert.equal(await selected.count(), 0);
  await palette.press('Enter');
  assert.ok(await palette.isVisible());
  assert.equal(page.url(), beforeEnter);
  await rpc.call('chats.archive', { id: backup.id });
  await palette.fill('Launch');
  await roomEntry.waitFor();
  assert.ok(await roomEntry.isVisible(), 'palette stayed open');
  await page.keyboard.press('Escape');

  await go('#/chats');

  // Opening the room from Team activity.
  const launch = teamSection.locator('.chat-row-open', { has: page.locator('.row-title', { hasText: exactly('Launch research') }) });
  await launch.click();
  await page.waitForFunction((id) => location.hash.includes(id), room.id, { timeout: 10_000 });
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true', 'entering an agent room keeps Team activity open');
  await shot('team-04-room-light');

  // Filtering out the open room does not make it a personal chat. The manual choice survives clearing search.
  await page.getByRole('button', { name: 'Search chats' }).click();
  const search = page.locator('.sidebar .frame-header-search');
  await search.fill('Old project');
  await launch.waitFor({ state: 'detached' });
  await teamSection.locator('.chat-row-open', { has: page.locator('.row-title', { hasText: exactly('Old project') }) }).click();
  await page.waitForFunction((id) => location.hash === '#/chat/' + id, left.id);
  await search.waitFor({ state: 'detached' });
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true', 'searching from one agent room to another keeps the team open');
  await launch.click();
  await page.waitForFunction((id) => location.hash === '#/chat/' + id, room.id);

  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('team-05-room-dark');
  await size(640, 480);
  await shot('team-06-room-640x480');

  await size(1280, 820);
  await go('#/chats');
  const personal = page.locator('.chat-list .chat-rows .chat-row-open', { has: page.locator('.row-title', { hasText: exactly(first.title || manager.name) }) }).first();
  await personal.waitFor();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true', 'resizing and returning to the list keep the team open');
  await personal.click();
  await page.waitForFunction((id) => location.hash.includes(id), first.id);
  const closed = teamSection.locator(':scope > .section-toggle[aria-expanded="false"]');
  await closed.waitFor();
  await toggle.click();
  await page.getByRole('button', { name: 'Search chats' }).click();
  await search.fill('a');
  await teamSection.locator('.row-title', { hasText: exactly('Launch research') }).waitFor();
  await personal.click(); // the same chat is already active on the desktop
  await closed.waitFor();
  await search.waitFor({ state: 'detached' });
  await go('#/chats');
  await closed.waitFor();
  assert.equal(await teamSection.locator('.chat-row').count(), 0, 'entering my own chat folded Team activity shut');

  // At phone width the list goes away completely. Use the actual Back button both times.
  await size(390, 844);
  await page.locator('.mobile-shell .chat-list').waitFor();
  const back = page.locator('.mobile-main .chat-header').getByRole('button', { name: 'Back', exact: true });
  await closed.click();
  await launch.click();
  await page.waitForFunction((id) => location.hash.includes(id), room.id);
  await back.click();
  await personal.waitFor();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true', 'Back from an agent room keeps the team open');
  await personal.click();
  await page.waitForFunction((id) => location.hash.includes(id), first.id);
  await back.click();
  await closed.waitFor();
  assert.equal(await teamSection.locator('.chat-row').count(), 0, 'Back from my own chat leaves the team folded');
  await shot('team-07-back-from-own-phone');

  t.diagnostic(`screenshots: ${shots}`);
  const relevant = errors.filter((text) => !/Autofill|DevTools|Electron Security Warning/i.test(text));
  assert.deepEqual(relevant, [], 'no renderer errors');
});
