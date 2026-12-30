// The app window hosts two browser guests. They find its runtime over the public relays (played on this PC),
// but the waiting room, meeting and media must travel directly. A third guest has no direct route.
// Chromium's fake microphone and camera only. Run after building the app:
// node --test --import ./test/ui/lib/env.mjs test/ui/meeting-relay-window.test.mjs

import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { _electron as electron } from 'playwright-core';
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { channel, guestBrowser, hearsAndSees, openGuest, received, until, waitingForAdmission } from '../e2e/lib/guest-rig.mjs';
import { localRelays } from '../e2e/lib/local-relays.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
// The host can answer before opening its mic. Supply numeric LAN candidates in this isolated test, not mDNS names.
const FAKE = ['--disable-features=WebRtcHideLocalIpsWithMdns', '--mute-audio', '--disable-gpu', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=user-gesture-required'];

// Same machine: don't contact external STUN servers. Withhold local candidates only in the blocked browser.
const watch = (blocked) => {
  const Peer = window.RTCPeerConnection;
  window.testPeers = [];
  window.testDoors = [];
  window.turnRequested = false;
  window.RTCPeerConnection = class extends Peer {
    constructor(config, ...rest) {
      if (config?.iceServers?.some((one) => [one.urls].flat().some((url) => /^turns?:/i.test(url)))) window.turnRequested = true;
      super({ ...config, iceServers: [], ...(blocked ? { iceTransportPolicy: 'relay' } : {}) }, ...rest);
      window.testPeers.push(this);
    }
    createDataChannel(label, options) {
      const channel = super.createDataChannel(label, options);
      if (label === 'autark-guest') window.testDoors.push(channel);
      return channel;
    }
  };
};

// Include the control channel(s) as well as both media links. An empty set or an unknown pair isn't proof.
async function direct(name, page, count) {
  const ways = await page.evaluate(async () => Promise.all(window.testPeers.filter((peer) => peer.connectionState === 'connected').map(async (peer) => {
    const stats = await peer.getStats();
    const pair = stats.get([...stats.values()].find((one) => one.type === 'transport')?.selectedCandidatePairId);
    return [stats.get(pair?.localCandidateId)?.candidateType, stats.get(pair?.remoteCandidateId)?.candidateType];
  })));
  assert.equal(ways.length, count, name);
  assert.ok(ways.flat().every((kind) => ['host', 'srflx', 'prflx'].includes(kind)), name + ': ' + JSON.stringify(ways));
  assert.equal(await page.evaluate(() => window.turnRequested), false, name);
}

test('direct guest meeting: blocked route, admission, live media, fresh admission after a drop, removal and end', { timeout: 240_000, skip: !channel }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-meeting-direct-'));
  const shots = process.env.SCREENSHOTS;
  if (shots) await mkdir(shots, { recursive: true });

  const relays = await localRelays();
  let app, browser, rpc;
  t.after(async () => {
    rpc?.close();
    await browser?.close().catch(() => undefined);
    await app?.close().catch(() => undefined);
    await relays.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  });
  const env = testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0', WORKFORCE_TEST_RELAY: '', WORKFORCE_TEST_FIND: relays.side().at('') });
  app = await electron.launch({ executablePath: electronPath, args: [...FAKE, root], cwd: root, timeout: 90_000, env });
  browser = await guestBrowser();
  const host = await app.firstWindow();
  host.setDefaultTimeout(30_000);
  await host.waitForSelector('.shell', { timeout: 90_000 });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { completed: true, step: 'done' }, profile: { company: 'Dojo', name: 'Kim' }, devices: { meetingRelay: false } });
  await host.addInitScript(watch, false);
  await host.reload();
  await host.waitForSelector('.shell', { timeout: 90_000 });

  await rpc.call('chats.create', { title: 'Weekly', agentIds: [], room: true });
  await host.evaluate(() => { location.hash = '#/calls'; });
  await host.getByRole('button', { name: 'Invite guests to Weekly', exact: true }).click();
  const field = host.getByLabel('Guest link', { exact: true });
  const link = await until('the link', () => field.inputValue(), (value) => value.startsWith('https://'));
  await host.getByRole('button', { name: 'Close', exact: true }).first().click();

  const seen = { asked: [], errors: [] };
  const ask = (name) => host.getByRole('group', { name: name + ' (guest) wants to join' });
  const admit = (name) => ask(name).getByRole('button', { name: 'Let in' }).click();
  const join = async (name, blocked = false) => {
    const page = await openGuest(browser, relays.side(), link, { viewport: { width: 1280, height: 800 } }, seen, [watch, blocked]);
    await page.getByLabel('Your name').fill(name);
    await page.getByRole('button', { name: 'Turn camera on' }).click();
    await page.locator('.guest-preview video').waitFor();
    await page.getByRole('button', { name: 'Join', exact: true }).click();
    if (blocked) {
      await page.getByText('This Wi-Fi blocks the call.').waitFor();
      assert.equal(await ask(name).count(), 0);
      await direct(name, page, 0);
    } else {
      await page.getByText('Waiting to be let in').waitFor();
      await waitingForAdmission(page);
    }
    return page;
  };

  const blocked = await join('Pat', true);
  await blocked.context().close();

  const jo = await join('Jo');
  const mia = await join('Mia');
  await admit('Jo');
  await admit('Mia');
  await host.getByRole('button', { name: 'Turn camera on' }).click();
  const everybody = [['host', host, 4], ['Jo', jo, 3], ['Mia', mia, 3]];
  const check = () => Promise.all(everybody.map(async ([name, page, count]) => {
    await hearsAndSees(name, page, 2);
    await direct(name, page, count);
  }));
  await check();
  if (shots) for (const [name, page] of everybody) await page.screenshot({ path: path.join(shots, 'direct-' + name.toLowerCase() + '.png') });

  // Drop only Jo's line to the host. The other pair continues. Joining again needs new consent.
  await jo.evaluate(() => window.testDoors.at(-1).close());
  await jo.getByText('The connection was lost').waitFor();
  await hearsAndSees('Mia', mia, 1);
  await jo.getByRole('button', { name: 'Join again' }).click();
  await jo.getByText('Waiting to be let in').waitFor();
  await direct('Jo', jo, 1);
  assert.deepEqual(await received(jo), []);
  await admit('Jo');
  await jo.getByRole('button', { name: 'Turn camera on' }).click();
  await check();

  await host.locator('.meeting-tile[aria-label^="Mia"]').hover();
  await host.getByRole('button', { name: 'Remove Mia' }).click();
  const sure = host.getByRole('dialog').getByRole('button', { name: 'Remove' });
  if (await sure.count()) await sure.click();
  await mia.getByText('The host removed you from the meeting').waitFor();
  await hearsAndSees('Jo', jo, 1);
  await host.getByRole('button', { name: 'Leave', exact: true }).click();
  await jo.getByText('The meeting is over').waitFor();
  for (const [name, page] of everybody) {
    await until(name + ' has no connection left', () => page.evaluate(() => window.testPeers.filter((peer) => peer.connectionState === 'connected').length), (count) => count === 0);
    await direct(name, page, 0);
  }
  assert.deepEqual(seen.errors, [], 'no page error');
});
