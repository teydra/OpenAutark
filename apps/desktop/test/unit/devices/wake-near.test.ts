// Start on a PC that is off asks its person's other PCs (devices/sync/wake-near.ts, 11.1.22): each sends the wake-up packet
// into its own network, by the addresses it learned itself. Only PCs of the same person ask and are asked, for a PC of that
// person; whatever cannot help reads as "could not help"; Start names who sent it, or says in one sentence that nobody could.
// Owns: these assertions, on real device rows and, at the end, over the real mesh. Never: sends a real packet (the socket and this machine's networks are played).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { mayRest, wakeResting } from '../../../src/runtime/devices/rest-wake.ts';
import { askNearOnce, serveWake, startOn, WAKE_NEAR_METHOD } from '../../../src/runtime/devices/sync/wake-near.ts';
import { wakeKey } from '../../../src/runtime/devices/wake.ts';
import { inNetworkOf, RESEND_MS } from '../../../src/runtime/devices/wol.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import type { DeviceEntry, UserEntry } from '../../../src/runtime/numbers/types.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { harness } from '../chat/harness.ts';
import { silentLog } from './fakes.ts';
import { idOf, linkedBoth, linkedPair, makeNode, settle, until, type Node } from './mesh-nodes.ts';
import { record } from './sync-net.ts';

type Networks = ReturnType<typeof os.networkInterfaces>;
const network = (address: string, netmask = '255.255.255.0', internal = false): Networks => ({ card: [{ address, netmask, family: 'IPv4', mac: '02:00:00:00:00:01', internal, cidr: null }] }) as Networks;
/** Where Tower was last, and a network it was not in. */
const HOME = network('192.168.1.10'), AWAY = network('10.9.0.5');
const card = (last: string) => `a4:bb:6d:00:00:${last}`;

interface Packet { packet: Buffer; port: number; host: string }
/** No packet leaves this machine: what would have gone out. `networks`: where this PC stands. */
function sockets(t: TestContext, networks: Networks = HOME): Packet[] {
  const packets: Packet[] = [];
  t.mock.method(os, 'networkInterfaces', () => networks);
  t.mock.method(dgram, 'createSocket', () => Object.assign(new EventEmitter(), {
    bind: (_port: number, ready: () => void) => queueMicrotask(ready), setBroadcast: () => undefined, close: () => undefined,
    send: (packet: Buffer, port: number, host: string, done: () => void) => { packets.push({ packet, port, host }); done(); },
  }) as unknown as dgram.Socket);
  return packets;
}
const cardsIn = (packets: Packet[]) => [...new Set(packets.map(({ packet }) => packet.subarray(6, 12).toString('hex')))];
const hostsIn = (packets: Packet[]) => [...new Set(packets.map(({ host }) => host))].sort();

const [ME, OTHER, MEMBER] = [1, 2, 3];
const user = (n: number, ref: string, role: 'ceo' | 'member'): UserEntry => ({ n, kind: 'human', name: ref, role, ref, status: 'active', addedAt: n });
const USERS = [user(ME, 'human', 'ceo'), user(OTHER, 'per_lena', 'ceo'), user(MEMBER, 'per_max', 'member')];
const entry = (n: number, owner: number, ref: string): DeviceEntry => ({ n, user: owner, kind: 'pc', name: ref, key: `key_${ref}`, commOnly: false, addedAt: 100 + n, ref });

type Reply = (method: string, signal?: AbortSignal) => unknown;
/**
 * My desk, linked with my laptop and my attic PC (below the version floor: only its update-only link), which are on, and with
 * my den and my Tower, which are off; with the PC of another CEO, a member's and one whose row names nobody, all three on.
 */
function desk(replies: Record<string, Reply> = {}) {
  const h = harness();
  const repo = new DevicesRepo(h.db);
  const at = (last: string) => ({ caps: { macs: [card(last)] }, addresses: [`http://192.168.1.${Number.parseInt(last, 16)}:47812`] });
  repo.upsert(record('desk', { name: 'Desk', self: true, ...at('01') }));
  repo.upsert(record('laptop', { name: 'Laptop', ...at('02') }));
  repo.upsert(record('attic', { name: 'Attic', status: 'offline', ...at('03') }));
  repo.upsert(record('den', { name: 'Den', status: 'offline', ...at('04') }));
  repo.upsert(record('tower', { name: 'Tower', status: 'offline', ...at('14') }));
  repo.upsert(record('lena_pc', at('06')));
  repo.upsert(record('nobodys_pc', at('07')));
  repo.upsert(record('max_pc', { personId: 'per_max', ...at('08') }));
  const numbers = createNumbers({ db: h.db, clock: h.clock, bus: h.bus, stampIds: true });
  const mine = ['desk', 'laptop', 'attic', 'den', 'tower'];
  numbers.join({ users: USERS, devices: [...mine.map((id, i) => entry(i + 1, ME, id)), entry(6, OTHER, 'lena_pc'), entry(8, MEMBER, 'max_pc')] }, { user: ME, device: 1 });
  /** Whose a device is, as its row says. */
  const give = (id: string, n: number | null) => h.db.run('UPDATE devices SET user_n = ? WHERE id = ?', [n, id]);
  for (const id of mine) give(id, ME);
  for (const [id, n] of [['lena_pc', OTHER], ['nobodys_pc', null], ['max_pc', MEMBER]] as const) give(id, n);
  const calls: Array<{ to: string; method: string; params: unknown }> = [];
  const on = new Set(['laptop', 'lena_pc', 'nobodys_pc', 'max_pc']);
  const lines: string[] = [];
  const note = (message: string, more?: unknown) => { lines.push(JSON.stringify([message, more])); };
  const s = {
    db: h.db, clock: h.clock, log: { debug: note, info: note, warn: note, error: note },
    devices: {
      self: () => repo.self()!, online: (id: string) => on.has(id),
      list: () => repo.list().map((one) => (one.id === 'attic' ? { ...one, outdated: {} } : one)),
      call: async (to: string, method: string, params: unknown, signal?: AbortSignal) => {
        calls.push({ to, method, params });
        return (replies[to] ?? (() => ({ sent: false })))(method, signal);
      },
    },
  } as unknown as RuntimeServices;
  const asked = () => calls.map(({ to }) => to).sort();
  return { s, repo, give, calls, asked, on, lines, clock: h.clock };
}

const code = (wanted: string) => (error: unknown) => (error as { code?: string }).code === wanted;
/** What this PC's own part of Start came to (mesh.ts wake). */
const packetWent = async () => ({ packet: true, helper: false });
const silent = async (): Promise<never> => { throw new WorkforceError('unavailable', 'Tower does not answer.', { details: { deviceId: 'tower', silent: true } }); };
const NOBODY = 'Tower does not answer, and none of your PCs that are on could send it a wake-up signal. Start it there by hand.';

// ------------------------------------------------------------------ this PC is asked

test('asked by another PC of mine: the packet goes out by what this PC learned itself, whatever else the request says', async (t) => {
  const packets = sockets(t);
  const { s, lines } = desk();
  const said = await serveWake(s, {
    key: 'key_tower', id: 'lena_pc', name: 'x', macs: [card('fe')], caps: { macs: [card('fe')] }, addresses: ['http://192.168.1.77:1'], host: '192.168.1.78', port: 4000,
  }, 'laptop');
  assert.deepEqual(said, { sent: true, there: true });
  assert.deepEqual(cardsIn(packets), ['a4bb6d000014'], 'Tower\'s own card');
  assert.deepEqual(hostsIn(packets), ['192.168.1.20', '192.168.1.255', '255.255.255.255'], 'this network and Tower\'s last address');
  assert.deepEqual([...new Set(packets.map(({ port }) => port))], [9, 7]);
  assert.ok(packets.every(({ packet }) => packet.length === 102));
  assert.doesNotMatch(lines.join('\n'), /a4:?bb|key_|192\.168|tower/i, 'the log says that it happened, not for which PC');
  assert.equal(lines.length, 1);
});

test('asked again within ten minutes: a person pressed Start again, so the packet goes out again', async (t) => {
  const packets = sockets(t);
  const { s } = desk();
  await serveWake(s, { key: 'key_tower' }, 'laptop');
  const first = packets.length;
  assert.deepEqual(await serveWake(s, { key: 'key_tower' }, 'laptop'), { sent: true, there: true });
  assert.equal(packets.length, first * 2);
});

test('asked by anyone else: nothing goes out – another CEO\'s PC, a member\'s, one that names nobody, one this PC does not know, one that was mine', async (t) => {
  const packets = sockets(t);
  const { s, give, repo } = desk();
  for (const from of ['lena_pc', 'max_pc', 'nobodys_pc', 'somebody']) await assert.rejects(serveWake(s, { key: 'key_tower' }, from), code('forbidden'), from);
  give('laptop', OTHER);
  await assert.rejects(serveWake(s, { key: 'key_tower' }, 'laptop'), code('forbidden'), 'whose it is counts at every request');
  give('laptop', ME);
  repo.patch('laptop', { status: 'revoked', revokedAt: 5 });
  await assert.rejects(serveWake(s, { key: 'key_tower' }, 'laptop'), code('forbidden'), 'taken out');
  assert.deepEqual(packets, []);
});

test('asked for a PC that is not mine: nothing goes out, and the answer is the same as for one nobody knows', async (t) => {
  const packets = sockets(t);
  const { s, repo } = desk();
  repo.patch('den', { status: 'revoked', revokedAt: 5 });
  for (const key of ['key_lena_pc', 'key_max_pc', 'key_nobodys_pc', 'key_somebody', 'key_desk', 'key_den']) assert.deepEqual(await serveWake(s, { key }, 'laptop'), { sent: false }, key);
  for (const params of [undefined, null, {}, { key: 5 }, { key: '' }, { id: 'tower' }, 'key_tower']) await assert.rejects(serveWake(s, params, 'laptop'), code('bad_request'));
  assert.deepEqual(packets, []);
});

test('asked, and this PC cannot: it never learned that card, or its network lets nothing out', async (t) => {
  const packets = sockets(t, AWAY);
  const { s, repo } = desk();
  assert.deepEqual(await serveWake(s, { key: 'key_tower' }, 'laptop'), { sent: true, there: false }, 'it goes out, into another network');
  packets.length = 0;
  repo.upsert({ ...repo.get('den')!, caps: {}, addresses: [] });
  assert.deepEqual(await serveWake(s, { key: 'key_den' }, 'laptop'), { sent: false }, 'and it cannot tell where that one was');
  assert.deepEqual(packets, []);
  t.mock.method(dgram, 'createSocket', () => { throw new Error('no network'); });
  assert.equal((await serveWake(s, { key: 'key_tower' }, 'laptop')).sent, false);
});

test('whether a PC was last in this network: told by its last addresses, never by one both PCs have', () => {
  const at = (...addresses: string[]) => ({ addresses });
  assert.equal(inNetworkOf(at('http://192.168.1.20:47812'), HOME), true);
  assert.equal(inNetworkOf(at('http://192.168.2.20:47812'), HOME), false);
  assert.equal(inNetworkOf(at('http://192.168.2.20:47812'), network('192.168.1.10', '255.255.0.0')), true, 'one network that is larger');
  assert.equal(inNetworkOf(at('http://10.9.0.7:1', 'http://192.168.1.20:1'), HOME), true, 'one of its addresses is enough');
  assert.equal(inNetworkOf(at(), HOME), undefined);
  assert.equal(inNetworkOf(at('https://desk.example', '8.8.8.8:1'), HOME), undefined, 'no address of a home network');
  const both = { ...HOME, virtual: network('172.20.0.1', '255.255.240.0').card } as Networks;
  assert.equal(inNetworkOf(at('http://172.20.0.1:47812'), both), undefined, 'every PC with that virtual network has this address');
  assert.equal(inNetworkOf(at('http://172.20.0.1:47812', 'http://192.168.2.20:47812'), both), false);
  assert.equal(inNetworkOf(at('http://127.0.0.1:1', 'http://192.168.1.20:1'), network('192.168.1.10', '255.255.255.0', true)), false, 'an inner card is no network');
});

// ------------------------------------------------------------------ this PC asks

test('Start: all my other PCs that are on are asked, and hear only which PC; another person\'s is never asked', async (t) => {
  sockets(t);
  const { s, calls, asked, lines } = desk({ laptop: () => ({ sent: true, there: true }), attic: () => ({ sent: true, there: true }) });
  assert.deepEqual(await startOn(s, 'tower', packetWent), { packet: true, by: ['Desk', 'Attic', 'Laptop'] });
  assert.deepEqual(asked(), ['attic', 'laptop'], 'also the one on an update-only link; not the ones that are off, nor Tower itself');
  for (const call of calls) assert.deepEqual([call.method, call.params], [WAKE_NEAR_METHOD, { key: 'key_tower' }]);
  assert.doesNotMatch(lines.join('\n'), /a4:?bb|key_|192\.168|tower/i);
});

test('Start: whose a PC is counts at every press', async (t) => {
  sockets(t);
  const { s, give, asked, calls } = desk();
  give('laptop', OTHER);
  await startOn(s, 'tower', packetWent);
  assert.deepEqual(asked(), ['attic']);
  calls.length = 0;
  give('laptop', ME);
  await startOn(s, 'tower', packetWent);
  assert.deepEqual(asked(), ['attic', 'laptop']);
});

test('Start on a PC that is not mine: nobody is asked, and this PC\'s own answer stands', async (t) => {
  sockets(t);
  const { s, calls } = desk({ laptop: () => ({ sent: true }) });
  const refused = async (): Promise<never> => { throw new WorkforceError('forbidden', 'not yours'); };
  for (const id of ['lena_pc', 'max_pc', 'nobodys_pc', 'somebody']) {
    await assert.rejects(startOn(s, id, refused), /not yours/, id);
    await assert.rejects(startOn(s, id, silent), /Tower does not answer\.$/, id);
    assert.deepEqual(await startOn(s, id, packetWent), { packet: true }, id);
  }
  assert.deepEqual(calls, []);
});

test('Start: a PC whose helper took it, or answered that it will not start, is on – nobody is asked', async (t) => {
  sockets(t);
  const { s, calls } = desk({ laptop: () => ({ sent: true }) });
  assert.deepEqual(await startOn(s, 'tower', async () => ({ packet: false, helper: true })), { helper: true });
  assert.deepEqual(await startOn(s, 'tower', async () => undefined), {}, 'a start that says nothing of the way it went');
  await assert.rejects(startOn(s, 'tower', async () => { throw new WorkforceError('forbidden', 'Tower did not accept the start.', { details: { deviceId: 'tower', answered: true } }); }), /did not accept/);
  assert.deepEqual(calls, []);
});

test('Start: a PC with an older Autark, a late one and one that answers something else could not help, and do no harm', async (t) => {
  sockets(t);
  let gaveUp = false;
  const useless: Array<[string, Reply]> = [
    ['older', (method) => { throw new WorkforceError('not_found', `Unknown peer method ${method}.`); }],
    ['late', (_method, signal) => new Promise(() => { signal?.addEventListener('abort', () => { gaveUp = true; }); })],
    ['gone', () => { throw new WorkforceError('unavailable', 'the link dropped'); }],
    ['other', () => 'sent'], ['nothing', () => undefined], ['no yes', () => ({ sent: 'yes', there: 'no' })], ['ok', () => ({ ok: true })],
  ];
  for (const [what, reply] of useless) {
    const { s, asked } = desk({ laptop: reply, attic: () => { throw new WorkforceError('not_found', 'Unknown peer method.'); } });
    assert.deepEqual(await startOn(s, 'tower', packetWent, 20), { packet: true, by: ['Desk'] }, what);
    await assert.rejects(startOn(s, 'tower', silent, 20), (error: unknown) => code('unavailable')(error) && (error as Error).message === NOBODY, what);
    assert.equal(asked().length, 4, what);
  }
  assert.equal(gaveUp, true, 'the late call is ended');
});

test('Start: no PC of mine that is on could send it – one sentence with what was tried and what to do', async (t) => {
  sockets(t);
  const { s, on, calls } = desk();
  on.clear();
  for (const failed of [silent, async (): Promise<never> => { throw new Error('the meeting server is busy'); }]) {
    await assert.rejects(startOn(s, 'tower', failed), (error: unknown) => {
      assert.ok(error instanceof WorkforceError);
      assert.deepEqual([error.code, error.message, error.details], ['unavailable', NOBODY, { deviceId: 'tower', tried: true }]);
      return true;
    });
  }
  assert.deepEqual([...new Set(calls.map(({ to }) => to))], ['attic']);
});

test('Start: a reason a person can act on stands when nobody sent the packet, and gives way when one did', async (t) => {
  sockets(t);
  const reason = async (): Promise<never> => { throw new WorkforceError('unavailable', 'Tower runs an Autark that cannot be started from here.', { details: { deviceId: 'tower' } }); };
  await assert.rejects(startOn(desk().s, 'tower', reason), /cannot be started from here/);
  assert.deepEqual(await startOn(desk({ laptop: () => ({ sent: true }) }).s, 'tower', reason), { packet: true, by: ['Laptop'] });
});

test('Start: `there` is false only when every PC knows it is elsewhere; the PCs that may be near are the ones named', async (t) => {
  sockets(t, AWAY);
  const [near, far, unsure, older] = [() => ({ sent: true, there: true }), () => ({ sent: true, there: false }), () => ({ sent: true }), () => { throw new Error('older'); }] as Reply[];
  const said = async (laptop: Reply, attic: Reply) => startOn(desk({ laptop, attic }).s, 'tower', packetWent);
  assert.deepEqual(await said(far!, far!), { packet: true, by: ['Desk', 'Attic', 'Laptop'], there: false });
  assert.deepEqual(await said(near!, far!), { packet: true, by: ['Laptop'] });
  assert.deepEqual(await said(unsure!, far!), { packet: true, by: ['Laptop'] });
  assert.deepEqual(await said(far!, older!), { packet: true, by: ['Desk', 'Laptop'] }, 'one that says nothing may be near');
});

test('an agent\'s call that could not reach a PC of mine: my others are asked once in ten minutes, never for a PC that is on or not mine', async (t) => {
  sockets(t);
  const { s, on, calls, asked, clock } = desk();
  await askNearOnce(s, 'tower');
  await askNearOnce(s, 'tower');
  assert.deepEqual(asked(), ['attic', 'laptop']);
  assert.deepEqual(calls.map(({ params }) => params), [{ key: 'key_tower' }, { key: 'key_tower' }]);
  clock.advance(RESEND_MS - 1);
  await askNearOnce(s, 'tower');
  assert.equal(calls.length, 2);
  clock.advance(1);
  await askNearOnce(s, 'tower');
  assert.equal(calls.length, 4);
  await startOn(s, 'tower', packetWent);
  assert.equal(calls.length, 6, 'the person\'s button does not wait');
  calls.length = 0;
  for (const id of ['lena_pc', 'max_pc', 'nobodys_pc', 'somebody']) {
    on.delete(id); // off, as a PC an agent cannot reach is
    await askNearOnce(s, id);
  }
  await askNearOnce(s, 'laptop');
  on.add('den');
  await askNearOnce(s, 'den');
  assert.deepEqual(calls, []);
  on.delete('den');
  Object.assign(s.devices, { list: () => { throw new Error('closing'); } });
  await askNearOnce(s, 'den');
});

// ------------------------------------------------------------------ over the real mesh

/** `desk` is linked with my laptop, which is on, and with Tower, which went; the laptop knows Tower's card. */
async function threeOfMine(t: TestContext) {
  const packets = sockets(t, network('10.0.0.9'));
  const { low: tower, high: from } = await linkedPair();
  tower.mesh.updateSelf({ caps: { os: 'win32', macs: [card('14')] } });
  await settle();
  const laptop = await makeNode('Notebook', 'http://10.0.0.3:47811');
  laptop.mesh.add(from.mesh.selfInfo(), { side: 'inviter' });
  from.mesh.add(laptop.mesh.selfInfo(), { side: 'joiner' });
  await until(() => linkedBoth(from, laptop), 'the second link');
  const known = new DevicesRepo(from.db).get(idOf(tower))!;
  new DevicesRepo(laptop.db).upsert({ ...known, status: 'offline' });
  const services = (node: Node) => ({ db: node.db, clock: node.clock, log: silentLog, devices: node.mesh }) as unknown as RuntimeServices;
  const askedBy: string[] = [];
  laptop.mesh.register(WAKE_NEAR_METHOD, (params, by) => { askedBy.push(by); return serveWake(services(laptop), params, by); }, ['ceo'], { floor: true });
  (await from.mesh.connect(idOf(tower))).channel.close();
  await settle();
  from.mesh.setWaker({ find: async () => [], request: async () => ({ ok: false, error: { code: 'closed', message: 'closed' } }) });
  return { tower, from, laptop, packets, askedBy, s: services(from) };
}

test('over the mesh: a press on Start reaches the other PC of mine, and its packet goes out there too', async (t) => {
  const { tower, from, laptop, packets, askedBy, s } = await threeOfMine(t);
  const said = await startOn(s, idOf(tower), () => from.mesh.wake(idOf(tower)));
  assert.deepEqual(said, { packet: true, by: [from.name, laptop.name] });
  assert.deepEqual(askedBy, [idOf(from)]);
  assert.deepEqual(cardsIn(packets), ['a4bb6d000014']);
  assert.equal(packets.length % 2, 0);
});

test('over the mesh: a PC that may only rest is asked through its helper alone – no other PC of mine, no packet', async (t) => {
  const { tower, from, packets, askedBy, s } = await threeOfMine(t);
  new DevicesRepo(from.db).patch(idOf(tower), { caps: { ...new DevicesRepo(from.db).get(idOf(tower))!.caps, wakeKey: wakeKey(tower.db).pub } });
  assert.equal(await from.mesh.startResting(idOf(tower)), 'unreached');
  assert.equal(mayRest(s, idOf(tower)), true);
  wakeResting(s, idOf(tower)); // as this PC asks by itself when it has something for that one
  await settle();
  assert.deepEqual([askedBy, packets], [[], []]);
});
