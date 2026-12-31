// Two guests on the website's real page, Chromium's fake microphones and relays on this PC. No app build or real devices.
// The guest's players are not in the DOM. Keep their native elements and read them without changing playback.
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { channel, guestBrowser, openGuest, openHost, received, until, waitingForAdmission } from './lib/guest-rig.mjs';
import { localRelays } from './lib/local-relays.mjs';

function watch() {
  window.testPlayers = [];
  window.Audio = new Proxy(window.Audio, {
    construct(Audio, args) {
      const player = new Audio(...args);
      window.testPlayers.push(player);
      return player;
    },
  });
  window.testPeers = [];
  window.RTCPeerConnection = class extends window.RTCPeerConnection {
    constructor(config) {
      super({ ...config, iceServers: [] }); // these two guests are on one machine; no public STUN
      window.testPeers.push(this);
    }
  };
}

const shots = process.env.SCREENSHOTS || process.env.WORKFORCE_SHOTS;
const button = (page, name) => page.getByRole('button', { name, exact: true });
const slider = (page) => page.getByRole('slider', { name: 'Speaker volume', exact: true });

async function sound(page) {
  await page.locator('.meeting-grid').waitFor();
  if (!await slider(page).isVisible()) await button(page, 'More').click();
}

async function layout(page, stage) {
  if (stage !== 'join') await sound(page);
  await slider(page).waitFor();
  const width = page.viewportSize().width;
  const boxes = await page.locator('.meeting-controls button, input[type=range]').evaluateAll((controls) =>
    controls.map(el => ({ name: el.getAttribute('aria-label'), pair: el.closest('.meeting-mute')?.querySelector('button')?.getAttribute('aria-label'), ...el.getBoundingClientRect().toJSON() })));
  for (const [i, a] of boxes.entries()) {
    assert.ok(a.width && a.height && a.left >= 0 && a.right <= width && a.top >= 0 && a.bottom <= page.viewportSize().height, stage + ' ' + width + ': ' + JSON.stringify(a));
    for (const b of boxes.slice(i + 1)) {
      if (a.pair && a.pair === b.pair) continue; // device carets sit on their own mic or camera button
      assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, width + ': ' + a.name + ' overlaps ' + b.name);
    }
  }
  if (shots) await page.screenshot({ path: path.join(shots, 'guest-speaker-' + stage + '-' + width + '.png') });
}

async function playback(page, level) {
  await sound(page);
  await button(page, level ? 'Turn speaker off' : 'Turn speaker on').waitFor();
  assert.equal(await slider(page).inputValue(), String(level));
  await until('live player at ' + level, () => page.evaluate(() => window.testPlayers.filter(p => p.srcObject).map(p => ({
    live: p.srcObject.active && p.srcObject.getAudioTracks().length > 0 && !p.paused && p.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA,
    muted: p.muted, volume: p.volume,
  }))), players => players.length > 0 && players.every(p => p.live && (level ? !p.muted && Math.abs(p.volume - level / 100) < 0.0001 : p.muted)));
  assert.ok(await button(page, 'Mute').isVisible(), 'microphone stays on');
}

test('a guest can turn off incoming sound before admission and adjust it during the meeting without muting their mic', { skip: !channel && !process.env.SCREENSHOTS, timeout: 120_000 }, async (t) => {
  const relays = await localRelays();
  const browser = await guestBrowser();
  t.after(async () => { await browser.close(); await relays.close(); });
  const seen = { asked: [], errors: [] };
  // The host needs a real WebRTC stack too. Run the same guest-link module in a third context.
  const host = await openHost(browser, relays, seen, [watch]);
  const url = await host.evaluate(async () => {
    const { hostGuests } = await import('./ui/meeting/guest-link.js');
    const link = Promise.withResolvers();
    window.host = await hostGuests({ ready: link.resolve, guests() {}, line() {}, signal() {}, relay() {}, ended: link.reject }, window.guestRpc, { door: 'meeting', make: true });
    return link.promise;
  });
  const guest = (options) => openGuest(browser, relays.side(), url, options, seen, [watch]);
  const phone = await guest({ viewport: { width: 320, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Android 15) Chrome/143.0.0.0 Mobile Safari/537.36' });
  const desk = await guest({ viewport: { width: 1280, height: 800 } });
  await layout(desk, 'join');
  await layout(phone, 'join');
  await phone.setViewportSize({ width: 390, height: 844 });
  await layout(phone, 'join');
  assert.deepEqual(await slider(phone).evaluate(el => [el.min, el.max, el.value]), ['0', '100', '100']);
  await button(phone, 'Turn speaker off').click();
  for (const [page, name] of [[phone, 'Mia'], [desk, 'Jo']]) {
    await page.getByLabel('Your name', { exact: true }).fill(name);
    await button(page, 'Join').click();
    await page.getByText('Waiting to be let in', { exact: true }).waitFor();
    await waitingForAdmission(page);
  }
  await host.evaluate(() => window.host.direct(true));
  await phone.locator('.meeting-grid').waitFor();
  await playback(phone, 0);
  await playback(desk, 100);
  // Chromium can receive packets without decoding for a muted player. Check energy when it plays aloud.
  const [quiet] = await until('Jo sends packets', () => received(phone), peers => peers.length === 1 && peers[0].audio > 20);
  await button(phone, 'Turn speaker on').click();
  await playback(phone, 100);
  await until('Mia hears Jo after unmuting', () => received(phone), peers => peers.some(p => p.energy > quiet.energy && p.audio > quiet.audio + 20));
  await slider(phone).fill('35');
  await playback(phone, 35);
  await layout(phone, 'call');
  await layout(desk, 'call');
  await desk.setViewportSize({ width: 650, height: 800 });
  await button(desk, 'Chat').click();
  await button(desk, 'Close chat').waitFor();
  await layout(desk, 'chat');
  await button(phone, 'Turn speaker off').click();
  await playback(phone, 0);
  await layout(phone, 'muted');
  const [before] = await until('Mia sends sound', () => received(desk), peers => peers.length === 1 && peers[0].energy > 0);
  await until('Jo still hears Mia with her speaker off', () => received(desk), peers => peers.some(p => p.energy > before.energy && p.audio > before.audio + 20));
  await button(phone, 'Turn speaker on').click();
  await playback(phone, 35);
  await phone.setViewportSize({ width: 320, height: 844 });
  await layout(phone, 'call');
  assert.deepEqual(seen.errors, []);
});
