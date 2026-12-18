// A guest without the app: the host's Invite on the Meetings page makes the link, a fresh browser opens it, both write to
// each other. The website's own guest page is served from this checkout and its relay is a local one; nothing leaves the PC.
// Uses an installed Chrome or Edge through playwright-core; skipped without. WORKFORCE_SHOTS=<folder> keeps the screenshots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { chromium } from 'playwright-core';
import WebSocket from 'ws';
import { ownPageUrl, startRuntime } from './lib/runtime-client.mjs';
import { detectChannel } from '../../src/runtime/browser/channel.ts';
import { DEFAULT_RELAY } from '../../src/shared/model/relay.ts';
import { startRelay } from '../unit/rendezvous/rig.ts';

function installedChannel() {
  try { return detectChannel(); } catch { return undefined; }
}
const channel = process.env.WORKFORCE_PWA_CHANNEL || installedChannel();
const shots = process.env.WORKFORCE_SHOTS;
const src = path.resolve(import.meta.dirname, '../../src');
const site = path.resolve(src, '../../website/public/meet');

/** The page's socket to Autark's relay goes to the local one instead. */
const bridge = (relay) => (page) => {
  const up = new WebSocket(relay.url);
  const waiting = [];
  page.onMessage((data) => { if (up.readyState === 1) up.send(data); else waiting.push(data); });
  up.on('open', () => { for (const data of waiting) up.send(data); });
  up.on('message', (data, binary) => page.send(binary ? data : data.toString()));
  up.on('close', () => { void page.close().catch(() => undefined); });
  up.on('error', () => undefined);
  page.onClose(() => up.close());
};

/** The website's /meet folder as its build makes it. */
function guestFile(name) {
  if (name === '') return { contentType: 'text/html', body: readFileSync(path.join(site, 'index.html'), 'utf8') };
  if (name === 'guest.js') return { contentType: 'text/javascript', body: readFileSync(path.join(site, 'guest.js'), 'utf8') };
  const source = readFileSync(path.join(src, name.replace(/\.js$/, '.ts')), 'utf8');
  return { contentType: 'text/javascript', body: stripTypeScriptTypes(source).replaceAll(".ts'", ".js'") };
}

test('a guest joins a meeting in the browser, without app or account', { timeout: 150_000, skip: !channel }, async (t) => {
  const relay = await startRelay();
  const runtime = await startRuntime();
  const browser = await chromium.launch({ channel, headless: true });
  t.after(async () => { await browser.close(); await runtime.stop(); await relay.close(); });

  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
  page.setDefaultTimeout(20_000);
  await page.routeWebSocket(DEFAULT_RELAY, bridge(relay));
  await page.goto(ownPageUrl(runtime));
  await page.locator('.app-frame').waitFor();

  await page.evaluate(() => { location.hash = '#/settings/meetings'; });
  const teams = page.getByLabel('Teams address');
  await teams.fill('123 456 789 012');
  await teams.press('Tab');
  await page.getByLabel('Platform name').fill('Webex');
  await page.getByLabel('Platform address').fill('https://acme.webex.com/meet/jo');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByLabel('Webex address').waitFor();
  const saved = (await runtime.client.call('settings.get')).meetings?.addresses;
  if (shots) await page.screenshot({ path: path.join(shots, 'settings-meetings.png') });
  assert.deepEqual(saved, [{ name: 'Teams', address: '123 456 789 012' }, { name: 'Webex', address: 'https://acme.webex.com/meet/jo' }]);

  await page.evaluate(() => { location.hash = '#/calls'; });
  const invite = page.locator('.meeting-invite').first();
  await invite.waitFor();
  if (shots) await page.screenshot({ path: path.join(shots, 'meetings-page.png') });
  await invite.click();
  const field = page.getByLabel('Guest link', { exact: true });
  await field.waitFor();
  const link = await field.inputValue();
  assert.match(link, /^https:\/\/openautark\.com\/meet\/#/);

  const guest = await (await browser.newContext({ viewport: { width: 420, height: 780 } })).newPage();
  guest.setDefaultTimeout(20_000);
  const asked = [];
  await guest.route('**/*', (route) => {
    const url = new URL(route.request().url());
    asked.push(url.href);
    if (url.origin !== 'https://openautark.com' || !url.pathname.startsWith('/meet/')) return route.abort();
    return route.fulfill(guestFile(url.pathname.slice('/meet/'.length)));
  });
  await guest.routeWebSocket(DEFAULT_RELAY, bridge(relay));
  await guest.goto(link);
  if (shots) await guest.screenshot({ path: path.join(shots, 'guest-join.png') });
  await guest.getByLabel('Your name').fill('Jo');
  await guest.getByRole('button', { name: 'Join' }).click();
  await guest.getByLabel('Message').fill('Hello from the browser');
  await guest.getByRole('button', { name: 'Send' }).click();
  await page.getByText('Hello from the browser').waitFor();
  const reply = page.getByLabel('Message guests');
  await reply.fill('Welcome, Jo');
  await reply.press('Enter');
  await guest.getByText('Welcome, Jo').waitFor();
  if (shots) { await guest.screenshot({ path: path.join(shots, 'guest-in-meeting.png') }); await page.screenshot({ path: path.join(shots, 'host-with-guest.png') }); }
  assert.deepEqual(await guest.locator('#log p').allTextContents(), ['Guest · Jo: Hello from the browser', 'Host: Welcome, Jo'], 'the guest sees these lines only');
  assert.ok(asked.every((url) => url.startsWith('https://openautark.com/meet/') || url.endsWith('/favicon.ico')), asked.join('\n'));
  assert.equal(new URL(guest.url()).hash, '', 'the invitation leaves the address bar');
});
