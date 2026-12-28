// The invited PC hears of the start once and silently; its notice leads to the meeting without opening the microphone.
// Removing an invitation while the meeting is live: two real app windows on two linked PCs, both in an invite-only
// meeting with microphone and camera; each shows the other their screen. What arrives and what is captured is read from each window's WebRTC and media.
// The removed person's app ends the call and lets go of both devices, the organizer's meeting goes on, and leaving it
// frees the organizer's devices too. Microphone and camera are Chromium's fake ones; isolated profiles, fake engines.
// Run: npm run build && node --test --import ./test/ui/lib/env.mjs test/ui/meeting-invite-live.test.mjs

import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { acceptOn, connect } from '../e2e/lib/runtime-client.mjs';
import { received, until } from '../e2e/lib/guest-rig.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const executablePath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const minute = 60_000;
const FAKE = ['--mute-audio', '--disable-gpu', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'];

/** Keeps every peer connection and every captured track (clones too), to read what is still open. */
const watch = () => {
  const Peer = window.RTCPeerConnection;
  window.testPeers = [];
  window.RTCPeerConnection = class extends Peer { constructor(...args) { super(...args); window.testPeers.push(this); } };
  window.testTracks = [];
  const clone = MediaStreamTrack.prototype.clone;
  const keep = (...tracks) => { for (const track of tracks) { track.testFrom = new Error().stack; window.testTracks.push(track); } };
  MediaStreamTrack.prototype.clone = function () { const copy = clone.call(this); keep(copy); return copy; };
  const media = navigator.mediaDevices;
  const capture = media.getUserMedia.bind(media);
  media.getUserMedia = async (...args) => {
    const stream = await capture(...args);
    keep(...stream.getTracks());
    return stream;
  };
  const display = media.getDisplayMedia.bind(media);
  media.getDisplayMedia = async (...args) => {
    const stream = await display(...args);
    for (const track of stream.getTracks()) track.testScreen = true;
    keep(...stream.getTracks());
    return stream;
  };
};
/** The kinds of capture still running in a window. */
const capturing = (page) => page.evaluate(() => [...new Set(window.testTracks.filter((track) => track.readyState === 'live').map((track) => track.kind))].sort());
const screens = (page) => page.evaluate(() => window.testTracks.filter((track) => track.testScreen && track.readyState === 'live').length);
/** The other person's screen plays on this window's stage. */
const seesScreen = (name, page) => until(name, () => page.evaluate(() => {
  const video = document.querySelector('.meeting-screen video');
  return video ? { width: video.videoWidth, at: video.currentTime } : { width: 0, at: 0 };
}), (now) => now.width > 0 && now.at > 1, minute);
const open = (page) => page.evaluate(() => window.testPeers.filter((peer) => peer.connectionState !== 'closed').length);
const flow = async (page) => (await received(page)).reduce((sum, one) => ({ audio: sum.audio + one.audio, energy: sum.energy + one.energy, frames: sum.frames + one.frames }), { audio: 0, energy: 0, frames: 0 });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function hearsAndSees(name, page) {
  const before = await until(name + ' receives sound and picture', () => flow(page), (now) => now.audio > 0 && now.frames > 0, 60_000);
  return until(name + ' goes on receiving', () => flow(page), (now) => now.audio > before.audio + 50 && now.energy > 0 && now.frames > before.frames + 30);
}

/** One isolated app with its window and an owner connection to its runtime. */
async function launch(t, discovery) {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-invite-live-'));
  const person = randomBytes(24).toString('hex');
  const app = await electron.launch({
    executablePath, args: [...FAKE, root], cwd: root, timeout: minute,
    env: testNetworkEnv(profile, { WORKFORCE_PERSON_TOKEN: person, WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }, { discovery }),
  });
  let client;
  t.after(async () => {
    client?.close();
    await app.close().catch(() => undefined);
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell', { timeout: minute });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 820));
  client = await connect((await runtimeInfo(profile)).port, person);
  await client.call('settings.update', { onboarding: { completed: true, step: 'done' } });
  return { page, client, errors };
}

for (const order of ['organizer-first', 'together', 'member-first', 'ask']) test(`one meeting, even after removing a linked member: ${order}`, { timeout: 420_000 }, async (t) => {
  const kim = await launch(t, '127.0.0.6,127.0.0.5');
  const lenas = await launch(t, '127.0.0.5,127.0.0.6');
  const host = kim.client;
  const guest = lenas.client;
  const shot = async (page, name) => {
    if (!process.env.SCREENSHOTS) return;
    await mkdir(process.env.SCREENSHOTS, { recursive: true });
    await page.screenshot({ path: path.join(process.env.SCREENSHOTS, `invite-live-${order}-${name}.png`) });
  };
  await host.call('settings.update', { profile: { name: 'Kim', company: 'Studio' } });
  const peer = await until('the peer listener', async () => {
    await host.call('remote.state');
    const listener = (await host.call('system.info')).peer;
    return listener?.status === 'open' ? listener.addresses.length : -1;
  }, (count) => count >= 0, 40_000);
  if (!peer) return t.skip('no LAN or tailnet address for the peer listener');

  const lena = await host.call('people.save', { name: 'Lena' });
  const device = (await guest.call('remote.state')).self.deviceId;
  await guest.call('remote.connect', { code: (await host.call('remote.qr')).companyId.url, name: 'Lena' });
  const request = await until('the link request', async () => (await host.call('remote.state')).incoming[0]?.id ?? null, Boolean, 40_000);
  await acceptOn(host, guest, request);
  await until('the invited PC', async () => (await host.call('devices.list')).find((d) => d.id === device)?.status ?? null, (status) => status === 'online', 40_000);

  for (const { page } of [kim, lenas]) {
    await page.context().addInitScript(watch);
    await page.reload();
    await page.waitForSelector('.shell', { timeout: minute });
  }
  const { id } = await host.call('chats.create', { title: 'Design review', access: 'restricted', people: [lena.id], ...(order === 'ask' ? {} : { roomEntry: 'open' }) });
  await until('the meeting on the invited PC', () => guest.call('chats.get', { id }).then(() => true, () => false), Boolean, 40_000);

  const both = [['Kim', kim.page], ['Lena', lenas.page]];
  const running = (client) => client.call('calls.live').then(({ calls }) => calls.filter((call) => call.conversationId === id && call.state === 'running').map((call) => call.callId));
  await Promise.all(both.map(async ([, page]) => {
    await page.evaluate((chat) => { location.hash = '#/meeting/' + chat; }, id);
    await page.locator('.meeting-view .meeting-join').waitFor();
  }));
  const join = async (page) => {
    await page.locator('.meeting-view .meeting-join').click();
    await page.getByRole('button', { name: 'Leave', exact: true }).waitFor({ timeout: minute });
  };
  // Whoever is not in hears of the start, once and silently; who starts it does not.
  for (const client of [host, guest]) await client.call('events.subscribe', { topics: ['system'] });
  const starts = (client) => client.events.filter((frame) => frame.event === 'notify' && frame.data.title === 'Meeting started · Join').map((frame) => frame.data);
  const memberFirst = order === 'member-first';
  const heard = memberFirst ? host : guest;
  let first;
  if (order === 'together') {
    await Promise.all(both.map(([, page]) => join(page)));
  } else {
    await join(memberFirst ? lenas.page : kim.page);
    [first] = await until('the other PC sees the first call', () => running(memberFirst ? host : guest), (calls) => calls.length === 1, minute);
    if (memberFirst) assert.deepEqual(await capturing(kim.page), [], 'a reservation is not an open microphone');
    const other = memberFirst ? kim.page : lenas.page;
    await until('the start notice on the other PC', () => starts(heard).length, (count) => count > 0, minute);
    const [notice] = starts(heard);
    assert.deepEqual([notice.body, notice.silent, notice.route], ['Design review', true, '#/meeting/' + id]);
    // Where the notice leads: the meeting with its Join, nothing captured yet.
    await other.evaluate((route) => { location.hash = route; }, notice.route);
    await other.locator('.meeting-view .meeting-join').waitFor();
    await pause(2_000);
    assert.deepEqual(await capturing(other), []);
    assert.equal(await other.getByText('Meeting started · Join').count(), 0, 'its toast goes on the meeting screen');
    await shot(other, '00-invited-from-notice');
    if (order === 'ask') {
      const button = (text) => lenas.page.locator('.meeting-view .meeting-join').filter({ hasText: text });
      await button('Request').click({ timeout: minute });
      await button('Pending').waitFor({ timeout: minute });
      const knock = kim.page.locator('.meeting-view .call-knock').filter({ hasText: 'wants to join' });
      await knock.getByRole('button', { name: 'Let in' }).click({ timeout: minute });
      await button('Join').waitFor({ timeout: minute });
      assert.deepEqual(await capturing(lenas.page), [], 'approval alone does not open the microphone');
    }
    await join(other);
  }
  const [callId] = await until('one call on the company PC', () => running(host), (calls) => calls.length === 1, minute);
  if (first) assert.equal(callId, first);
  await until('the same call on the invited PC', () => running(guest), (calls) => calls.length === 1 && calls[0] === callId, minute);
  t.diagnostic('one shared call: ' + callId);
  /** Why nothing connects: what each window shows, and every connection's states and candidate pairs. */
  const why = async () => {
    t.diagnostic('running calls: ' + JSON.stringify({ kim: await running(host), lena: await running(guest) }));
    for (const [who, page] of both) {
      const peers = await page.evaluate(() => Promise.all(window.testPeers.map(async (peer) => {
        const stats = [...(await peer.getStats()).values()];
        const kinds = (type) => stats.filter((one) => one.type === type).map((one) => type === 'candidate-pair' ? one.state : `${one.candidateType} ${one.protocol}`);
        return { connection: peer.connectionState, ice: peer.iceConnectionState, signaling: peer.signalingState, remote: !!peer.remoteDescription,
          local: kinds('local-candidate'), far: kinds('remote-candidate'), pairs: kinds('candidate-pair'), sending: peer.getSenders().map((one) => one.track?.kind ?? null) };
      })));
      t.diagnostic(who + ' connections: ' + JSON.stringify(peers));
      t.diagnostic(who + ' captures: ' + JSON.stringify(await capturing(page)) + ', tiles ' + await page.locator('.meeting-tile').count());
      t.diagnostic(who + ' shows: ' + (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(-600));
      await shot(page, '00-failed-' + who);
    }
  };
  // A member on a linked PC can show a camera only once the call with the others is there.
  for (const [name, page] of both) await until(name + ' hears the other', () => flow(page), (now) => now.audio > 0, minute).catch(async (error) => { await why(); throw error; });
  for (const [name, page] of both) {
    await page.getByRole('button', { name: 'Turn camera on' }).click();
    await page.getByRole('button', { name: 'Turn camera off' }).waitFor({ timeout: 20_000 }).catch(async (error) => { await why(); throw error; });
    t.diagnostic(name + ' turned the camera on');
  }
  for (const [name, page] of both) t.diagnostic(name + ' receives ' + JSON.stringify(await hearsAndSees(name, page)));
  assert.deepEqual(await running(host), [callId]);
  assert.deepEqual(await running(guest), [callId]);
  for (const { page } of [kim, lenas]) assert.deepEqual(await capturing(page), ['audio', 'video']);
  assert.ok(await open(lenas.page) > 0);
  await shot(kim.page, '01-organizer-both');
  await shot(lenas.page, '02-invited-both');

  // Each linked PC shows its screen to the other; the invited person is still sharing when removed.
  await kim.page.getByRole('button', { name: 'Share screen', exact: true }).click();
  await seesScreen('Lena sees the screen of Kim', lenas.page);
  await kim.page.getByRole('button', { name: 'Stop sharing', exact: true }).click();
  await lenas.page.locator('.meeting-screen video').waitFor({ state: 'detached' });
  // One picture at a time: the screen took the camera's place. Kim turns it on again, for the end of this test.
  await kim.page.getByRole('button', { name: 'Turn camera on' }).click();
  await kim.page.getByRole('button', { name: 'Turn camera off' }).waitFor({ timeout: 20_000 });
  await lenas.page.getByRole('button', { name: 'Share screen', exact: true }).click();
  await seesScreen('Kim sees the screen of Lena', kim.page);
  assert.equal(await screens(lenas.page), 1);
  await shot(kim.page, '02b-organizer-sees-screen');

  // Looking elsewhere in the app, the sharer still sees that the screen goes out, and it goes on.
  await lenas.page.evaluate(() => { location.hash = '#/calls'; });
  await lenas.page.getByText('Your screen is shared').waitFor({ timeout: 20_000 });
  await shot(lenas.page, '02c-invited-elsewhere');
  await lenas.page.locator('.status-note', { hasText: 'Your screen is shared' }).getByRole('button', { name: 'Open', exact: true }).click();
  await lenas.page.getByRole('button', { name: 'Stop sharing', exact: true }).waitFor();
  assert.equal(await screens(lenas.page), 1);

  await kim.page.locator('.meeting-tile[aria-label^="Lena"]').waitFor(); // else "detached" below proves nothing

  await host.call('chats.members', { id, remove: [lena.id] });

  await lenas.page.locator('.meeting-view').waitFor({ state: 'detached', timeout: minute });
  await lenas.page.waitForFunction(() => location.hash === '#/calls');
  // At once: well inside the 30 s a call may be missing from a PC's list before a conversation ends by itself.
  await until('the invited app lets go of microphone and camera', () => capturing(lenas.page), (kinds) => kinds.length === 0, 10_000).catch(async (error) => {
    t.diagnostic('still captured from: ' + await lenas.page.evaluate(() => window.testTracks.filter((track) => track.readyState === 'live').map((track) => track.kind + ' ' + track.testFrom).join(' | ')));
    await why();
    throw error;
  });
  await until('the invited app closes its connections', () => open(lenas.page), (count) => count === 0);
  await until('the organizer closes the removed connections', () => open(kim.page), (count) => count === 0);
  await kim.page.locator('.meeting-tile[aria-label^="Lena"]').waitFor({ state: 'detached' });
  assert.equal(await screens(lenas.page), 0);
  await kim.page.locator('.meeting-screen video').waitFor({ state: 'detached' });
  t.diagnostic('removal: no open connection on either PC, no capture on the invited PC');

  // Trying again by address neither opens the meeting nor connects anything.
  await lenas.page.evaluate((chat) => { location.hash = '#/meeting/' + chat; }, id);
  await lenas.page.waitForFunction(() => location.hash === '#/calls');
  await assert.rejects(guest.call('chats.get', { id }), { code: 'not_found' });
  await pause(8_000);
  assert.equal(await open(lenas.page), 0);
  assert.equal(await open(kim.page), 0);
  assert.deepEqual(await capturing(lenas.page), []);
  // Their PC keeps the meeting's rows, but neither lists its running call nor offers to join it.
  assert.deepEqual(await running(guest), []);
  assert.deepEqual(await running(host), [callId]);
  assert.equal(await lenas.page.getByRole('button', { name: 'Join', exact: true }).count(), 0);
  await shot(lenas.page, '03-invited-after');

  // The organizer's meeting goes on, and ending it frees the organizer's devices.
  await kim.page.getByRole('button', { name: 'Leave', exact: true }).waitFor();
  assert.deepEqual(await capturing(kim.page), ['audio', 'video']);
  await shot(kim.page, '04-organizer-after');
  await kim.page.getByRole('button', { name: 'Leave', exact: true }).click();
  await until('the organizer lets go of microphone and camera', () => capturing(kim.page), (kinds) => kinds.length === 0);
  await until('the last person ends the meeting on the company PC', () => running(host), (calls) => calls.length === 0);
  t.diagnostic('start notices: ' + JSON.stringify({ kim: starts(host).length, lena: starts(guest).length }));
  if (order === 'together') {
    // Who is still on the way in when the other's Join lands may hear of it once; its toast goes on the meeting screen.
    for (const client of [host, guest]) assert.ok(starts(client).length <= 1, 'never a second notice');
  } else {
    assert.equal(starts(heard).length, 1, 'no second notice on a join or a removal');
    assert.deepEqual(starts(memberFirst ? guest : host), [], 'who started it hears nothing');
  }
  assert.deepEqual([...kim.errors, ...lenas.errors], []);
});
