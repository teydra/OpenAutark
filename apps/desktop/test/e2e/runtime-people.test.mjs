// End-to-end (F-52; identity-sync P5/P8): a person of the organisation over the real headless runtime (demo engine, temp
// profile). The invite link, its decision to-do and person tokens went with P5/P8: Anna's phone joins with the Company ID
// in the iPhone web app (lib/hosted-phone.mjs, through a local meeting server) and the owner accepts it as hers; her phone
// then works over its link with the scope her row gives (devices/phones scope.ts: a member's phone on a CEO's device –
// her person scope). She talks with an agent that answers her, finishes the task she got from her phone (reported by her),
// and when the owner removes her she leaves the chat while her phone's way in ends (no device of the company serves it).
// Her own chats, the owner's lists and her author name are pwa-person.test.mjs; the person scope's rules per method are
// the unit tests' (test/unit/people, test/unit/phones).
// Uses an installed Chrome or Edge through playwright-core (never downloads one); skipped without.
// Run: npm run build && node scripts/build.mjs --only hosted && node --test test/e2e/runtime-people.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, devices } from 'playwright-core';
import { detectChannel } from '../../src/runtime/browser/channel.ts';
import { MESSAGE_EVENTS, startRuntime } from './lib/runtime-client.mjs';
import { acceptPhone, joinWithCode, serveApp, startMeeting, until, useMeeting } from './lib/hosted-phone.mjs';

const channel = process.env.WORKFORCE_PWA_CHANNEL || (() => { try { return detectChannel(); } catch { return undefined; } })();

test('a person joins with her phone, works with an agent and the owner, and is cut off when removed', {
  timeout: 300_000,
  skip: channel ? false : 'No installed Google Chrome or Microsoft Edge was found – this test uses an installed browser and never downloads one.',
}, async (t) => {
  const meeting = await startMeeting();
  t.after(() => meeting.stop());
  const live = await startRuntime();
  t.after(() => live.stop());
  const owner = live.client;
  await useMeeting(owner, meeting.url);
  const manager = (await owner.call('agents.list'))[0];
  assert.ok(manager, 'the first agent');

  // 1. Her phone joins with the Company ID; the owner accepts it as Anna's.
  // The owner picks what she works with (a new person works with no space's agents by default).
  const anna = await owner.call('people.save', { name: 'Anna Berg', title: 'Designer', scopes: { spaces: 'all', startChats: true, assignAgents: true } });
  const shared = await owner.call('chats.create', { title: 'Launch', agentIds: [manager.id], people: [anna.id] });
  await owner.call('events.subscribe', { topics: ['chats', 'tasks', `chat:${shared.id}`] });
  const companyId = await until(async () => (await owner.call('remote.state')).self.companyId, 'the Company ID');
  const { appUrl } = await serveApp(t, meeting.url);
  const browser = await chromium.launch({ channel, headless: true });
  t.after(() => browser.close());
  const errors = [];
  const phone = await (await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'allow' })).newPage();
  phone.on('pageerror', (error) => errors.push(error.message));
  await acceptPhone(owner, await joinWithCode(phone, appUrl, companyId), { personId: anna.id });
  await phone.locator('.mobile-shell').waitFor({ timeout: 90_000 });
  const row = (await owner.call('devices.list')).find((device) => device.kind === 'phone' && device.status !== 'revoked');
  assert.ok(row, 'the company lists her phone');

  // 2. The shared chat: her line reaches the owner as hers and the agent answers her.
  await phone.evaluate((id) => { location.hash = `#/chat/${id}`; }, shared.id);
  const input = phone.locator('textarea.composer-input');
  await input.waitFor({ timeout: 30_000 });
  await input.fill(`@${manager.name} hello from Anna`);
  await phone.locator('.send-button[aria-label="Send"]').tap(); // on a phone Enter is a new line
  const sent = await owner.waitFor('message.created', (message) => message.conversationId === shared.id && message.body.includes('hello from Anna'), 60_000);
  assert.equal(sent.authorId, anna.id, 'the owner sees Anna as its author');
  const reply = await owner.waitFor(MESSAGE_EVENTS, (message) => message.conversationId === shared.id && message.authorId === manager.id && message.state === 'final' && message.seq > sent.seq, 90_000);
  await phone.locator(`article.message.agent[data-message-id="${reply.id}"]`).waitFor({ timeout: 30_000 });

  // 3. A task for her: on her phone's Tasks page, she ticks it off there; the owner sees it done, reported by her.
  const task = await owner.call('tasks.create', { conversationId: shared.id, title: 'Pick the colours', to: anna.id });
  await phone.evaluate(() => { location.hash = '#/tasks'; });
  const check = phone.locator(`.todo-row[data-task-id="${task.id}"] .todo-check`);
  await check.waitFor({ timeout: 30_000 });
  await check.tap();
  const done = await until(async () => { const now = await owner.call('tasks.get', { id: task.id }); return now.status === 'done' ? now : undefined; }, 'her task done');
  assert.equal(done.result?.verification, 'reported_by_human');

  // 4. Removed: she leaves the chat, and her phone's way in ends – no device of the company gives it a scope any more.
  const revoked = await owner.call('people.revoke', { id: anna.id });
  assert.equal(revoked.status, 'revoked');
  const after = await owner.call('chats.get', { id: shared.id });
  assert.ok(!after.members.some((member) => member.memberId === anna.id), 'she left the chat');
  await until(async () => (await phone.locator('.hs-title').count()) > 0 || (await phone.locator('.status-note[data-notice="connection"]').count()) > 0, 'her phone to lose its way in', 90_000);
  assert.deepEqual(errors, [], 'no uncaught page errors');
});
