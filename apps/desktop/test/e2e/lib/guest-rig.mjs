// What the guest-meeting end-to-end tests share: the website's guest page served from this checkout as its build makes it,
// a browser with Chromium's fake microphone, camera and screen, the bridge to a local relay, and what a page's WebRTC
// really received. Uses an installed Chrome or Edge through playwright-core.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import WebSocket from 'ws';
import { detectChannel } from '../../../src/runtime/browser/channel.ts';
import { DEFAULT_RELAY } from '../../../src/shared/model/relay.ts';
import { guestAssets, guestModule } from '../../../../website/src/guest-assets.mjs';

function installedChannel() {
  try { return detectChannel(); } catch { return undefined; }
}
export const channel = process.env.WORKFORCE_PWA_CHANNEL || installedChannel();
const src = path.resolve(import.meta.dirname, '../../../src');
const website = path.resolve(src, '../../website');

/** The page's socket to Autark's relay goes to the local one instead. */
export const bridge = (relay) => (page) => {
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
/** The website's /meet folder as its build makes it: the older hosts' page as it lies there, the current one under 2/. */
function guestFile(name) {
  const file = !name || name.endsWith('/') ? name + 'index.html' : name;
  const contentType = TYPES[file.split('.').pop()];
  if (!file.startsWith('2/') || file === '2/index.html') return { contentType, body: readFileSync(path.join(website, 'public/meet', file), 'utf8') };
  const own = file.slice(2);
  if (assets[own]) return { contentType, body: assets[own] };
  const module = own.replace(/\.js$/, '');
  return { contentType, body: guestModule(readFileSync(path.join(src, module + '.ts'), 'utf8'), module) };
}

/** Keeps the page's peer connections, to read what they really received. */
export const watchPeers = () => {
  const Peer = window.RTCPeerConnection;
  window.testPeers = [];
  window.RTCPeerConnection = class extends Peer { constructor(...args) { super(...args); window.testPeers.push(this); } };
};
/** The waiting room needs exactly one control channel, and no media. */
export async function waitingForAdmission(page) {
  assert.deepEqual(await page.evaluate(() => window.testPeers.map(peer => [peer.sctp?.state, peer.getTransceivers().length])), [['connected', 0]]);
}
/** Only the media connections: the separate guest control channel never decodes sound or pictures. */
export const received = (page) => page.evaluate(async () => Promise.all(window.testPeers.filter((peer) => peer.connectionState === 'connected' && peer.getTransceivers().length).map(async (peer) => {
  const sum = { audio: 0, energy: 0, frames: 0, width: 0 };
  for (const one of (await peer.getStats()).values()) {
    if (one.type !== 'inbound-rtp') continue;
    if (one.kind === 'audio') { sum.audio += one.packetsReceived; sum.energy += one.totalAudioEnergy ?? 0; }
    else { sum.frames += one.framesDecoded ?? 0; sum.width = Math.max(sum.width, one.frameWidth ?? 0); }
  }
  return sum;
})));
export async function until(what, read, good, ms = 30_000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (good(value)) return value;
    if (Date.now() > end) assert.fail(what + ': ' + JSON.stringify(value));
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
/** Sound and pictures go on arriving over `count` connections. */
export async function hearsAndSees(name, page, count) {
  const before = await until(name + ' is connected', () => received(page), (all) => all.length === count);
  return until(name + ' hears and sees everyone', () => received(page), (all) => all.length === count
    && all.every((one, at) => one.audio > (before[at]?.audio ?? 0) + 20 && one.energy > 0 && one.frames > (before[at]?.frames ?? 0) + 10));
}

export const guestBrowser = () => chromium.launch({ channel, headless: true, args: ['--disable-gpu', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=user-gesture-required'] });

/** A person without the app opens the link. `seen` collects the addresses the page asked for and its errors, `watch` reads its connections. */
export async function openGuest(browser, relay, link, options, seen = { asked: [], errors: [] }, watch = [watchPeers]) {
  const { asked, errors } = seen;
  const page = await (await browser.newContext(options)).newPage();
  page.setDefaultTimeout(20_000);
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (line) => { if (line.type() === 'error' && !line.text().includes('favicon')) errors.push(line.text()); });
  await page.addInitScript(...watch);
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
