// A device joins a company in the home network alone (29.12.2026): every relay is down, no server, no older pairing POST; the
// two find each other there and speak over real /pair sockets. And a company whose lists are longer than the last word takes.

import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, test } from 'node:test';
import { PAIR_PATH } from '../../../src/runtime/devices/typed.ts';
import { fitGrant, TYPED_ROOM } from '../../../src/runtime/remote/typed-grant.ts';
import { sealedLength } from '../../../src/shared/company/index.ts';
import { qrText, readQr } from '../../../src/shared/link/find/links.ts';
import { settle, stopAll, World, type Dev } from '../company/rig.ts';
import { Net, SECOND } from '../link/find-net.ts';

let net: Net;
const devs: Dev[] = [];
const servers: Server[] = [];
afterEach(() => {
  for (const dev of devs.splice(0)) { dev.remote.stop(); dev.pairing?.stop(); }
  for (const server of servers.splice(0)) { server.close(); server.closeAllConnections(); }
  net.stop();
  stopAll();
});

/** A device that listens on a port of its own, as the company listener does. */
async function add(at: World, name: string, setUp: boolean): Promise<Dev> {
  const server = createServer();
  servers.push(server);
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const dev = await at.add(name, `http://127.0.0.1:${(server.address() as AddressInfo).port}`, { setUp });
  server.on('upgrade', (request, socket, head) => { if (request.url !== PAIR_PATH || !dev.pairing!.upgrade(request, socket, head)) socket.destroy(); });
  devs.push(dev);
  return dev;
}
/** The relays' time and the sockets' own both go on until `what` holds. */
async function until(what: () => unknown, says: string): Promise<void> {
  for (let i = 0; i < 200; i++) { if (what()) return; await net.time.advance(SECOND / 4); await settle(4); }
  assert.fail(says);
}
async function done<T>(what: T | Promise<T>, says: string): Promise<T> {
  let over = false;
  void Promise.resolve(what).then(() => { over = true; }, () => { over = true; });
  await until(() => over, says);
  return await what;
}
async function two(): Promise<{ home: Dev; eva: Dev }> {
  net = new Net();
  for (const relay of net.relays) relay.fall();
  const at = new World({ net, postless: true });
  const home = await add(at, 'Home', true);
  return { home, eva: await add(at, 'Laptop', false) };
}
const rows = (dev: Dev) => dev.remote.state().incoming;
const out = (dev: Dev) => dev.remote.state().outgoing;
const pcs = (dev: Dev) => dev.repo.list().filter((one) => !one.self && one.status !== 'revoked').map(({ name }) => name);
const isIn = async (home: Dev, eva: Dev): Promise<void> => {
  await until(() => out(eva)?.status === 'accepted', `in, not ${out(eva)?.status} ${out(eva)?.reason ?? ''}`);
  assert.deepEqual([pcs(home), pcs(eva)], [[eva.name], [home.name]]);
  assert.equal(eva.company.ids().companyId, home.company.ids().companyId);
};
const silent = () => assert.equal(net.relays.reduce((sum, relay) => sum + relay.sent.length, 0), 0, 'nothing went over a relay');

test('the number, in the home network alone: four digits, Accept, in', async () => {
  const { home, eva } = await two();
  await done(eva.remote.connect({ code: home.company.ids().companyId!, name: 'Eva' }), 'the request stands');
  await until(() => rows(home).length, 'the company sees it');
  const [row] = rows(home);
  assert.equal(row!.typed, 'digits');
  assert.equal(await done(home.remote.decide(row!.id, true, { code: out(eva)!.code }), 'the digits are checked'), 'accept');
  await done(home.remote.decide(rows(home)[0]!.id, true, { byHand: true }), 'accepted');
  await isIn(home, eva);
  silent();
});

test('the QR code, in the home network alone: it says where the PC is, and only Accept is left', async () => {
  const { home, eva } = await two();
  const shown = readQr(await done(home.remote.qrText() as Promise<string>, 'a code'))!;
  assert.deepEqual(shown.at ?? [], [], 'an address of this PC alone is no place for others');
  await done(eva.remote.connect({ code: qrText({ ...shown, at: [home.address.slice('http://'.length)] }), name: 'Eva' }), 'the request stands');
  await until(() => rows(home).length, 'the company sees it');
  assert.equal(rows(home)[0]!.typed, 'accept');
  await done(home.remote.decide(rows(home)[0]!.id, true, { byHand: true }), 'accepted');
  await isIn(home, eva);
  silent();
});

test('a join code, in the home network alone: in without a tap', async () => {
  const { home, eva } = await two();
  const { code } = await done(home.remote.invite({ name: 'Cloud', role: 'worker' }), 'a join code');
  await done(eva.remote.connect({ code }), 'the request stands');
  await isIn(home, eva);
  silent();
});

test('a company with a thousand people: the new PC is in with every device', async () => {
  const { home, eva } = await two();
  for (let i = 0; i < 1000; i++) (home.numbers as unknown as { addUser(id: string, name: string, role: string): void }).addUser(`per_crowd${String(i).padStart(5, '0')}`, `Somebody with a longer name ${i}`, 'member');
  await done(eva.remote.connect({ code: home.company.ids().companyId!, name: 'Eva' }), 'the request stands');
  await until(() => rows(home).length, 'the company sees it');
  await done(home.remote.decide(rows(home)[0]!.id, true, { code: out(eva)!.code }), 'the digits are checked');
  await done(home.remote.decide(rows(home)[0]!.id, true, { byHand: true }), 'accepted');
  await isIn(home, eva);
  assert.ok(home.numbers.users().some(({ name }) => name === 'Eva'));
});

test('what a grant leaves out when it is too long: people without a device and the list of removed ones first, never a device', () => {
  const user = (n: number) => ({ n, kind: 'human', name: `Somebody with a longer name ${n}`, role: 'member', ref: `per_${String(n).padStart(12, '0')}` });
  const device = (n: number, owner: number) => ({ n, user: owner, kind: 'pc', name: `PC ${n}`, key: 'k'.repeat(43) });
  const small = { companyKey: 'x', me: { user: 2, device: 9 }, users: [user(1), user(2)], devices: [device(1, 1), device(9, 2)], removed: [{ key: 'gone' }] };
  assert.equal(fitGrant(small), small, 'what fits stays whole');
  const crowd = Array.from({ length: 1000 }, (_, i) => user(i + 1));
  const big = fitGrant({ ...small, users: crowd }) as typeof small;
  assert.ok(sealedLength({ ...small, users: crowd }) > TYPED_ROOM && sealedLength(big) <= TYPED_ROOM);
  assert.deepEqual([big.users.map(({ n }) => n), big.devices.length, big.removed, big.companyKey], [[1, 2], 2, [], 'x']);
  const all = Array.from({ length: 500 }, (_, i) => device(i + 1, i + 1));
  const devices = fitGrant({ ...small, users: crowd, devices: all }) as typeof small;
  assert.deepEqual([devices.users.map(({ n }) => n), devices.devices.length], [[2], 500], 'only its own person is left, and every device');
});
