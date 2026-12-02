// End-to-end (F-52, wave 2; identity-sync P5/P8): a person of the organisation at work on her phone. Anna's phone joins
// with the Company ID in the iPhone web app (lib/hosted-phone.mjs, through a local meeting server – the invite link went
// with P5) and the owner accepts it as hers; she attaches a file in her chat through the composer (it goes up with the
// chat's id over her phone's link and reaches the owner as her attachment, under her name). (Settings › General with her
// quiet hours and the "Ask my manager" button went – Umbau Einfachheit.)
// Uses an installed Chrome or Edge through playwright-core (never downloads one); skipped without.
// Run: npm run build && node scripts/build.mjs --only hosted && node --test test/e2e/pwa-person-work.test.mjs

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

test('a person attaches a file in her chat', {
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
  const anna = await owner.call('people.save', { name: 'Anna Berg', title: 'Designer', scopes: { spaces: 'all', startChats: true, assignAgents: true }, managerId: 'human' });
  const chat = await owner.call('chats.create', { title: 'Launch plan', agentIds: [agent.id], people: [anna.id] });
  const companyId = await until(async () => (await owner.call('remote.state')).self.companyId, 'the Company ID');
  const { appUrl } = await serveApp(t, meeting.url);

  const browser = await chromium.launch({ channel, headless: true });
  t.after(() => browser.close());
  const errors = [];
  const phone = await (await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'allow' })).newPage();
  phone.on('pageerror', (error) => errors.push(error.message));
  await acceptPhone(owner, await joinWithCode(phone, appUrl, companyId), { personId: anna.id });
  await phone.locator('.mobile-shell').waitFor({ timeout: 90_000 });

  // A file into her chat, through the composer.
  await phone.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
  await phone.locator('textarea.composer-input').waitFor({ timeout: 30_000 });
  // Plus › Files & folders opens the system picker (ui/lib/field/pick-files.ts: no file input lives in the page).
  await phone.locator('.composer-plus').first().tap();
  const [chooser] = await Promise.all([phone.waitForEvent('filechooser'), phone.getByRole('menuitem', { name: 'Files & folders' }).tap()]);
  await chooser.setFiles({ name: 'colours.txt', mimeType: 'text/plain', buffer: Buffer.from('teal, sand, coal') });
  await phone.locator('.file-chip', { hasText: 'colours.txt' }).first().waitFor({ timeout: 30_000 });
  await phone.locator('.send-button[aria-label="Send"]').tap();
  const sent = await until(async () => (await owner.call('messages.list', { conversationId: chat.id })).find((message) => message.attachments?.length), 'her attachment on the device');
  assert.equal(sent.authorId, anna.id);
  assert.equal(sent.attachments[0].name, 'colours.txt');
  assert.equal(sent.attachments[0].mime, 'text/plain');

  const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `no horizontal scroll at phone width (${overflow}px)`);
  assert.deepEqual(errors, [], 'no uncaught page errors');
});
