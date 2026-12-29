// Electron window check of a whole call's seat in an outside meeting (CEO 19.12.2026), against a stand-in page for Google Meet
// (lib/meeting-stand-in.mjs; no real service): a person in the Autark call says one tone, a web guest of it a second, a person
// outside a third.
//   * each hears the others and not themselves; the seat's picture and its name say who is in the Autark call;
//   * a camera outside is seen in the call;
//   * another link moves the seat, the call's end closes it; a service that turns it away or asks for a human is told in the chat and on the stage,
//     and where only a person gets on, the seat stays and offers them "Finish joining".
// Silent: the microphone is a file and the app runs with --mute-audio.
// The guest needs a browser of its own: WORKFORCE_GUEST_BROWSER=<chromium or its headless shell>, else an installed Chrome or Edge;
// with neither the test runs without the guest and says so.
// Run: npm run test:ui (needs a fresh build). SCREENSHOTS=<dir> keeps the shots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, chromium } from 'playwright-core';
import { DEFAULT_RELAY } from '../../src/shared/model/relay.ts';
import { bridge, channel, openGuest, watchPeers } from '../e2e/lib/guest-rig.mjs';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { startRelay } from '../unit/rendezvous/rig.ts';
import { runtimeInfo } from './lib/runtime-info.mjs';
import { filmOutside, heardOutside, listen, meetings, pictureOutside, standIn } from './lib/meeting-stand-in.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
// Hz. Microphones are levelled up so far that two voices at once clip in the mix, and clipping adds 2a - b and 2b - a: neither
// may lie near the third tone, or it reads as an echo (a guest at 2130 Hz left 2 x 1310 - 2130 = 490 Hz at -40 dB).
const INSIDE = 1310;
const OUTSIDE = 500;
const GUEST = 2870;
const TONES = [INSIDE, OUTSIDE, GUEST];

/** 48 kHz mono 16-bit: a quiet tone, on and off, so no noise filter takes it for a hum. */
function beeps(hertz, seconds) {
  const rate = 48_000;
  const data = Buffer.alloc(rate * 2 * seconds);
  for (let at = 0; at < rate * seconds; at++) if (at % rate < rate * 0.6) data.writeInt16LE(Math.round(6_000 * Math.sin(2 * Math.PI * hertz * at / rate)), at * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii'); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii'); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii'); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

async function fakeSpeechServer() {
  const server = http.createServer((req, res) => {
    const reply = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.method === 'GET' && req.url === '/v1/models') return reply(200, { object: 'list', data: [{ id: 'whisper-1', object: 'model' }] });
    if (req.method === 'POST' && req.url === '/v1/audio/transcriptions') { req.resume(); req.on('end', () => reply(200, { text: '' })); return undefined; }
    return reply(404, { error: { message: 'not here' } });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: server.address().port, close: () => new Promise((resolve) => server.close(resolve)) };
}

async function until(what, read, good, ms = 40_000) {
  for (const end = Date.now() + ms; ; await new Promise((done) => { setTimeout(done, 300); })) {
    const value = await read();
    if (good(value)) return value;
    if (Date.now() > end) assert.fail(`${what}: ${JSON.stringify(value)}`);
  }
}

test('a call with a Google Meet link: both sides hear each other, the names are shown, the seat follows the link and the call', { timeout: 400_000 }, async (t) => {
  const speech = await fakeSpeechServer();
  t.after(() => speech.close());
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-bridge-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const microphone = path.join(profile, 'beeps.wav');
  await writeFile(microphone, beeps(INSIDE, 20));
  // The host can answer a guest before its microphone is open. Give it numeric LAN candidates here (no STUN is reachable), not mDNS names.
  const app = await electron.launch({
    executablePath: electronPath, args: [root, '--disable-features=WebRtcHideLocalIpsWithMdns', '--mute-audio', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${microphone}`], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await app.close().catch(() => undefined);
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  await standIn(app, OUTSIDE);
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const relay = await startRelay();
  t.after(() => relay.close());
  await page.addInitScript(watchPeers);
  await page.routeWebSocket(DEFAULT_RELAY, bridge(relay));
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' }, profile: { name: 'Stan Test' } });
  await rpc.call('accounts.add', { provider: 'vllm', label: 'Local whisper', baseUrl: `http://127.0.0.1:${speech.port}/v1` });
  await rpc.call('models.list', { refresh: true });
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await rpc.call('chats.create', { title: 'Design sync', agentIds: [manager.id], room: true });
  const link = (code) => rpc.call('chats.update', { id: chat.id, settings: { outsideLink: code && `https://meet.google.com/${code}` } });
  const lines = async () => (await rpc.call('messages.list', { conversationId: chat.id })).map((message) => message.body ?? '');
  await link('abc-defg-hij');
  await page.reload();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await page.evaluate((id) => { location.hash = `#/meeting/${id}`; }, chat.id);
  await page.locator('.meeting-join').click({ timeout: 20_000 });

  const entered = (code) => until(`in ${code}`, () => meetings(app), (open) => open.length === 1 && open[0].path === `/${code}` && open[0].connected && open[0].seat.leg === 'connected' && open[0].film > 0);
  const seat = (await entered('abc-defg-hij'))[0];
  assert.equal(seat.name, 'Stan Test, Manager (AI) (Autark)', 'the name it knocked with: who is in the call, agents too');
  assert.deepEqual([seat.muted, seat.visible, seat.presses], [true, false, 1]);
  await until('told', lines, (all) => all.includes('Google Meet joined the call'));

  /** What a window's connections bring in, all of them together: the loudest of each tone (dB). */
  const heardIn = (window) => window.evaluate(async ([code, tones]) => {
    const ctx = new AudioContext();
    const spectrum = ctx.createAnalyser();
    spectrum.fftSize = 4096;
    for (const peer of globalThis.testPeers.filter((one) => one.connectionState === 'connected')) for (const { track } of peer.getReceivers()) if (track.kind === 'audio') ctx.createMediaStreamSource(new MediaStream([track])).connect(spectrum);
    const levels = await new Function(`return (${code})`)()(spectrum, tones, 3_000);
    await ctx.close();
    return levels;
  }, [listen.toString(), TONES]);
  let jo;
  /** Everyone hears each other and never themselves. */
  const allWays = async (when) => {
    const ears = [['outside', OUTSIDE, () => heardOutside(app, TONES)], ['inside', INSIDE, () => heardIn(page)], ...(jo ? [['the guest', GUEST, () => heardIn(jo)]] : [])];
    const voices = ears.map(([, tone]) => tone);
    for (const [who, own, hear] of ears) {
      const others = (levels) => voices.filter((tone) => tone !== own).map((tone) => levels[TONES.indexOf(tone)]);
      const levels = await until(`${when}: ${who} hears the others`, hear, (all) => others(all).every((level) => level > -60));
      t.diagnostic(`${when}: ${who} hears ${voices.map((tone) => `${tone} Hz${tone === own ? ' (own)' : ''} at ${levels[TONES.indexOf(tone)]} dB`).join(', ')}`);
      assert.ok(Math.min(...others(levels)) - levels[TONES.indexOf(own)] > 20, `${who} does not hear themselves`);
    }
  };
  const stage = page.locator('.meeting-notice.outside');
  await allWays('first meeting');
  assert.equal(await stage.count(), 0, 'nothing to say once it is in');
  const openIt = page.locator('.meeting-outside-row .meeting-outside').last();
  assert.equal(await openIt.count(), 0, 'no link to open while the call is in there');
  await writeFile(path.join(shots, 'bridge-outside-sees.png'), await pictureOutside(app));
  await filmOutside(app);
  await until('the camera outside is seen in the call', () => page.evaluate(() => [...document.querySelectorAll('video')].filter((one) => one.videoWidth > 0).map((one) => {
    const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');
    pen.drawImage(one, one.videoWidth / 2, one.videoHeight / 2, 1, 1, 0, 0, 1, 1);
    return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3);
  })), (all) => all.some(([red, green, blue]) => red > 170 && green > 60 && green < 160 && blue < 70));
  await page.screenshot({ path: path.join(shots, 'bridge-inside.png') });

  const executablePath = process.env.WORKFORCE_GUEST_BROWSER;
  if (executablePath || channel) {
    const voice = path.join(profile, 'guest.wav');
    await writeFile(voice, beeps(GUEST, 20));
    const browser = await chromium.launch({ ...(executablePath ? { executablePath } : { channel }), headless: true, args: ['--disable-gpu', '--mute-audio', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${voice}`] });
    t.after(() => browser.close());
    await page.getByRole('button', { name: 'Invite guests' }).click();
    const field = page.getByLabel('Guest link', { exact: true });
    const address = await until('the guest link', () => field.inputValue(), (value) => value.startsWith('https://'));
    await page.getByRole('button', { name: 'Close', exact: true }).first().click();
    const guest = await openGuest(browser, relay, address, { viewport: { width: 1180, height: 800 } });
    await guest.getByLabel('Your name').fill('Jo');
    await guest.getByRole('button', { name: 'Join', exact: true }).click();
    await page.getByRole('group', { name: 'Jo (guest) wants to join' }).getByRole('button', { name: 'Let in' }).click();
    jo = guest;
    await allWays('with a web guest');
    await writeFile(path.join(shots, 'bridge-outside-sees-guest.png'), await pictureOutside(app));
    await jo.screenshot({ path: path.join(shots, 'bridge-guest.png') });
  } else t.diagnostic('no browser for a web guest here: that part did not run');

  await link('xyz-defg-hij');
  await entered('xyz-defg-hij');
  await allWays('another link');

  for (const [code, says, act, stay] of [['rob-otro-bot', /checks whether a person is joining\. Press "Finish joining"/, 'Finish joining', 1], ['den-iedd-den', /did not let Autark in/, 'Try again', 0]]) {
    await link(code);
    await until(`${code} is told`, lines, (all) => all.some((line) => says.test(line)));
    await until(`${code} is on the stage`, () => stage.allInnerTexts(), (all) => all.length === 1 && says.test(all[0]));
    await page.locator('.meeting-outside-row').getByRole('button', { name: act, exact: true }).waitFor({ timeout: 10_000 });
    await until(`${code}: its window ${stay ? 'waits for them' : 'is gone'}`, () => app.evaluate(({ BrowserWindow }, end) => BrowserWindow.getAllWindows().filter((one) => URL.parse(one.webContents.getURL())?.pathname === `/${end}`).length, code), (open) => open === stay);
  }
  assert.equal((await openIt.textContent()).trim(), 'Open in Google Meet', 'turned away: the person opens the same link themselves');
  await page.screenshot({ path: path.join(shots, 'bridge-refused.png') });
  await rpc.call('chats.update', { id: chat.id, settings: { outsideLink: 'https://zoom.us/j/81234567890' } });
  await until('Zoom waits for a person', () => stage.allInnerTexts(), (all) => all.length === 1 && all[0].includes('This call is not in Zoom yet'));
  assert.equal((await openIt.textContent()).trim(), 'Open in Zoom');
  await page.screenshot({ path: path.join(shots, 'bridge-zoom.png') });
  await link('end-defg-hij');
  await entered('end-defg-hij');
  await until('the stage is free again', () => stage.count(), (count) => count === 0);
  await page.locator('.meeting-controls').getByRole('button', { name: 'Leave', exact: true }).click();
  await until('the call is over: every window of the seat is gone', () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((one) => one.webContents.getURL()).filter((url) => /meet\.google|meeting-bridge/.test(url))), (open) => open.length === 0);
  t.diagnostic((await lines()).join(' | '));
  assert.deepEqual(errors, [], 'no renderer errors');
});
