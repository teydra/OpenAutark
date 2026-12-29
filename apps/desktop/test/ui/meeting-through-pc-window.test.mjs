// Sound and pictures of a guest meeting through a PC of the company, once over UDP and once over TCP: the real app window
// (Electron) is the host and relays with its own relay (runtime/calls/relay), a guest comes in with Chrome. The introduction
// stays direct, as in meeting-relay-window.test.mjs; every connection that got the relay's login may use nothing but it.
// Chromium's fake microphone and camera only; the introduction service is a local one.
// Run after building the app: node --test --import ./test/ui/lib/env.mjs test/ui/meeting-through-pc-window.test.mjs

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { _electron as electron } from 'playwright-core';
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { DEFAULT_RELAY } from '../../src/shared/model/relay.ts';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { bridge, channel, guestBrowser, hearsAndSees, openGuest, until } from '../e2e/lib/guest-rig.mjs';
import { startRelay } from '../unit/rendezvous/rig.ts';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
// Numeric local addresses for the introduction, no mDNS names.
const FAKE = ['--disable-features=WebRtcHideLocalIpsWithMdns', '--mute-audio', '--disable-gpu', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=user-gesture-required'];

/** Keeps the page's connections to read them. One with the relay's login may only relay, over `window.testWay`; no other asks a STUN server. */
const watch = (way) => {
  const Peer = window.RTCPeerConnection;
  window.testWay = way;
  window.testPeers = [];
  window.RTCPeerConnection = class extends Peer {
    constructor(config, ...rest) {
      const iceServers = (config?.iceServers ?? []).map((one) => ({ ...one, urls: [one.urls].flat().filter((url) => url.startsWith('turn:') && url.endsWith('transport=' + window.testWay)) })).filter((one) => one.urls.length);
      super({ ...config, iceServers, ...(iceServers.length ? { iceTransportPolicy: 'relay' } : {}) }, ...rest);
      window.testPeers.push(this);
    }
  };
};
/** The way of each open media connection: this side's kind of address and its way to the relay, then the other side's kind. */
const ways = (page) => page.evaluate(async () => Promise.all(window.testPeers.filter((peer) => peer.connectionState === 'connected' && peer.getTransceivers().length).map(async (peer) => {
  const stats = await peer.getStats();
  const pair = stats.get([...stats.values()].find((one) => one.type === 'transport')?.selectedCandidatePairId);
  const mine = stats.get(pair?.localCandidateId);
  return [mine?.candidateType, mine?.relayProtocol, stats.get(pair?.remoteCandidateId)?.candidateType].join(' ');
})));

test('a guest and the app hear and see each other through the PC, over UDP and over TCP', { timeout: 240_000, skip: !channel }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-meeting-through-pc-'));
  const server = await startRelay();
  let app, browser, rpc;
  t.after(async () => {
    rpc?.close();
    await browser?.close().catch(() => undefined);
    await app?.close().catch(() => undefined);
    await server.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  });
  app = await electron.launch({ executablePath: electronPath, args: [...FAKE, root], cwd: root, timeout: 90_000, env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0', WORKFORCE_TEST_RELAY: '127.0.0.1' }) });
  browser = await guestBrowser();
  const host = await app.firstWindow();
  host.setDefaultTimeout(30_000);
  await host.waitForSelector('.shell', { timeout: 90_000 });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { completed: true, step: 'done' }, profile: { company: 'Dojo', name: 'Kim' } });
  await host.addInitScript(watch, 'udp');
  await host.routeWebSocket(DEFAULT_RELAY, bridge(server));
  await host.reload();
  await host.waitForSelector('.shell', { timeout: 90_000 });

  await rpc.call('chats.create', { title: 'Weekly', agentIds: [], room: true });
  await host.evaluate(() => { location.hash = '#/calls'; });
  await host.getByRole('button', { name: 'Invite guests to Weekly', exact: true }).click();
  const field = host.getByLabel('Guest link', { exact: true });
  const link = await until('the link', () => field.inputValue(), (value) => value.startsWith('https://'));
  await host.getByRole('button', { name: 'Close', exact: true }).first().click();

  const seen = { asked: [], errors: [] };
  for (const [name, way] of [['Jo', 'udp'], ['Mia', 'tcp']]) {
    await host.evaluate((next) => { window.testWay = next; }, way);
    const guest = await openGuest(browser, server, link, { viewport: { width: 1280, height: 800 } }, seen, [watch, way]);
    await guest.getByLabel('Your name').fill(name);
    await guest.getByRole('button', { name: 'Turn camera on' }).click();
    await guest.locator('.guest-preview video').waitFor();
    await guest.getByRole('button', { name: 'Join', exact: true }).click();
    await guest.getByText('Waiting to be let in').waitFor();
    await host.getByRole('group', { name: `${name} (guest) wants to join` }).getByRole('button', { name: 'Let in' }).click();
    if (way === 'udp') await host.getByRole('button', { name: 'Turn camera on' }).click();
    for (const [who, page] of [['the app', host], [name, guest]]) {
      await hearsAndSees(`${who}, ${way}`, page, 1);
      const found = await ways(page);
      t.diagnostic(`${who}: ${found}`);
      assert.deepEqual(found, [`relay ${way} relay`], `${who} goes through the PC`);
    }
    await guest.context().close();
    await until(`${name} is gone`, () => ways(host), (all) => all.length === 0);
  }
  assert.deepEqual(seen.errors, [], 'no page error');
});
