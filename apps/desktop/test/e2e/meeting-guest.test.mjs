// Guests without the app: the host's Invite makes the link, two fresh browsers open it, ask to come in, and are in the
// meeting with sound, camera, a shared screen and the chat – counted in what each browser's WebRTC really decoded. The
// website's own guest page is served from this checkout as its build makes it, the public relays are played on this PC
// (lib/local-relays.mjs) and our own server is out of reach; nothing leaves the PC. Microphone, camera and screen are Chromium's fake ones, never a person's.
// Uses an installed Chrome or Edge through playwright-core; skipped without. Needs the built app (npm run build).
// WORKFORCE_SHOTS=<folder> or SCREENSHOTS=<folder> keeps the screenshots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ownPageUrl, startRuntime } from './lib/runtime-client.mjs';
import { asWindow, channel, guestBrowser, hearsAndSees, onlyRelays, openGuest, until, waitingForAdmission, watchPeers } from './lib/guest-rig.mjs';
import { localRelays } from './lib/local-relays.mjs';
import { prepareTabSound, checkTabSound, silentShare, shareToLastListener } from './lib/tab-sound.mjs';

const shots = process.env.WORKFORCE_SHOTS || process.env.SCREENSHOTS;

// Follow the two *displayed* tracks of the same person to one connection. Totals for the meeting
// would still go up with a frozen camera, a duplicated screen or just the other guest talking.
async function moving(page, key, mode, label) {
  const read = () => page.evaluate(async ({ key, mode }) => {
    const person = document.querySelector('.meeting-tile[data-tile="person:' + CSS.escape(key) + '"]');
    const stage = document.querySelector('.meeting-screen');
    const camera = person?.querySelector('video');
    const screen = stage?.querySelector('video');
    if (!person) return { waiting: 'person tile' };
    if (Boolean(camera) !== (mode !== 'screen') || Boolean(stage) !== (mode !== 'camera')) return { camera: !!camera, stage: !!stage };
    if (stage && (!screen || stage.querySelector('[data-tile]')?.dataset.tile !== 'screen:' + key)) return { waiting: 'same person on stage' };
    const videos = [camera, screen].filter(Boolean);
    if (videos.some((v) => !v.checkVisibility() || v.paused || !v.videoWidth || !v.srcObject)) return { waiting: 'video playback' };
    const tracks = videos.map((v) => v.srcObject.getVideoTracks()[0]);
    if (new Set(tracks).size !== videos.length) return { waiting: 'distinct tracks' };
    const peer = window.testPeers.find((p) => p.connectionState === 'connected' && tracks.every((track) => p.getReceivers().some((r) => r.track === track)));
    if (!peer) return { waiting: 'one connection' };
    const incoming = [...(await peer.getStats()).values()].filter((row) => row.type === 'inbound-rtp');
    const energy = incoming.reduce((sum, row) => sum + (row.totalAudioEnergy ?? 0), 0);
    const frames = tracks.map((track) => {
      const mid = peer.getTransceivers().find((t) => t.receiver.track === track).mid;
      return incoming.find((row) => row.mid === mid)?.framesDecoded ?? 0;
    });
    return { energy, frames, times: videos.map((v) => v.currentTime) };
  }, { key, mode });
  const before = await until(label + ' ' + mode + ' visible', read, (now) => now.frames);
  return until(label + ' ' + mode + ' moving with sound', read, (now) => now.frames && now.energy > before.energy
    && now.frames.every((n, i) => n >= before.frames[i] + 4 && now.times[i] > before.times[i]));
}

test('two guests are in a meeting from their browsers: let in, sound, camera and screen together, independent stops, chat, out again', { timeout: 240_000, skip: !channel }, async (t) => {
  const relays = await localRelays();
  const runtime = await startRuntime();
  const browser = await guestBrowser();
  t.after(async () => { await browser.close(); await runtime.stop(); await relays.close(); });
  const shot = async (page, name) => { if (shots) await page.screenshot({ mask: [page.getByLabel('Guest link', { exact: true })], path: path.join(shots, name + '.png') }); };

  await runtime.client.call('chats.create', { title: 'Company room', agentIds: [], room: true }); // the setup, which this runtime skips, would have made it
  const host = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
  host.setDefaultTimeout(20_000);
  await host.addInitScript(watchPeers);
  const pc = relays.side();
  await onlyRelays(host, pc);
  await host.routeWebSocket(`ws://localhost:${runtime.port}/ws`, asWindow(pc));
  await host.goto(ownPageUrl(runtime));
  await host.locator('.app-frame').waitFor();
  await host.waitForFunction(() => !location.hash.includes('token='));
  await host.evaluate(() => { location.hash = '#/calls'; });
  await host.getByRole('button', { name: 'Invite guests to Company room', exact: true }).click();
  const field = host.getByLabel('Guest link', { exact: true });
  await until('the link', () => field.inputValue(), (value) => value.startsWith('https://'));
  const link = await field.inputValue();
  assert.match(link, /^https:\/\/openautark\.com\/meet\/#3-[\w-]{33}$/, 'short enough to read out');
  await shot(host, 'host-invite-1280');
  await host.getByRole('button', { name: 'Close', exact: true }).first().click();

  const asked = [];
  const errors = [];
  const visitor = (options) => openGuest(browser, relays.side(), link, options, { asked, errors });
  const jo = await visitor({ viewport: { width: 1280, height: 800 }, userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36' });
  const mia = await visitor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36' });
  await prepareTabSound(jo, host, mia);
  for (const [page, name, size] of [[jo, 'Jo', '1280'], [mia, 'Mia', '390']]) {
    await page.getByLabel('Your name').fill(name);
    await page.getByRole('button', { name: 'Turn camera on' }).click();
    await page.locator('.guest-preview video').waitFor();
    await page.waitForTimeout(500);
    await shot(page, 'guest-join-' + size);
    if (page === mia) await page.getByRole('button', { name: 'Mute', exact: true }).click();
  }
  await Promise.all([jo, mia].map((page) => page.getByRole('button', { name: 'Join', exact: true }).click()));
  for (const [page, size] of [[jo, '1280'], [mia, '390']]) {
    await page.getByText('Waiting to be let in').waitFor();
    if (page === mia) { // joined muted, on again while waiting: everybody hears her below
      await page.getByRole('button', { name: 'Unmute' }).click();
      await page.getByRole('button', { name: 'Mute', exact: true }).waitFor();
    }
    await shot(page, 'guest-waiting-' + size);
    assert.equal(new URL(page.url()).hash, '', 'the invitation leaves the address bar');
    await waitingForAdmission(page);
    assert.equal(await page.locator('.meeting-grid').count(), 0, 'nobody of the meeting is shown before');
  }

  const ask = host.getByRole('group', { name: 'Jo (guest) wants to join' });
  await ask.waitFor();
  await shot(host, 'host-guest-asking-1280');
  await ask.getByRole('button', { name: 'Let in' }).click();
  await host.getByRole('group', { name: 'Mia (guest) wants to join' }).getByRole('button', { name: 'Let in' }).click();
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

  // Both directions, including the narrow guest. Stop each source from the two-on state.
  const checkStops = async (sender, viewers, name, capture) => {
    const keys = await Promise.all(viewers.map(async (page) => {
      const tile = await page.locator('.meeting-screen .meeting-tile').getAttribute('data-tile');
      assert.match(tile, /^screen:.+/);
      return tile.slice('screen:'.length);
    }));
    stats[name] = [];
    const check = async (mode) => {
      const count = mode === 'both' ? 2 : 1;
      const sending = () => sender.evaluate(() => window.testPeers
        .filter((peer) => peer.connectionState === 'connected' && peer.getTransceivers().length)
        .map((peer) => peer.getSenders().filter((s) => s.track?.kind === 'video' && s.track.readyState === 'live').length));
      await until(name + ' sends ' + mode, sending, (counts) => counts.length === viewers.length && counts.every((n) => n === count));
      const received = await Promise.all(viewers.map((page, i) => moving(page, keys[i], mode, name + ' at ' + page.viewportSize().width)));
      stats[name].push({ mode, received });
    };
    await check('both');
    await sender.locator('.meeting-strip .meeting-tile[aria-label^="You"] video').waitFor();
    await capture();
    await sender.getByRole('button', { name: 'Turn camera off', exact: true }).click();
    await check('screen');
    await sender.getByRole('button', { name: 'Turn camera on', exact: true }).click();
    await check('both');
    await sender.getByRole('button', { name: 'Stop sharing', exact: true }).first().click();
    await check('camera');
  };

  // a shared screen is large for everyone
  assert.equal(await jo.getByRole('checkbox', { name: 'Include tab sound' }).isChecked(), false);
  await jo.getByRole('button', { name: 'Share screen' }).click();
  await jo.getByText('You are showing your screen').waitFor();
  for (const page of [host, mia]) {
    await page.locator('.meeting-screen video').waitFor();
    await until('the screen shows', () => page.locator('.meeting-screen video').evaluate((video) => [video.videoWidth, video.clientWidth, video.currentTime]), ([width, , time]) => width > 640 && time > 0);
    assert.equal(await page.locator('.meeting-screen .meeting-ai').innerText(), 'Guest', 'whose screen it is');
  }
  const large = await host.locator('.meeting-screen').boundingBox();
  const strip = await host.locator('.meeting-strip .meeting-tile').first().boundingBox();
  assert.ok(large.width > 3 * strip.width, 'the screen is large beside the strip');
  await checkStops(jo, [host, mia], 'guestShare', async () => {
    await silentShare(host, mia);
    await shot(host, 'host-shared-screen-1280'); await shot(mia, 'guest-shared-screen-390'); await shot(jo, 'guest-own-screen-1280');
  });

  stats.sound = await checkTabSound(jo, host, mia, shot);

  // the host's screen, as guests see it
  await host.getByRole('button', { name: 'Share screen' }).click();
  await until('the host\'s screen', () => jo.locator('.meeting-screen video').count(), (count) => count === 1);
  await until('it shows', () => jo.locator('.meeting-screen video').evaluate((video) => video.videoWidth), (width) => width > 640);
  await checkStops(host, [jo, mia], 'hostShare', async () => {
    await shot(jo, 'guest-shared-screen-1280'); await shot(mia, 'guest-host-screen-390'); await shot(host, 'host-own-screen-1280');
  });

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
  for (const page of [host, mia]) assert.equal(await page.locator('.live-chat b').first().innerText(), 'Jo · Guest', 'a guest is marked as one');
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
  await shareToLastListener(jo, host);
  await host.getByRole('button', { name: 'Leave', exact: true }).click();
  await jo.getByText('The meeting is over').waitFor();
  assert.deepEqual(await jo.evaluate(() => window.sharedTab.getTracks().map((track) => track.readyState)), ['ended', 'ended'], 'the host ending the meeting stopped capture');
  await shot(jo, 'guest-over-1280');

  t.diagnostic(JSON.stringify(stats));
  assert.deepEqual(errors, [], 'no page error');
  assert.ok(asked.every((url) => url.startsWith('https://openautark.com/meet/') || url.endsWith('/favicon.ico')), asked.join('\n'));
});
