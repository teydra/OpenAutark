// Window check of the terms on a phone (2.1.118, ui/pwa/phone-terms.ts, onboarding/TermsCard.tsx): the phone's page at phone
// sizes against a real runtime (demo engine, isolated profile). Only whose phone it is stands in: the page comes with the
// profile's own token, so the test answers terms.state and terms.accept on its socket as a PC does for a member's phone.
//   * nobody accepted: the card comes first – nothing the company holds shows before it –, alone (no tabs, no top row),
//     whole at every size with Accept in view; a call rings over it; a reload shows it at once, also without the PC;
//   * Accept: the company, told to the PC once, and never asked again after a reload;
//   * accepted elsewhere, or a PC that does not know the call: the company, no card at any moment.
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect, ownPageUrl } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const LENA = 'per_lena000001';

test('a phone asks for the terms once, before the company, and only when its person accepted nowhere', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-phone-terms-'));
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
  await (await app.firstWindow()).waitForSelector('.shell', { timeout: 60_000 });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' }, day: { aiHelps: false } }); // a typed line stays the person's own
  const [chat] = await rpc.call('chats.list');
  await rpc.call('tasks.addLine', { text: 'Order paper', clientId: 'phone-terms-note' }); // what shows once the company does

  // What the phone's PC says: `answer(method, params)` gives a result, an Error (its message goes out) or 'away' (no socket).
  let answer = () => undefined;
  let push = () => {}; // an event, as the PC sends one
  const said = [];
  await app.context().routeWebSocket(/\/ws$/, (ws) => {
    if (answer('connect') === 'away') { ws.close(); return; }
    const server = ws.connectToServer();
    push = (event, data) => ws.send(JSON.stringify({ event, data }));
    ws.onMessage((raw) => {
      let frame;
      try { frame = JSON.parse(String(raw)); } catch { /* binary */ }
      if (!frame?.method?.startsWith('terms.')) { server.send(raw); return; }
      if (frame.method === 'terms.accept') said.push(frame.params.version);
      const result = answer(frame.method, frame.params);
      ws.send(JSON.stringify(result instanceof Error ? { id: frame.id, error: { code: 'not_found', message: result.message } } : { id: frame.id, result }));
    });
  });
  // The order in which the card and what the company holds come up, from the first paint of each page on.
  await app.context().addInitScript(() => {
    window.seen = [];
    const look = () => {
      const now = document.querySelector('.first-run-card[data-card="terms"]') ? 'card' : document.querySelector('.mobile-shell .todo-rows li') ? 'company' : '';
      if (now && window.seen.at(-1) !== now) window.seen.push(now);
    };
    new MutationObserver(look).observe(document, { childList: true, subtree: true });
  });

  const errors = [];
  const opened = app.waitForEvent('window');
  await app.evaluate(({ BrowserWindow }) => { new BrowserWindow({ width: 390, height: 844, useContentSize: true, frame: false, webPreferences: { sandbox: true, partition: 'phone-terms' } }).loadURL('about:blank'); });
  const page = await opened;
  page.on('pageerror', (error) => errors.push(error.message));
  const card = page.locator('.first-run-card[data-card="terms"]');
  const accept = card.getByRole('button', { name: 'Accept and continue' });
  const tabs = page.locator('.mobile-shell > .tab-bar');
  const company = page.locator('.mobile-shell .todo-rows li').first();
  const seen = () => page.evaluate(() => window.seen);
  const showsCompany = () => company.waitFor({ timeout: 20_000 }).catch(async (error) => {
    await page.screenshot({ path: path.join(shots, 'failed-no-company.png') });
    throw new Error(`${error.message}\n${page.url()}\n${await page.locator('body').innerText()}`);
  });

  // ---------------------------------------------------------------- nobody accepted
  let accepted = 0;
  answer = (method, params) => {
    if (method === 'terms.accept') accepted = params.version;
    return { accepted: accepted > 0, ...(accepted ? { version: accepted, at: 1 } : {}), person: LENA };
  };
  await page.goto(ownPageUrl(info));
  await card.waitFor({ timeout: 20_000 });
  await page.waitForTimeout(2_000); // everything the company holds has arrived behind it
  assert.deepEqual(await seen(), ['card'], 'the question first, and nothing of the company');
  assert.equal(await tabs.count(), 0, 'no tabs beside it');
  assert.equal(await page.locator('.mobile-top').count(), 0, 'no top row');
  for (const [width, height] of [[390, 844], [360, 640], [320, 568]]) {
    await page.setViewportSize({ width, height });
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      await page.waitForTimeout(400);
      const box = await accept.boundingBox();
      assert.ok(box && box.y >= 0 && box.y + box.height <= height && box.height >= 40, `Accept is in view at ${width}x${height} (${JSON.stringify(box)})`);
      await page.screenshot({ path: path.join(shots, `phone-terms-${width}-${colorScheme}.png`) });
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `no horizontal scroll at ${width} (${overflow}px)`);
    const full = card.getByRole('link', { name: 'Privacy' }); // the last line can be scrolled above the button
    await full.scrollIntoViewIfNeeded();
    await page.locator('.first-run-scroll').evaluate((element) => { element.scrollTop = element.scrollHeight; });
    const [line, button] = [await full.boundingBox(), await accept.boundingBox()];
    assert.ok(line.y + line.height <= button.y, `the last line is readable above Accept at ${width}x${height}`);
    await page.locator('.first-run-scroll').evaluate((element) => { element.scrollTop = 0; });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'light' });

  // a call rings over it
  push('calls.live', { calls: [{ callId: 'ring-1', rowId: 'ring-1-row', conversationId: chat.id, state: 'ringing', agentName: 'Ava', why: 'The build is ready', until: Date.now() + 40_000 }] });
  const ringing = page.locator('.incoming-call.phone');
  await ringing.waitFor({ timeout: 15_000 });
  await page.waitForTimeout(600); // it fades in
  assert.equal(await card.count(), 1);
  const top = await page.evaluate(() => Boolean(document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('.incoming-call')));
  assert.equal(top, true, 'the call lies over the question');
  await page.screenshot({ path: path.join(shots, 'phone-terms-call-over-it.png') });
  push('calls.live', { calls: [] });
  await ringing.waitFor({ state: 'detached', timeout: 5_000 });

  // closed at the card and started without the PC: the card at once; the Accept holds and goes to the PC later
  const online = answer;
  answer = () => 'away';
  await page.reload();
  await card.waitFor({ timeout: 10_000 });
  await accept.click();
  await tabs.waitFor({ timeout: 5_000 });
  assert.equal(await card.count(), 0);
  assert.deepEqual(said, []);
  answer = online;
  await page.reload();
  await showsCompany();
  await page.waitForTimeout(1_000);
  assert.deepEqual(await seen(), ['company'], 'the marker of the company works');
  assert.deepEqual(said, [1], 'the PC heard it, once');
  await page.screenshot({ path: path.join(shots, 'phone-terms-accepted.png') });

  // ---------------------------------------------------------------- nobody to ask: accepted elsewhere, or an older PC
  for (const [what, other] of [['accepted on the PC', () => ({ accepted: true, version: 1, at: 1, person: LENA })], ['a PC without the call', () => new Error('Unknown method')], ['a PC that cannot tell', () => ({ accepted: false })]]) {
    await page.evaluate(() => localStorage.removeItem('wf.terms'));
    answer = (method) => (method === 'connect' ? undefined : other());
    await page.reload();
    await showsCompany();
    await page.waitForTimeout(1_000);
    assert.deepEqual(await seen(), ['company'], `${what}: no question at any moment`);
  }
  assert.deepEqual(errors, [], 'no page errors');
});
