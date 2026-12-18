// Guests without the app: the host's Invite makes the link, two fresh browsers open it, ask to come in, and are in the
// meeting with sound, camera, a shared screen and the chat – counted in what each browser's WebRTC really decoded. The
// website's own guest page is served from this checkout as its build makes it, and the relay is a local one; nothing
// leaves the PC. Microphone, camera and screen are Chromium's fake ones, never a person's.
// Uses an installed Chrome or Edge through playwright-core; skipped without. Needs the built app (npm run build).
// WORKFORCE_SHOTS=<folder> keeps the screenshots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import WebSocket from 'ws';
import { ownPageUrl, startRuntime } from './lib/runtime-client.mjs';
import { detectChannel } from '../../src/runtime/browser/channel.ts';
import { DEFAULT_RELAY } from '../../src/shared/model/relay.ts';
import { startRelay } from '../unit/rendezvous/rig.ts';
import { guestAssets, guestModule } from '../../../website/src/guest-assets.mjs';

function installedChannel() {
  try { return detectChannel(); } catch { return undefined; }
}
const channel = process.env.WORKFORCE_PWA_CHANNEL || installedChannel();
const shots = process.env.WORKFORCE_SHOTS;
const src = path.resolve(import.meta.dirname, '../../src');
const website = path.resolve(src, '../../website');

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

const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' };
const assets = await guestAssets(website);
/** The website's /meet folder as its build makes it. */
function guestFile(name) {
  const file = name || 'index.html';
  const contentType = TYPES[file.split('.').pop()];
  if (file === 'index.html') return { contentType, body: readFileSync(path.join(website, 'public/meet/index.html'), 'utf8') };
  if (assets[file]) return { contentType, body: assets[file] };
  const module = file.replace(/\.js$/, '');
  return { contentType, body: guestModule(readFileSync(path.join(src, module + '.ts'), 'utf8'), module) };
}

/** Keeps the page's peer connections, to read what they really received. */
const watchPeers = () => {
  const Peer = window.RTCPeerConnection;
  window.testPeers = [];
  window.RTCPeerConnection = class extends Peer { constructor(...args) { super(...args); window.testPeers.push(this); } };
};
/** What a page's open connections decoded so far: one entry per connection. */
const received = (page) => page.evaluate(async () => Promise.all(window.testPeers.filter((peer) => peer.connectionState === 'connected').map(async (peer) => {
  const sum = { audio: 0, energy: 0, frames: 0, width: 0 };
  for (const one of (await peer.getStats()).values()) {
    if (one.type !== 'inbound-rtp') continue;
    if (one.kind === 'audio') { sum.audio += one.packetsReceived; sum.energy += one.totalAudioEnergy ?? 0; }
    else { sum.frames += one.framesDecoded ?? 0; sum.width = Math.max(sum.width, one.frameWidth ?? 0); }
  }
  return sum;
})));
async function until(what, read, good, ms = 30_000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (good(value)) return value;
    if (Date.now() > end) assert.fail(what + ': ' + JSON.stringify(value));
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
/** Sound and pictures go on arriving over `count` connections. */
async function hearsAndSees(name, page, count) {
  const before = await until(name + ' is connected', () => received(page), (all) => all.length === count);
  return until(name + ' hears and sees everyone', () => received(page), (all) => all.length === count
    && all.every((one, at) => one.audio > (before[at]?.audio ?? 0) + 20 && one.energy > 0 && one.frames > (before[at]?.frames ?? 0) + 10));
}

test('two guests are in a meeting from their browsers: let in, sound, camera, shared screen, chat, out again', { timeout: 240_000, skip: !channel }, async (t) => {
  const relay = await startRelay();
  const runtime = await startRuntime();
  const browser = await chromium.launch({ channel, headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=user-gesture-required'] });
  t.after(async () => { await browser.close(); await runtime.stop(); await relay.close(); });
  const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, name + '.png') }); };

  const host = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
  host.setDefaultTimeout(20_000);
  await host.addInitScript(watchPeers);
  await host.routeWebSocket(DEFAULT_RELAY, bridge(relay));
  await host.goto(ownPageUrl(runtime));
  await host.locator('.app-frame').waitFor();
  await host.evaluate(() => { location.hash = '#/calls'; });
  await host.locator('.meeting-invite').first().click();
  const field = host.getByLabel('Guest link', { exact: true });
  await until('the link', () => field.inputValue(), (value) => value.startsWith('https://'));
  const link = await field.inputValue();
  assert.match(link, /^https:\/\/openautark\.com\/meet\/#/);
  await shot(host, 'host-invite-1280');
  await host.getByRole('button', { name: 'Close', exact: true }).first().click();

  const asked = [];
  const errors = [];
  async function visitor(options) {
    const page = await (await browser.newContext(options)).newPage();
    page.setDefaultTimeout(20_000);
    page.on('pageerror', (error) => errors.push(String(error)));
    page.on('console', (line) => { if (line.type() === 'error' && !line.text().includes('favicon')) errors.push(line.text()); });
    await page.addInitScript(watchPeers);
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      asked.push(url.href);
      if (url.origin !== 'https://openautark.com' || !url.pathname.startsWith('/meet/')) return route.abort();
      return route.fulfill(guestFile(url.pathname.slice('/meet/'.length)));
    });
    await page.routeWebSocket(DEFAULT_RELAY, bridge(relay));
    await page.goto(link);
    return page;
  }
  const jo = await visitor({ viewport: { width: 1280, height: 800 } });
  const mia = await visitor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36' });
  for (const [page, name, size] of [[jo, 'Jo', '1280'], [mia, 'Mia', '390']]) {
    await page.getByLabel('Your name').fill(name);
    await page.getByRole('button', { name: 'Turn camera on' }).click();
    await page.locator('.guest-preview video').waitFor();
    await page.waitForTimeout(500);
    await shot(page, 'guest-join-' + size);
    await page.getByRole('button', { name: 'Join', exact: true }).click();
    await page.getByText('Waiting to be let in').waitFor();
    await shot(page, 'guest-waiting-' + size);
    assert.equal(new URL(page.url()).hash, '', 'the invitation leaves the address bar');
    assert.equal(await page.evaluate(() => window.testPeers.length), 0, 'no connection before the host let them in');
    assert.equal(await page.locator('.meeting-grid').count(), 0, 'nobody of the meeting is shown before');
  }

  const ask = host.getByRole('group', { name: 'Jo wants to join' });
  await ask.waitFor();
  await shot(host, 'host-guest-asking-1280');
  await ask.getByRole('button', { name: 'Let in' }).click();
  await host.getByRole('group', { name: 'Mia wants to join' }).getByRole('button', { name: 'Let in' }).click();
  const tiles = (page) => page.locator('.meeting-tile');
  for (const page of [host, jo, mia]) await until('three people', () => tiles(page).count(), (count) => count >= 3);
  await host.getByRole('button', { name: 'Turn camera on' }).click();

  const stats = {};
  stats.host = await hearsAndSees('host', host, 2);
  stats.jo = await hearsAndSees('Jo', jo, 2);
  stats.mia = await hearsAndSees('Mia', mia, 2);
  await shot(jo, 'guest-meeting-1280'); await shot(mia, 'guest-meeting-390'); await shot(host, 'host-meeting-1280');
  assert.equal(await mia.getByRole('button', { name: 'Share screen' }).count(), 0, 'a phone browser cannot share its screen');

  // mute is seen by everybody
  await jo.getByRole('button', { name: 'Mute', exact: true }).click();
  for (const page of [host, mia]) await page.locator('.meeting-tile[aria-label^="Jo"] .meeting-muted').waitFor();
  await jo.getByRole('button', { name: 'Unmute' }).click();
  await host.locator('.meeting-tile[aria-label^="Jo"] .meeting-muted').waitFor({ state: 'detached' });

  // a shared screen is large for everyone
  await jo.getByRole('button', { name: 'Share screen' }).click();
  await jo.getByText('You are showing your screen').waitFor();
  for (const page of [host, mia]) {
    await page.locator('.meeting-screen video').waitFor();
    await until('the screen shows', () => page.locator('.meeting-screen video').evaluate((video) => [video.videoWidth, video.clientWidth, video.currentTime]), ([width, , time]) => width > 640 && time > 0);
  }
  const large = await host.locator('.meeting-screen').boundingBox();
  const strip = await host.locator('.meeting-strip .meeting-tile').first().boundingBox();
  assert.ok(large.width > 3 * strip.width, 'the screen is large beside the strip');
  await shot(host, 'host-shared-screen-1280'); await shot(mia, 'guest-shared-screen-390'); await shot(jo, 'guest-own-screen-1280');
  await jo.getByRole('button', { name: 'Stop sharing' }).click();
  await host.locator('.meeting-screen').waitFor({ state: 'detached' });

  // the host's screen, as guests see it
  await host.getByRole('button', { name: 'Share screen' }).click();
  await until('the host\'s screen', () => jo.locator('.meeting-screen video').count(), (count) => count === 1);
  await until('it shows', () => jo.locator('.meeting-screen video').evaluate((video) => video.videoWidth), (width) => width > 640);
  await shot(jo, 'guest-shared-screen-1280');
  await host.getByRole('button', { name: 'Stop sharing' }).first().click();

  // the live chat reaches everybody in the call and is no message of the room
  await jo.getByRole('button', { name: 'Chat', exact: true }).click();
  await jo.getByLabel('Message', { exact: true }).fill('Hello <b>all</b>');
  await jo.getByRole('button', { name: 'Send' }).click();
  await host.getByRole('button', { name: 'Chat', exact: true }).click();
  await host.locator('.live-chat').getByText('Hello <b>all</b>').waitFor();
  await host.locator('.live-chat').getByLabel('Message', { exact: true }).fill('Welcome, both');
  await host.locator('.live-chat').getByRole('button', { name: 'Send' }).click();
  await jo.getByText('Welcome, both').waitFor();
  await mia.getByRole('button', { name: 'Chat', exact: true }).click();
  await mia.getByText('Welcome, both').waitFor();
  await shot(jo, 'guest-chat-1280'); await shot(mia, 'guest-chat-390'); await shot(host, 'host-chat-1280');
  await mia.getByRole('button', { name: 'Close chat' }).click();
  const kept = JSON.stringify(await Promise.all((await runtime.client.call('chats.list')).map((chat) => runtime.client.call('chats.messages', { conversationId: chat.id }).catch(() => null))));
  assert.ok(!kept.includes('Hello <b>') && !kept.includes('Welcome, both'), 'the live chat is not kept');

  // out: the host removes one, and leaving ends it for the other
  await host.locator('.meeting-tile[aria-label^="Mia"]').hover();
  await host.getByRole('button', { name: 'Remove Mia' }).click();
  const sure = host.getByRole('dialog').getByRole('button', { name: 'Remove' });
  if (await sure.count()) await sure.click();
  await mia.getByText('The host removed you from the meeting').waitFor();
  await shot(mia, 'guest-removed-390');
  await until('Jo sees two', () => tiles(jo).count(), (count) => count === 2);
  await host.getByRole('button', { name: 'Leave', exact: true }).click();
  await jo.getByText('The meeting is over').waitFor();
  await shot(jo, 'guest-over-1280');

  t.diagnostic(JSON.stringify(stats));
  assert.deepEqual(errors, [], 'no page error');
  assert.ok(asked.every((url) => url.startsWith('https://openautark.com/meet/') || url.endsWith('/favicon.ico')), asked.join('\n'));
});
