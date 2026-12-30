// The guest page in every kind of browser a mailed link may open in: two guests of one link at the same moment, our own server out of
// reach, relays on this PC. The host's window is the same code in a Chrome page, so no built app is needed. A person who finds no host,
// or whose network lets nothing through, reads what is the matter. Firefox and WebKit are Playwright's own builds
// (npx playwright-core install firefox webkit); one that is not installed is skipped, Playwright's WebKit is not Safari.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { firefox, webkit } from 'playwright-core';
import { random } from '../../src/shared/bytes.ts';
import { linkText } from '../../src/shared/link/find/links.ts';
import { channel, guestBrowser, openGuest, openHost, until } from './lib/guest-rig.mjs';
import { localRelays } from './lib/local-relays.mjs';
import { localStun } from './lib/local-stun.mjs';

const MISSING = ['Nobody is reachable right now.', 'Leave this page open: it connects by itself as soon as someone is there.'];
const BLOCKED = ['This Wi-Fi blocks the call.', 'Switch to mobile data or another Wi-Fi.'];
const FAKE_MEDIA = { firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true, 'media.peerconnection.ice.loopback': true, 'media.peerconnection.ice.obfuscate_host_addresses': false } };
const BROWSERS = {
  chrome: { there: !!channel, open: guestBrowser },
  firefox: { there: existsSync(firefox.executablePath()), open: () => firefox.launch(FAKE_MEDIA) },
  webkit: { there: existsSync(webkit.executablePath()), open: () => webkit.launch() },
};

/** No STUN server of the internet is asked, only this PC's. */
function local(stun) {
  const Peer = window.RTCPeerConnection;
  window.RTCPeerConnection = class extends Peer { constructor(config) { super({ ...config, iceServers: [{ urls: stun }] }); } };
}

async function reads(page, [title, text]) {
  await page.getByRole('heading', { name: title, exact: true }).waitFor({ timeout: 25_000 });
  await page.getByText(text, { exact: true }).waitFor();
}

async function ask(page, name) {
  await page.getByLabel('Your name', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Join', exact: true }).click();
}

for (const [name, { there, open }] of Object.entries(BROWSERS)) {
  test(name + ': two guests at once join without our server; a missing host and a closed network are said in words', { skip: (!channel || !there) && 'not installed', timeout: 150_000 }, async (t) => {
    const [relays, stun] = [await localRelays(), await localStun()];
    const watch = [local, stun.url];
    const [home, away] = [await guestBrowser(), await open()];
    t.after(async () => { await home.close(); await away.close(); await relays.close(); stun.close(); });
    const seen = { asked: [], errors: [] };
    const host = await openHost(home, relays, seen, watch);
    const link = await host.evaluate(async () => {
      const { hostGuests } = await import('./ui/meeting/guest-link.js');
      const link = Promise.withResolvers();
      window.lines = [];
      window.host = await hostGuests({ ready: link.resolve, guests(list) { window.guests = list; }, line(...said) { window.lines.push(JSON.stringify(said)); }, signal() {}, relay() {}, ended: link.reject }, window.guestRpc, { door: 'meeting', make: true });
      return link.promise;
    });
    const sides = [relays.side(), relays.side(), relays.side()];
    const [jo, mia, max] = await Promise.all(sides.map((side) => openGuest(away, side, link, {}, seen, watch)));

    // no way out at first: said in words, and Max is in as soon as he changes his network
    sides[2].cut();
    await Promise.all([ask(jo, 'Jo'), ask(mia, 'Mia'), ask(max, 'Max')]);
    for (const page of [jo, mia]) await page.getByText('Waiting to be let in').waitFor();
    await reads(max, BLOCKED);
    sides[2].restore();
    await max.getByText('Waiting to be let in').waitFor({ timeout: 60_000 });

    await until('all three ask', () => host.evaluate(() => window.guests.map((one) => one.name).sort().join()), (names) => names === 'Jo,Max,Mia');
    await host.evaluate(() => window.host.direct(true));
    for (const page of [jo, mia, max]) await page.locator('.meeting-grid').waitFor();
    await jo.getByRole('button', { name: 'Chat', exact: true }).click();
    await jo.getByLabel('Message', { exact: true }).fill('Hello from ' + name);
    await jo.getByRole('button', { name: 'Send' }).click();
    await until('the host reads it', () => host.evaluate(() => window.lines.join()), (lines) => lines.includes('Hello from ' + name));
    await mia.getByRole('button', { name: 'Chat', exact: true }).click();
    await mia.getByText('Hello from ' + name).waitFor();

    // the host is not there: a link nobody listens for
    const late = await openGuest(away, relays.side(), 'https://openautark.com/meet/#3-' + linkText(random(8), random(16)), {}, seen, watch);
    await ask(late, 'Lea');
    await reads(late, MISSING);

    assert.ok(seen.asked.every((url) => url.startsWith('https://openautark.com/meet/') || url.endsWith('/favicon.ico')), seen.asked.join('\n'));
    assert.ok(seen.asked.every((url) => !url.includes(link.split('#')[1])), 'the link goes to no server');
    // WebKit calls a key of the viewport it does not know an error
    assert.deepEqual(seen.errors.filter((line) => !/WebSocket|NS_ERROR|^Viewport argument key/i.test(line)), []);
  });
}
