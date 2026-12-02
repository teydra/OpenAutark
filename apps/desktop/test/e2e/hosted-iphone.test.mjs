// End to end without an iPhone (B-078 follow-up): the iPhone web app as the website serves it (apps/website built with
// OFFLINE=1, SITE_URL=http://localhost:<p>/autark and AUTARK_RELAY at a local meeting server, into a temp copy, served by
// a small static server – localhost is a secure context), the real meeting server (services/remote-relay), a headless
// runtime whose devices.relay points at it, and Chromium with iPhone emulation (WebKit is not installed here). The phone
// enters the person's My ID (identity-sync P5: Enter a code), both screens show the same code, a device of the company
// accepts, the company's own UI renders over the link (P8: the one frame set) and the service worker, the feedback video plays once (F15) and is closed, a chat line reaches the PC, a reload comes back from IndexedDB without pairing, F29: a
// tampered copy of main.js never runs and a script the PC does not list shows "Autark stopped a file", the edge
// swipe calls the layered Back, and Forget removes the phone on the company's devices and returns to the start. The app runs on an
// origin of its own (127.0.0.1, the site on localhost). What stays unverified: real iOS (WebKit's service
// worker, standalone storage, background kill, Apple push, the microphone).
// Run: node scripts/build.mjs --only cli,ui,hosted && node --test test/e2e/hosted-iphone.test.mjs
// Owns: these assertions. Never: the user's data, or the real meeting server.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium, devices } from 'playwright-core';
import { detectChannel } from '../../src/runtime/browser/channel.ts';
import { startRuntime } from './lib/runtime-client.mjs';
import { joinWithCode, serveApp, startMeeting, until, useMeeting } from './lib/hosted-phone.mjs';

const channel = process.env.WORKFORCE_PWA_CHANNEL || (() => { try { return detectChannel(); } catch { return undefined; } })();

test('the iPhone web app joins with a My ID and shows the company\'s own UI through the meeting server', { timeout: 300_000 }, async (t) => {
  const meeting = await startMeeting();
  t.after(() => meeting.stop());
  const runtime = await startRuntime();
  t.after(() => runtime.stop());
  const owner = runtime.client;
  await useMeeting(owner, meeting.url);
  // identity-sync P5: the person's My ID (a phone of their own); the Company ID would make a new person's device
  const myId = await until(async () => (await owner.call('remote.state')).self.myId, 'the person\'s My ID');
  const agent = (await owner.call('agents.list'))[0];
  const chat = await owner.call('chats.create', { title: 'From the iPhone', agentIds: [agent.id] });

  // The website, built for this local address and meeting server, in a temp copy (lib/hosted-phone.mjs serveApp).
  const { appUrl, dist } = await serveApp(t, meeting.url);
  assert.ok((await readFile(path.join(dist, 'autark', 'app', 'index.html'), 'utf8')).includes(`url=${appUrl}/`), 'the site\'s old address forwards to the app');

  const browser = await chromium.launch({ ...(channel ? { channel } : {}), headless: true });
  t.after(() => browser.close());
  const context = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'allow' });
  const phone = await context.newPage();
  const errors = [];
  phone.on('pageerror', (error) => errors.push(error.message));

  // Safari, not yet on the Home Screen: the install steps first (continued here for the test), then Enter a code.
  const code = await joinWithCode(phone, appUrl, myId);
  const request = await until(async () => (await owner.call('remote.state')).incoming[0], 'the request on the PC');
  assert.equal(request.deviceKind, 'phone');
  assert.equal(request.kind, 'personal', 'a My ID: one of the person\'s own devices');
  assert.equal(request.code, code, 'both screens show the same code');
  await owner.call('remote.decide', { id: request.id, accept: true, name: 'Test iPhone' });

  // The company's own UI, over the link and through the service worker.
  await phone.locator('.mobile-shell').waitFor({ timeout: 90_000 });
  assert.equal(await phone.locator('#hosted-shell').count(), 0, 'the shell\'s frame is gone');
  const phones = (await owner.call('devices.list')).filter((device) => device.kind === 'phone');
  assert.equal(phones.length, 1, 'the PC lists the iPhone');
  const frame = await phone.evaluate(() => ({ metas: document.querySelectorAll('meta[name="theme-color"]').length, media: document.querySelector('meta[name="theme-color"]').media, html: getComputedStyle(document.documentElement).backgroundColor }));
  assert.deepEqual({ metas: frame.metas, media: frame.media }, { metas: 1, media: '' }, 'one theme-color the PC UI\'s theme drives');
  assert.equal(frame.html, 'rgba(0, 0, 0, 0)', 'the shell colours nothing outside its frame: the PC UI\'s body colours the page');

  // F15 (16.11.2026) played the feedback video here on the first start; owner 26.11.2026: the phone explains nothing of the
  // feedback bubble on its own (the PC's introduction does), so no dialog on the first screen and none on a later start.
  const tour = phone.locator('dialog.tour-dialog[open]');
  await phone.waitForTimeout(1_500);
  assert.equal(await tour.count(), 0, 'no feedback video over the first screen');

  await phone.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
  const input = phone.locator('textarea.composer-input');
  await input.waitFor({ timeout: 30_000 });
  await input.fill('Hello from the iPhone');
  await phone.locator('.send-button[aria-label="Send"]').tap();
  await until(async () => (await owner.call('messages.list', { conversationId: chat.id })).some((message) => message.body === 'Hello from the iPhone'), 'the line on the PC');

  // A reload: the key and the company's grant come back from IndexedDB, no pairing – and still no video on this second start.
  await phone.reload();
  await phone.locator('.mobile-shell').waitFor({ timeout: 90_000 });
  assert.equal(await phone.locator('.hs-title', { hasText: 'Enter a code' }).count(), 0);
  await phone.waitForTimeout(1_500);
  assert.equal(await tour.count(), 0, 'the feedback video never starts by itself on the phone');
  // F29: the PC's list of its UI files is kept; a tampered copy in the phone's cache never runs (the worker fetches the
  // PC's own file again), and a script the PC does not list is refused with the shell's screen.
  const copyOf = (file) => phone.evaluate(async (name) => (await (await caches.open('autark-pc')).match(new URL(name, location.href).href))?.text(), file);
  assert.match(await copyOf('ui-hashes.json'), /"main\.js":"[0-9a-f]{64}"/);
  await phone.evaluate(async () => { await (await caches.open('autark-pc')).put(new URL('main.js', location.href).href, new Response('document.body.dataset.tampered = "1"', { headers: { 'content-type': 'text/javascript' } })); });
  await phone.reload();
  await phone.locator('.mobile-shell').waitFor({ timeout: 90_000 });
  assert.equal(await phone.evaluate(() => document.body.dataset.tampered), undefined, 'the tampered copy did not run');
  assert.notEqual(await copyOf('main.js'), 'document.body.dataset.tampered = "1"', 'the PC\'s own main.js replaced it');
  await phone.evaluate(() => { const script = document.createElement('script'); script.type = 'module'; script.src = new URL('not-listed.js', location.href).href; document.head.append(script); });
  await phone.locator('.hs-title', { hasText: 'Autark stopped a file' }).waitFor({ timeout: 30_000 });
  await phone.reload();
  await phone.locator('.mobile-shell').waitFor({ timeout: 90_000 });

  // The left-edge swipe is the layered Back the Android app calls.
  const backs = await phone.evaluate(() => {
    let count = 0;
    const original = window.autarkBack;
    window.autarkBack = () => { count++; return original?.() ?? false; };
    const touch = (type, x) => {
      const point = new Touch({ identifier: 1, target: document.body, clientX: x, clientY: 300 });
      document.dispatchEvent(new TouchEvent(type, { touches: type === 'touchend' ? [] : [point], changedTouches: [point], bubbles: true }));
    };
    touch('touchstart', 6); touch('touchend', 140);
    touch('touchstart', 200); touch('touchend', 340); // not from the edge
    return count;
  });
  assert.equal(backs, 1);
  const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `no horizontal scroll at phone width (${overflow}px)`);

  // Forget: asks, removes this phone on the company's devices, clears here, back to the start.
  let question = '';
  phone.once('dialog', (dialog) => { question = dialog.message(); void dialog.accept(); });
  await phone.evaluate(() => void window.autarkHosted.forget());
  await phone.locator('.hs-title', { hasText: 'Add Autark to your Home Screen' }).waitFor({ timeout: 30_000 });
  assert.match(question, /signs out here and on the company’s devices/);
  const row = (await owner.call('devices.list')).find((device) => device.id === phones[0].id);
  assert.ok(!row || row.status === 'revoked', 'Forget removed the phone on the PC too');
  assert.deepEqual(errors, [], 'no uncaught page errors');
});
