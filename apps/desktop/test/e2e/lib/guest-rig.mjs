// What the guest-meeting end-to-end tests share: the website's guest page served from this checkout as its build makes it,
// a browser with Chromium's fake microphone, camera and screen, the pages' way to relays on this PC (local-relays.mjs) with our own
// server out of reach, the app's side of a guest link, and what a page's WebRTC really received. Uses an installed Chrome or Edge
// through playwright-core.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import WebSocket from 'ws';
import { detectChannel } from '../../../src/runtime/browser/channel.ts';
import { GuestDoors } from '../../../src/runtime/devices/guest-doors.ts';
import { guestAssets, guestModule } from '../../../../website/src/guest-assets.mjs';
import { guestLinks } from '../../helpers/guest-links.ts';
import { isRelay } from './local-relays.mjs';

function installedChannel() {
  try { return detectChannel(); } catch { return undefined; }
}
export const channel = process.env.WORKFORCE_PWA_CHANNEL || installedChannel();
const src = path.resolve(import.meta.dirname, '../../../src');
const website = path.resolve(src, '../../website');

/** Every socket of a page to the internet: the public relays are those of this PC, everything else is out of reach – our own
 * server above all. `asked` notes the address of each that was refused. */
export async function onlyRelays(page, side, asked = []) {
  await page.routeWebSocket((url) => url.protocol === 'wss:', (socket) => {
    if (!isRelay(socket.url())) { asked.push(socket.url()); void socket.close(); return; }
    const up = new WebSocket(side.at(new URL(socket.url()).host));
    const waiting = [];
    socket.onMessage((data) => { if (up.readyState === 1) up.send(data); else waiting.push(data); });
    up.on('open', () => { for (const data of waiting) up.send(data); });
    up.on('message', (data) => socket.send(data.toString()));
    up.on('close', () => { void socket.close().catch(() => undefined); });
    up.on('error', () => undefined);
    socket.onClose(() => up.close());
  });
}

/** The guests.* calls of a window, answered as the app's runtime does (runtime/rpc/handlers/guests.ts takes them from the desktop
 * window only, never from a browser page; unit/devices/guest-doors.test.ts has that way). */
function guestCalls(side, offer, through) {
  const finder = side.finder();
  const doors = new GuestDoors({ finding: { way: (spec) => finder.way(spec), onChange: () => () => undefined }, offer: (_to, one) => offer(one), through });
  const { methods } = guestLinks(doors);
  return (method, params) => methods[method]?.(params);
}

/** A page's socket to its runtime, with what only a desktop window may ask answered here: a guest link, and what `also` takes
 * (true: it answers this frame itself). */
export const asWindow = (side, also = () => false) => {
  let hears; // the socket that asked last: the page connects again, the link stays
  const guests = guestCalls(side, (data) => hears?.({ event: 'guests.offer', data }));
  return (page) => {
    const server = page.connectToServer();
    const send = (frame) => page.send(JSON.stringify(frame));
    page.onMessage((raw) => {
      let frame;
      try { frame = JSON.parse(String(raw)); } catch { /* not a call */ }
      const result = guests(frame?.method, frame?.params);
      if (result) { hears = send; void Promise.resolve(result).then((result) => send({ id: frame.id, result })); return; }
      if (!also(frame, send)) server.send(raw);
    });
  };
};

/** The guest page of this checkout as the place where a host's window runs: `window.guestRpc` is what hostGuests asks for.
 * `through`: two logins at a PC that passes on (GuestDoors). */
export async function openHost(browser, relays, seen, watch, through) {
  const side = relays.side();
  const page = await openGuest(browser, side, 'https://openautark.com/meet/3/', {}, seen, watch);
  const guests = guestCalls(side, (offer) => page.evaluate((one) => window.guestOffer?.(one), offer).catch(() => undefined), through);
  await page.exposeFunction('guestCall', (method, params) => guests(method, params));
  await page.evaluate(() => {
    window.guestRpc = { call: (method, params) => window.guestCall(method, params), on: (_event, hear) => { window.guestOffer = hear; return () => undefined; } };
  });
  return page;
}

const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' };
const assets = await guestAssets(website);
/** The website's /meet folder as its build makes it: the older hosts' page as it lies there, the current one under 3/. */
function guestFile(name) {
  const file = !name || name.endsWith('/') ? name + 'index.html' : name;
  const contentType = TYPES[file.split('.').pop()];
  if (!file.startsWith('3/') || file === '3/index.html') return { contentType, body: readFileSync(path.join(website, 'public/meet', file), 'utf8') };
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
  const play = HTMLMediaElement.prototype.play;
  window.testRefused = []; // what the browser would not start, and when
  HTMLMediaElement.prototype.play = function () {
    const started = play.call(this);
    started.catch((error) => window.testRefused.push([error.name, Math.round(performance.now()), navigator.userActivation?.isActive]));
    return started;
  };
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
export async function until(what, read, good, ms = 30_000, more = () => '') {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (good(value)) return value;
    if (Date.now() > end) assert.fail(what + ': ' + JSON.stringify(value) + await more());
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
const refused = (page) => page.evaluate(() => window.testRefused ?? []);
/** Sound and pictures go on arriving over `count` connections. Where the browser refused a voice that came long after the guest's last click, the guest clicks, as a person would. */
export async function hearsAndSees(name, page, count) {
  const guest = page.url().startsWith('https://openautark.com/meet/');
  let clicked = 0;
  const read = async () => {
    const no = guest ? (await refused(page)).filter(([why]) => why === 'NotAllowedError').length : 0;
    if (no > clicked) { clicked = no; await page.locator('.meeting-tile').first().click(); }
    return received(page);
  };
  const before = await until(name + ' is connected', read, (all) => all.length === count);
  return until(name + ' hears and sees everyone', read, (all) => all.length === count
    && all.every((one, at) => one.audio > (before[at]?.audio ?? 0) + 20 && one.energy > 0 && one.frames > (before[at]?.frames ?? 0) + 10),
  30_000, async () => ', refused by the browser: ' + JSON.stringify(await refused(page)));
}

export const guestBrowser = () => chromium.launch({ channel, headless: true, args: ['--disable-gpu', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=user-gesture-required'] });

/** A person without the app opens the link, on a computer of their own (`side` of local-relays.mjs). `seen` collects the addresses the page asked for and its errors, `watch` reads its connections. */
export async function openGuest(browser, side, link, options, seen = { asked: [], errors: [] }, watch = [watchPeers]) {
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
    return route.fulfill({ headers: { date: new Date().toUTCString() }, ...guestFile(url.pathname.slice('/meet/'.length)) });
  });
  await onlyRelays(page, side, asked);
  await page.goto(link);
  return page;
}
