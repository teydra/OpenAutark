// An agent looks at what a member of a meeting shows from another linked PC (call.look): with the organizer's window in
// the call, after the organizer left, and (member-first) before the organizer joined at all. Two real app windows
// on two linked PCs; Chromium's fake camera and microphone, the screen of the virtual display, the fake engine.
// Run: npm run build && node --test --import ./test/ui/lib/env.mjs test/ui/meeting-agent-look.test.mjs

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
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-agent-look-'));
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


for (const order of ['organizer-first', 'member-first']) test(`an agent sees the screen and camera of a member on a linked PC: ${order}`, { timeout: 420_000 }, async (t) => {
  const kim = await launch(t, '127.0.0.8,127.0.0.7');
  const lenas = await launch(t, '127.0.0.7,127.0.0.8');
  const host = kim.client;
  const guest = lenas.client;
  const shot = async (page, name) => {
    if (!process.env.SCREENSHOTS) return;
    await mkdir(process.env.SCREENSHOTS, { recursive: true });
    await page.screenshot({ path: path.join(process.env.SCREENSHOTS, `agent-look-${order}-${name}.png`) });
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
  const manager = (await host.call('agents.list')).find((agent) => agent.template === 'manager');
  const { id } = await host.call('chats.create', { title: 'Design review', access: 'restricted', roomEntry: 'open', people: [lena.id], agentIds: [manager.id] });
  await until('the meeting on the invited PC', () => guest.call('chats.get', { id }).then(() => true, () => false), Boolean, 40_000);

  const running = (client) => client.call('calls.live').then(({ calls }) => calls.filter((call) => call.conversationId === id && call.state === 'running').map((call) => call.callId));
  const join = async (page) => {
    await page.evaluate((chat) => { location.hash = '#/meeting/' + chat; }, id);
    await page.locator('.meeting-view .meeting-join').click();
    await page.getByRole('button', { name: 'Leave', exact: true }).waitFor({ timeout: minute });
  };

  /** A meeting starts with no agent in it: the organizer brings the manager in, also while not in it. */
  const bringIn = async () => {
    const [callId] = await until('the company PC knows the running meeting', () => running(host), (calls) => calls.length === 1, minute);
    // A member's meeting is only reserved on the company PC until the member's join has reached it: no agent can come in before.
    await until('somebody is in the meeting', () => host.call('calls.state', { callId }).catch(() => null), (state) => state?.people.some((person) => person.state === 'in'), minute);
    assert.deepEqual((await host.call('calls.invite', { callId, agents: [manager.id] })).added, [manager.name]);
  };

  /** The agent's own answer to one call.look. */
  const look = async (who) => {
    const since = Date.now() - 50;
    await host.call('messages.send', { conversationId: id, body: '[[tool:call.look ' + JSON.stringify(who ? { who } : {}) + ']]' });
    return until('the agent answers', async () => (await host.call('messages.list', { conversationId: id }))
      .filter((message) => message.createdAt >= since && /call\.look →/.test(message.body ?? '')).at(-1)?.body ?? '', Boolean, minute);
  };
  const problems = [];
  const expect = async (step, pattern, who) => {
    const said = await look(who);
    t.diagnostic(step + ': ' + said.replace(/\s+/g, ' ').slice(0, 300));
    if (!pattern.test(said)) problems.push(step);
    const told = await lenas.page.getByText(/sees your (screen|camera)|looked|Your video is visible to/).first().textContent({ timeout: 10_000 }).catch(() => '');
    t.diagnostic(step + ', Lena reads: ' + told);
    if (!told.includes(manager.name)) problems.push(step + ': the member does not read who watches');
    await shot(lenas.page, step.replace(/\W+/g, '-') + '-member');
  };
  // Wait only for the button to be usable. The first tap must start sharing even before the organizer joins.
  const show = async (kind) => {
    const start = lenas.page.getByRole('button', { name: kind === 'screen' ? 'Share screen' : 'Turn camera on', exact: true });
    const stop = lenas.page.getByRole('button', { name: kind === 'screen' ? 'Stop sharing' : 'Turn camera off', exact: true });
    await start.click({ timeout: 20_000 });
    await stop.waitFor({ timeout: 10_000 });
    t.diagnostic(kind + ' shown after one tap');
  };

  if (order === 'member-first') {
    // The organizer has not joined yet: the member starts the meeting and is alone in it with the agent.
    await join(lenas.page);
    await bringIn();
    await show('screen');
    await expect('organizer not in yet, screen', /Screen of Lena/);
    await show('camera');
    await expect('organizer not in yet, still screen', /Screen of Lena/);
    await expect('organizer not in yet, camera', /Camera of Lena/, 'Lena · camera');
    await lenas.page.getByRole('button', { name: 'Stop sharing', exact: true }).click();
    await lenas.page.getByRole('button', { name: 'Turn camera off', exact: true }).click();
    await lenas.page.getByRole('button', { name: 'Turn camera on', exact: true }).waitFor({ timeout: 20_000 });
    assert.deepEqual(await capturing(kim.page), [], 'looking opens nothing on the organizer PC');
    await join(kim.page);
  } else {
    await join(kim.page);
    await bringIn();
    await until('the invited PC knows the running meeting', () => running(guest), (calls) => calls.length === 1, minute);
    await join(lenas.page);
  }
  for (const [name, page] of [['Kim', kim.page], ['Lena', lenas.page]]) await until(name + ' hears the other', () => flow(page), (now) => now.audio > 0, minute);
  await show('screen');
  await seesScreen('Kim sees the screen of Lena', kim.page);
  await expect('organizer in, screen', /Screen of Lena/, 'Lena · screen');
  await shot(kim.page, 'organizer-in');
  await show('camera');
  await kim.page.waitForFunction(() => {
    const video = document.querySelector('.meeting-strip .meeting-tile.person[aria-label^="Lena"] video');
    return video && video.videoWidth > 0 && video.currentTime > 0;
  });
  await expect('organizer in, camera', /Camera of Lena/, 'Lena · camera');
  const banner = lenas.page.locator('.meeting-stage > .meeting-notice.watching');
  await banner.waitFor({ timeout: 10_000 });
  assert.ok(await banner.evaluate((p) => p.clientHeight <= 4 * parseFloat(getComputedStyle(p).fontSize) + 1),
    'a line naming the watcher must not take half the stage away from the screen');
  await lenas.page.getByRole('button', { name: 'Stop sharing', exact: true }).click();
  await kim.page.locator('.meeting-screen video').waitFor({ state: 'detached' });

  await kim.page.getByRole('button', { name: 'Leave', exact: true }).click();
  await until('the organizer lets go of microphone and camera', () => capturing(kim.page), (kinds) => kinds.length === 0);
  await pause(5_000);
  assert.equal((await running(host)).length, 1, 'the meeting goes on without the organizer');
  t.diagnostic('organizer left: Lena still captures ' + JSON.stringify(await capturing(lenas.page)));
  await expect('organizer out, camera', /Camera of Lena/, 'Lena · camera');
  await show('screen');
  await expect('organizer out, screen', /Screen of Lena/, 'Lena · screen');
  assert.deepEqual(problems, []);
  assert.deepEqual([...kim.errors, ...lenas.errors], []);
});
