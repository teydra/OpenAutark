// A host with an existing long invitation, upgraded to direct transport. An unmodified
// tunnel-only host cannot accept this introduction. No public site, STUN, media or real devices.
import assert from 'node:assert/strict';
import test from 'node:test';
import { startRelay } from '../unit/rendezvous/rig.ts';
import { channel, guestBrowser, openGuest, waitingForAdmission } from './lib/guest-rig.mjs';

function localPeers() {
  window.testPeers = [];
  window.RTCPeerConnection = class extends window.RTCPeerConnection {
    constructor(config) {
      if (JSON.stringify(config).includes('turn:')) throw new Error('Unexpected TURN');
      super({ ...config, iceServers: [] });
      window.testPeers.push(this);
    }
  };
}

test('the browser finds the pinned long-link host, proves the original token and chats directly', { skip: !channel, timeout: 60_000 }, async (t) => {
  const relay = await startRelay();
  const browser = await guestBrowser();
  t.after(async () => { await browser.close(); await relay.close(); });
  const seen = { asked: [], errors: [] };
  const page = (link) => openGuest(browser, relay, link, {}, seen, [localPeers]);
  const host = await page('https://openautark.com/meet/2/');
  const fragment = await host.evaluate(async () => {
    const { endpoint, identity } = await import('./ui/meeting/guest-endpoint.js');
    const { DEFAULT_RELAY } = await import('./shared/model/relay.js');
    const { fromSender, openJson } = await import('./shared/link/seal.js');
    const { b64url, random } = await import('./shared/bytes.js');
    const self = await identity();
    const token = b64url(random(32));
    const ready = Promise.withResolvers();
    const net = endpoint(DEFAULT_RELAY, self, {
      ready() { net.live(); ready.resolve(); }, down: ready.reject, allow: () => true,
      offer(from, wire) {
        wire.listen(async ({ e, c }) => {
          const cipher = await fromSender(self.box, e, wire.context());
          const proof = await openJson(cipher, c);
          if (proof?.token !== token || proof.fp !== from || proof.name !== 'Jo') return wire.close();
          wire.onMessage(cipher, (frame) => { window.received = frame.text; });
          wire.send(JSON.stringify({ wait: true, v: 2 }));
          window.admit = () => wire.send(JSON.stringify({ welcome: true, v: 2, you: 'guest-jo' }));
        });
      },
    });
    await ready.promise;
    return [self.me, self.box.pub, token].join('.');
  });
  const guest = await page('https://openautark.com/meet/2/#' + fragment);
  assert.equal(new URL(guest.url()).hash, '');
  await guest.getByLabel('Your name').fill('Jo');
  await guest.getByRole('button', { name: 'Join', exact: true }).click();
  await guest.getByText('Waiting to be let in').waitFor();
  await waitingForAdmission(guest);
  await host.evaluate(() => window.admit());
  await guest.getByRole('button', { name: 'Chat', exact: true }).click();
  await guest.getByLabel('Message', { exact: true }).fill('Only the host hears me');
  await guest.getByRole('button', { name: 'Send' }).click();
  await host.waitForFunction(() => window.received === 'Only the host hears me');
  assert.ok(seen.asked.every(url => !url.includes(fragment)));
  assert.deepEqual(seen.errors, []);
});

test('a link from an older host opens the older page, a marked one the page that connects directly', { skip: !channel, timeout: 60_000 }, async (t) => {
  const relay = await startRelay();
  const browser = await guestBrowser();
  t.after(async () => { await browser.close(); await relay.close(); });
  const code = 'RgjWGAYHFjRYzpeeTPMCnTN';
  for (const [link, at] of [[code, '/meet/'], [['a'.repeat(64), 'A'.repeat(43), 'A'.repeat(43)].join('.'), '/meet/'], ['2-' + code, '/meet/2/']]) {
    const seen = { asked: [], errors: [] };
    const page = await openGuest(browser, relay, 'https://openautark.com/meet/#' + link, {}, seen, [localPeers]);
    await page.getByLabel('Your name').waitFor();
    assert.equal(page.url(), 'https://openautark.com' + at, 'the code leaves the address bar');
    await page.reload();
    await page.getByLabel('Your name').waitFor();
    assert.equal(page.url(), 'https://openautark.com' + at, 'and a reload stays on its page');
    const scripts = seen.asked.filter((url) => url.endsWith('/guest-page.js'));
    assert.deepEqual([...new Set(scripts)], ['https://openautark.com' + at + 'ui/meeting/guest-page.js']);
    assert.deepEqual(seen.errors, []);
  }
});
