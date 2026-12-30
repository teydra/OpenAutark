// A guest and the host's window in real Chrome, on two networks that let no packet straight through: they meet through the real
// TURN server of a PC that passes on (runtime/calls/relay/turn.ts), once over UDP and once over TCP. Without it the guest page
// says that the network blocks the call. No built application, public relay or microphone needed.
import assert from 'node:assert/strict';
import test from 'node:test';
import { listen } from '../../src/runtime/calls/relay/sockets.ts';
import { Relay } from '../../src/runtime/calls/relay/turn.ts';
import { channel, guestBrowser, openGuest, openHost, until } from './lib/guest-rig.mjs';
import { localRelays } from './lib/local-relays.mjs';

/** The address the logins name; the pages reach it at this PC (`strict`). */
const PLACE = '93.184.216.34';
/** Only for this test: Chrome lets no website send UDP to a loopback address unasked. A guest's login names outside addresses. */
const LOCAL = 'local-network-access';

/** Nothing but a relay is let through, and that only over `way`. */
function strict(way) {
  const Peer = window.RTCPeerConnection;
  window.testPeers = [];
  window.RTCPeerConnection = class extends Peer {
    constructor(config) {
      const iceServers = config.iceServers.map((one) => ({ ...one, urls: [one.urls].flat().filter((url) => url.startsWith('turn:') && url.endsWith('transport=' + way)).map((url) => url.replace('93.184.216.34', '127.0.0.1')) })).filter((one) => one.urls.length);
      super({ iceServers, iceTransportPolicy: 'relay' });
      window.testPeers.push(this);
    }
  };
}
/** The open connections: this side's kind of address and its way to the relay, then the other side's kind. */
const ways = (page) => page.evaluate(async () => Promise.all(window.testPeers.filter((peer) => peer.connectionState === 'connected').map(async (peer) => {
  const stats = await peer.getStats();
  const pair = stats.get([...stats.values()].find((one) => one.type === 'transport')?.selectedCandidatePairId);
  const mine = stats.get(pair?.localCandidateId);
  return [mine?.candidateType, mine?.relayProtocol, stats.get(pair?.remoteCandidateId)?.candidateType].join(' ');
})));

async function meeting(t, way, passes) {
  const relay = new Relay();
  const door = await listen(relay, { addresses: ['127.0.0.1'], port: 47924 });
  const relays = await localRelays();
  const browser = await guestBrowser();
  t.after(async () => { await browser.close(); await relays.close(); door.stop(); });
  const rooms = { open: 0, ended: 0 };
  const through = async () => {
    if (!passes) return undefined;
    const room = `room-${++rooms.open}`;
    const words = ['host', 'guest'].map((name) => ({ name: name + rooms.open, word: `word-of-${name}` }));
    relay.hold(room, words);
    const logins = words.map(({ name, word }) => ({ urls: ['udp', 'tcp'].map((one) => `turn:${PLACE}:${door.port}?transport=${one}`), user: name, word, until: Math.floor(Date.now() / 1000) + 600 }));
    return { logins, end: () => { rooms.ended++; } };
  };
  const seen = { asked: [], errors: [] };
  const host = await openHost(browser, relays, seen, [strict, way], through);
  await host.context().grantPermissions([LOCAL]);
  const url = await host.evaluate(async () => {
    const { hostGuests } = await import('/meet/3/ui/meeting/guest-link.js');
    const link = Promise.withResolvers();
    window.host = await hostGuests({ ready: link.resolve, guests(list) { window.guests = list; }, line() {}, relay() {}, ended: link.reject, signal() {} }, window.guestRpc, { door: 'meeting', make: true });
    return link.promise;
  });
  const guest = await openGuest(browser, relays.side(), url, { permissions: [LOCAL] }, seen, [strict, way]);
  await guest.getByLabel('Your name', { exact: true }).fill('Jo');
  await guest.getByRole('button', { name: 'Join', exact: true }).click();
  return { relay, rooms, host, guest };
}

for (const way of ['udp', 'tcp']) {
  test(`a guest behind a strict network comes in through a PC over ${way}, which is let go when they leave`, { skip: !channel, timeout: 90_000 }, async (t) => {
    const { relay, rooms, host, guest } = await meeting(t, way, true);
    await guest.getByText('Waiting to be let in', { exact: true }).waitFor({ timeout: 40_000 });
    for (const page of [host, guest]) assert.deepEqual(await ways(page), [`relay ${way} relay`]);
    assert.ok(relay.use().packets > 0);
    await host.evaluate(() => window.host.direct(true));
    await until('admitted', () => host.evaluate(() => window.guests?.find((one) => one.state === 'in')?.name), (name) => name === 'Jo');
    assert.deepEqual(rooms, { open: 1, ended: 0 });
    await guest.context().close();
    await until('the room ends', () => rooms.ended, (ended) => ended === 1);
  });
}

test('without such a PC the guest reads that the network blocks the call', { skip: !channel, timeout: 90_000 }, async (t) => {
  const { host, guest } = await meeting(t, 'udp', false);
  const started = Date.now();
  await guest.getByText('This Wi-Fi blocks the call.').waitFor({ timeout: 40_000 });
  t.diagnostic(`said after ${Date.now() - started} ms`);
  assert.deepEqual(await ways(host), []);
});
