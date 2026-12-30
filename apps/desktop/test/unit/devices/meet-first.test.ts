// A new employee's PC and one that never heard of it meet over the public relays (rendezvous/first-meeting.ts): the row one PC of
// the company signed lets it in, and nothing else does; a removed device stays out; a crowd at the door keeps nobody out for long.

import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { MINUTE, Net, SECOND } from '../link/find-net.ts';
import { World, acceptOn, settle, stopAll, type Dev } from '../company/rig.ts';
import { Fresh, hears, keyOf, live, saysOut } from '../company/outsiders.ts';
import { doorRoot } from '../../../src/shared/link/find/roots.ts';
import { fromB64url } from '../../../src/runtime/devices/keys.ts';
import { removalsOf } from '../../../src/runtime/company/heard.ts';
import { admitRows } from '../../../src/runtime/company/trust.ts';
import { silentLog } from './fakes.ts';
import { Air, onRelays, type Found } from './ways-rig.ts';

afterEach(stopAll);

/** Alpha let in Beta and, while Beta was away, Gamma. Gamma has Beta from Alpha's list; Beta never heard of Gamma. */
async function threePcs(): Promise<{ alpha: Dev; beta: Dev; gamma: Dev }> {
  const world = new World({ realNumbers: true });
  const alpha = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const joins = async (name: string, address: string): Promise<Dev> => {
    const dev = await world.add(name, address, { setUp: false });
    await settle();
    await world.ask(dev, alpha.company.ids().myId!);
    await acceptOn(alpha, (alpha.remote.state().incoming.find((entry) => !entry.via) ?? alpha.remote.state().incoming[0]!).id);
    for (let n = 0; n < 100 && dev.remote.state().outgoing?.status !== 'accepted'; n++) await settle(20);
    await settle(20);
    return dev;
  };
  const beta = await joins('Beta', 'http://10.0.0.2:47812');
  beta.off = true;
  const gamma = await joins('Gamma', 'http://10.0.0.3:47812');
  for (const dev of [alpha, beta, gamma]) { dev.off = true; dev.company.linkUp = async () => undefined; }
  assert.ok(live(gamma, keyOf(beta)));
  assert.equal(live(beta, keyOf(gamma)), false);
  return { alpha, beta, gamma };
}
const lets = (on: Dev, rows: readonly unknown[], key: string): Promise<boolean> => admitRows({ db: on.db, numbers: on.numbers, log: silentLog, clock: on.clock }, rows, key);
/** As devices/connect.ts wires it. */
const relays = (net: Net, air: Air, dev: Dev, rows = (): readonly unknown[] => dev.company.state.rows()): Found => onRelays(net, air, dev, {
  rows, admit: (shown, key) => lets(dev, shown, key),
  knows: (key) => key === keyOf(dev) || Boolean(dev.numbers.deviceByKey(key)) || removalsOf(dev.db).some((one) => one.key === key),
});
const linked = (one: Dev, two: Dev): boolean => one.mesh.online(two.identity.deviceId) && two.mesh.online(one.identity.deviceId);

test('the row that let the new PC in opens the door, and both are linked', async () => {
  const { beta, gamma } = await threePcs(), net = new Net(), air = new Air();
  relays(net, air, beta);
  await net.time.advance(MINUTE);
  relays(net, air, gamma);
  await net.time.advance(MINUTE);
  assert.ok(live(beta, keyOf(gamma)));
  assert.ok(linked(beta, gamma));
  net.stop();
});

test('without a row that counts it stays outside: no list entry, no link', async () => {
  const { beta, gamma } = await threePcs(), net = new Net(), air = new Air();
  const stranger = new Fresh('dev_stranger');
  relays(net, air, beta);
  relays(net, air, gamma, () => [stranger.row(stranger, gamma), { ...gamma.company.state.rows()[0] as object, by: stranger.key }]);
  await net.time.advance(5 * MINUTE);
  assert.equal(live(beta, keyOf(gamma)), false);
  assert.equal(linked(beta, gamma), false);
  assert.equal(air.opened.length, 0);
  net.stop();
});

test('a PC that was removed gets no answer at the door, with whatever row', async () => {
  const { alpha, beta, gamma } = await threePcs(), net = new Net(), air = new Air();
  await hears(beta, saysOut(alpha, keyOf(gamma)));
  relays(net, air, beta);
  await net.time.advance(SECOND);
  const from = net.time.at;
  relays(net, air, gamma);
  await net.time.advance(5 * MINUTE);
  assert.equal(live(beta, keyOf(gamma)), false);
  assert.equal(air.opened.length, 0);
  assert.ok(net.relays.every((relay) => relay.sent.every((one) => one.device !== 'Beta' || one.at < from)));
  net.stop();
});

test('a crowd at the door: at most 8 are listened to, and the new PC still gets in', async () => {
  const { beta, gamma } = await threePcs(), net = new Net(), air = new Air();
  const found = relays(net, air, beta);
  await net.time.advance(SECOND);
  const { root, place } = await doorRoot(fromB64url(keyOf(beta)));
  const crowd = net.finder('crowd').way({ root, theirs: place, takes: [], read: () => undefined })!;
  let most = 0;
  for (let round = 0; round < 20; round++) {
    for (let n = 0; n < 5; n++) void crowd.send({ t: 'meet', key: new Fresh(`dev_${round}_${n}`).key });
    await net.time.advance(SECOND);
    most = Math.max(most, (found.ways as unknown as { door: { guests: Map<string, unknown> } }).door.guests.size);
  }
  assert.equal(most, 8);
  relays(net, air, gamma);
  await net.time.advance(2 * MINUTE);
  assert.ok(linked(beta, gamma));
  net.stop();
});
