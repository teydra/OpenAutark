// End-to-end (F-52; identity-sync P5/P8): a person of the organisation joins with her phone and works in her own app.
// The owner adds Anna, puts her in a chat with an agent and gives her a task; on her phone the iPhone web app (as the
// website serves it, lib/hosted-phone.mjs, through a local meeting server) enters the Company ID – the invite link and its
// decision to-do went with P5 – both screens show the same 4 digits and the owner accepts the device as Anna's. Her phone
// then shows her app over its link with the scope her row gives: her task on the Tasks page (not on the owner's lists),
// only her chats, and the message she sends there reaches the owner as hers.
// Uses an installed Chrome or Edge through playwright-core (never downloads one); skipped without.
// Run: npm run build && node scripts/build.mjs --only hosted && node --test test/e2e/pwa-person.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, devices } from 'playwright-core';
import { detectChannel } from '../../src/runtime/browser/channel.ts';
import { startRuntime } from './lib/runtime-client.mjs';
import { acceptPhone, joinWithCode, serveApp, startMeeting, until, useMeeting } from './lib/hosted-phone.mjs';

function installedChannel() {
  try { return detectChannel(); } catch { return undefined; }
}
const channel = process.env.WORKFORCE_PWA_CHANNEL || installedChannel();

test('a person joins with her phone and the Company ID and works in her own app', {
  timeout: 300_000,
  skip: channel ? false : 'No installed Google Chrome or Microsoft Edge was found – this test uses an installed browser and never downloads one.',
}, async (t) => {
  const meeting = await startMeeting();
  t.after(() => meeting.stop());
  const runtime = await startRuntime();
  t.after(() => runtime.stop());
  const owner = runtime.client;
  await useMeeting(owner, meeting.url);
  const agent = (await owner.call('agents.list'))[0];
  // The owner picks what she works with (a new person works with no space's agents by default).
  const anna = await owner.call('people.save', { name: 'Anna Berg', title: 'Designer', scopes: { spaces: 'all', startChats: true, assignAgents: true } });
  const chat = await owner.call('chats.create', { title: 'Launch plan', agentIds: [agent.id], people: [anna.id] });
  await owner.call('chats.create', { title: 'Owner only room', agentIds: [agent.id] });
  await owner.call('tasks.create', { conversationId: chat.id, title: 'Pick the colours', to: anna.id });
  const companyId = await until(async () => (await owner.call('remote.state')).self.companyId, 'the Company ID');
  const { appUrl } = await serveApp(t, meeting.url);

  const browser = await chromium.launch({ channel, headless: true });
  t.after(() => browser.close());
  const errors = [];
  const phone = await (await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'allow' })).newPage();
  phone.on('pageerror', (error) => errors.push(error.message));
  const match = await joinWithCode(phone, appUrl, companyId);
  const request = await acceptPhone(owner, match, { personId: anna.id });
  assert.equal(request.kind, 'company', 'the Company ID: a device of a person of the company');
  await phone.locator('.mobile-shell').waitFor({ timeout: 90_000 });
  await phone.evaluate(() => { location.hash = '#/tasks'; });
  await phone.locator('text=Pick the colours').first().waitFor({ timeout: 30_000 });
  assert.ok(!(await owner.call('todos.list')).some((entry) => entry.title === 'Pick the colours'), 'not on the owner\'s lists');

  await phone.evaluate(() => { location.hash = '#/chats'; });
  await phone.locator('text=Launch plan').first().waitFor({ timeout: 30_000 });
  assert.equal(await phone.locator('text=Owner only room').count(), 0, 'only her chats');
  await phone.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
  const input = phone.locator('textarea.composer-input');
  await input.waitFor({ timeout: 30_000 });
  await input.fill('Hello from Anna');
  await phone.locator('.send-button[aria-label="Send"]').tap(); // on a phone Enter is a new line
  const stored = await until(async () => (await owner.call('messages.list', { conversationId: chat.id })).find((message) => message.body === 'Hello from Anna'), 'her message on the device');
  assert.equal(stored.authorId, anna.id);
  assert.equal(stored.authorKind, 'human');
  await phone.screenshot({ path: `${runtime.dataDir}/person-chat.png` }).catch(() => undefined);
  const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `no horizontal scroll at phone width (${overflow}px)`);
  assert.deepEqual(errors, [], 'no uncaught page errors');
});
