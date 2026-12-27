// A meeting through a PC of the company (runtime/calls/relay): the real app window is the host, two people come in from
// their browsers, and nobody has a direct way to anybody. All sound and pictures go through the relay this very app opens
// for the meeting; what arrives is read from each side's WebRTC. The relay's process is ended in the middle and everybody
// hears and sees again; a second PC of the company takes the relay and gives it back; a guest who is put out loses it; and
// when the host leaves, its process and its port are gone.
// By itself the test makes every connection "relay only" on this PC's loopback. In networks of its own (MEETING_RELAY_ADDRESS:
// the address the app relays at; MEETING_RELAY_BROWSERS: one browser command per guest, each in another network) nothing is
// forced: there the networks let nothing through but the relay's ports.
// Microphone, camera and screen are Chromium's fake ones, never a person's; the meeting server is a local one.
// Run: npm run build && node --test --import ./test/ui/lib/env.mjs test/ui/meeting-relay-window.test.mjs

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { connect as dial } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, chromium } from 'playwright-core';
import { DEFAULT_RELAY } from '../../src/shared/model/relay.ts';
import { connect, connectYes, shownCode, startRuntime } from '../e2e/lib/runtime-client.mjs';
import { bridge, channel, guestBrowser, hearsAndSees, openGuest, received, until } from '../e2e/lib/guest-rig.mjs';
import { startRelay } from '../unit/rendezvous/rig.ts';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const address = process.env.MEETING_RELAY_ADDRESS ?? '127.0.0.1';
const commands = process.env.MEETING_RELAY_BROWSERS?.split(',');
const forced = !process.env.MEETING_RELAY_ADDRESS;
const PORT = 47_814;
const FAKE = ['--mute-audio', '--disable-gpu', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=user-gesture-required'];

/** Keeps the page's connections to read them; without networks of their own they may only use a relay. */
const watch = (relayOnly) => {
  const Peer = window.RTCPeerConnection;
  window.testPeers = [];
  window.RTCPeerConnection = class extends Peer {
    constructor(config, ...rest) {
      super(relayOnly ? { ...config, iceTransportPolicy: 'relay' } : config, ...rest);
      window.testPeers.push(this);
      this.told = [];
      const tell = (line) => { if (this.told.length < 40) this.told.push([Date.now(), line]); };
      tell(`made with ${(config?.iceServers ?? []).flatMap((one) => one.urls).join(' ') || 'no server'}`);
      this.addEventListener('signalingstatechange', () => tell(this.signalingState));
      this.addEventListener('connectionstatechange', () => tell(this.connectionState));
      this.addEventListener('icecandidate', ({ candidate }) => { if (candidate?.type === 'relay') tell(`relay ${candidate.relayProtocol ?? ''} ${candidate.address}`); });
      this.addEventListener('icecandidateerror', (event) => tell(`${event.url} ${event.errorCode} ${event.errorText}`));
    }
  };
};
/** What happened to every connection a page ever made, in ms after `from`. */
const story = (page, from) => page.evaluate((zero) => window.testPeers.map((peer) => `${peer.connectionState}: ${peer.told.map(([at, line]) => `+${at - zero} ${line}`).join(', ')}`).join('\n  '), from).catch(String);
/** The way each open connection of a page goes: 'relay udp – relay'. */
const ways = (page) => page.evaluate(async () => Promise.all(window.testPeers.filter((peer) => peer.connectionState === 'connected').map(async (peer) => {
  const all = [...(await peer.getStats()).values()];
  const by = new Map(all.map((one) => [one.id, one]));
  const pair = by.get(all.find((one) => one.type === 'transport')?.selectedCandidatePairId);
  const [mine, theirs] = [by.get(pair?.localCandidateId), by.get(pair?.remoteCandidateId)];
  return `${mine?.candidateType} ${mine?.relayProtocol ?? mine?.protocol} – ${theirs?.candidateType}, ${Math.round((pair?.currentRoundTripTime ?? 0) * 1000)} ms`;
})));
const relayPids = () => { try { return execFileSync('pgrep', ['-f', 'relay\\.mjs$']).toString().trim().split('\n').map(Number); } catch { return []; } };
const listens = (port) => new Promise((resolve) => {
  const socket = dial(port, address);
  const done = (open) => { socket.destroy(); resolve(open); };
  socket.once('connect', () => done(true)); socket.once('error', () => done(false)); setTimeout(() => done(false), 1_500).unref();
});

test('nobody has a direct way: the app\'s own relay carries the meeting, comes back, moves and ends with it', { timeout: 900_000, skip: !channel && !commands }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-meeting-relay-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const server = await startRelay();
  const env = { WORKFORCE_TEST_RELAY: address, WORKFORCE_DISCOVERY_TARGETS: '127.0.0.2,127.0.0.3' };
  const app = await electron.launch({ executablePath: electronPath, args: [...FAKE, ...(forced ? [] : ['--no-sandbox']), root], cwd: root, timeout: 90_000, env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0', ...env }, { discovery: env.WORKFORCE_DISCOVERY_TARGETS }) });
  const browsers = commands ? await Promise.all(commands.map((executablePath) => chromium.launch({ executablePath, headless: true, args: [...FAKE, '--no-sandbox'] }))) : [await guestBrowser()];
  let rpc;
  let office;
  t.after(async () => {
    rpc?.close?.();
    for (const browser of browsers) await browser.close().catch(() => undefined);
    await app.close().catch(() => undefined);
    await office?.stop();
    await server.close();
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  const host = await app.firstWindow();
  host.setDefaultTimeout(30_000);
  await host.waitForSelector('.shell', { timeout: 90_000 });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { completed: true, step: 'done' }, profile: { company: 'Dojo', name: 'Kim' } });
  await host.addInitScript(watch, forced);
  await host.routeWebSocket(DEFAULT_RELAY, bridge(server));
  await host.reload();
  await host.waitForSelector('.shell', { timeout: 90_000 });
  assert.equal(await listens(PORT), false, 'no port is open before a meeting');

  await rpc.call('chats.create', { title: 'Weekly', agentIds: [], room: true });
  await host.evaluate(() => { location.hash = '#/calls'; });
  await host.getByRole('button', { name: 'Invite guests to Weekly', exact: true }).click();
  const field = host.getByLabel('Guest link', { exact: true });
  const link = await until('the link', () => field.inputValue(), (value) => value.startsWith('https://'));
  await host.getByRole('button', { name: 'Close', exact: true }).first().click();
  assert.equal(await listens(PORT), false, 'a link alone opens nothing');

  const seen = { asked: [], errors: [] };
  const guests = [];
  for (const [at, name] of ['Jo', 'Mia'].entries()) {
    const page = await openGuest(browsers[at % browsers.length], server, link, { viewport: { width: 1280, height: 800 } }, seen, [watch, forced]);
    await page.getByLabel('Your name').fill(name);
    await page.getByRole('button', { name: 'Turn camera on' }).click();
    await page.locator('.guest-preview video').waitFor();
    await page.getByRole('button', { name: 'Join', exact: true }).click();
    await page.getByText('Waiting to be let in').waitFor();
    guests.push(page);
  }
  const [jo, mia] = guests;
  const letIn = Date.now();
  for (const name of ['Jo', 'Mia']) await host.getByRole('group', { name: `${name} (guest) wants to join` }).getByRole('button', { name: 'Let in' }).click();
  await host.getByRole('button', { name: 'Turn camera on' }).click();
  const everybody = [['host', host], ['Jo', jo], ['Mia', mia]];
  const stories = async (from = letIn) => { for (const [name, page] of everybody) t.diagnostic(`${name}\n  ${await story(page, from)}`); };
  const told = async (error) => { await stories(); throw error; };
  for (const [name, page] of everybody) await hearsAndSees(name, page, 2).catch(told);
  t.diagnostic(`everybody hears and sees everybody ${Date.now() - letIn} ms after Let in; load ${os.loadavg()[0].toFixed(1)} on ${os.cpus().length} cores`);
  await stories(); // which step took how long
  for (const [name, page] of everybody) {
    const all = await ways(page);
    t.diagnostic(`${name}: ${all.join(' | ')}`);
    assert.ok(all.every((way) => way.startsWith('relay ') && way.includes('– relay')), `${name} goes through the relay: ${all}`);
    await page.screenshot({ path: path.join(shots, `relay-${name.toLowerCase()}.png`) });
  }
  assert.equal(await listens(PORT), true);

  // from here on: how long until all three hear and see each other again
  const again = async (what) => {
    const from = Date.now();
    const marks = await Promise.all(everybody.map(([, page]) => page.evaluate(() => window.testPeers.length)));
    await Promise.all(everybody.map(async ([name, page], at) => {
      await until(`${name} has new connections`, () => page.evaluate((mark) => window.testPeers.slice(mark).filter((peer) => peer.connectionState === 'connected').length, marks[at]), (count) => count >= 2, 150_000);
      await hearsAndSees(name, page, 2);
    })).catch(told);
    t.diagnostic(`${what}: everybody hears and sees everybody again after ${Math.round((Date.now() - from) / 1000)} s; load ${os.loadavg()[0].toFixed(1)}`);
    await stories(from);
  };
  if (process.platform === 'linux') {
    const pids = relayPids();
    assert.equal(pids.length, 1, 'one process relays');
    const back = again('the relay\'s process was ended');
    process.kill(pids[0], 'SIGKILL');
    await back;
    assert.notDeepEqual(relayPids(), pids);
  }

  // a second PC of the company takes over, and the first again when that one is switched off
  office = await startRuntime({ env: { ...env, WORKFORCE_DISCOVERY_TARGETS: '127.0.0.3,127.0.0.2' }, firstRun: true, startTimeoutMs: 180_000 });
  await until('the app accepts requests', () => rpc.call('remote.state').then(() => rpc.call('system.info')).then((one) => one.peer), (state) => state?.status === 'open', 45_000);
  const { deviceId } = (await office.client.call('remote.state')).self;
  await connectYes(office.client, (await rpc.call('remote.qr')).myId.url);
  await until('the second PC asks', () => rpc.call('remote.state').then((state) => state.incoming), (list) => list.length === 1, 45_000);
  const meeting = await host.evaluate(() => location.hash);
  await host.evaluate(() => { location.hash = '#/settings/devices'; }); // only the person's own screen may say yes
  const request = host.locator('.remote-request');
  await request.getByRole('textbox').fill(await shownCode(office.client), { timeout: 60_000 });
  await request.getByRole('button', { name: 'Accept', exact: true }).click();
  await until('it is online', () => rpc.call('devices.list').then((list) => list.find((device) => device.id === deviceId)?.status), (status) => status === 'online', 90_000);
  await host.evaluate((hash) => { location.hash = hash; }, meeting);
  await host.locator('.meeting-tile[aria-label^="Mia"]').waitFor();
  const moved = again('this PC no longer relays, the second one does');
  await rpc.call('settings.update', { devices: { meetingRelay: false } });
  await moved;
  const pcs = await host.evaluate(() => window.testPeers.filter((peer) => peer.connectionState === 'connected').map((peer) => JSON.stringify(peer.getConfiguration().iceServers)));
  t.diagnostic(`servers now: ${pcs.map((one) => one.replace(/"(username|credential)":"[^"]*"/g, '"$1":"…"'))[0]}`);
  const returned = again('the second PC went away, the first relays again');
  await rpc.call('settings.update', { devices: { meetingRelay: true } });
  await office.stop();
  office = undefined;
  await returned;

  // out: a guest who is put out, then the whole meeting
  await host.locator('.meeting-tile[aria-label^="Mia"]').hover();
  await host.getByRole('button', { name: 'Remove Mia' }).click();
  const sure = host.getByRole('dialog').getByRole('button', { name: 'Remove' });
  if (await sure.count()) await sure.click();
  await mia.getByText('The host removed you from the meeting').waitFor();
  await until('Jo still hears and sees the host', () => received(jo), (all) => all.length === 1);
  await host.getByRole('button', { name: 'Leave', exact: true }).click();
  await jo.getByText('The meeting is over').waitFor();
  await until('the port is closed', () => listens(PORT), (open) => !open, 15_000);
  if (process.platform === 'linux') assert.deepEqual(relayPids(), [], 'no relay process is left');
  assert.deepEqual(seen.errors, [], 'no page error');
});
