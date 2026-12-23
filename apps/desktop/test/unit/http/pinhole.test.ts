// Gap b7 G1: the router's IPv6 pinhole for the peer listener (http/pinhole.ts) – PCP MAP's messages, PCP from the
// PC's own global address with the nonce kept for renewals, UPnP IGDv2 AddPinhole / UpdatePinhole / DeletePinhole when
// PCP has no gateway, nothing without a global IPv6 address, the default IPv6 gateway with its scope from each
// routing table (http/gateway.ts), and no address in the log. What the router still holds is removed after a missed or
// partial renewal too, and an id counts only for its own port. Fake UDP and fetch; no router is touched.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { Socket } from 'node:dgram';
import { parseGateways6 } from '../../../src/runtime/http/gateway.ts';
import { ip6Bytes, pcpAnswer, pcpRequest, Pinhole } from '../../../src/runtime/http/pinhole.ts';
import { PortKeeper } from '../../../src/runtime/http/portmap.ts';
import { silentLog } from '../devices/fakes.ts';

const ADDRESS = '2a02:8071:1:2::5';
const interfaces = () => ({ eth: [{ address: ADDRESS, netmask: 'ffff:ffff:ffff:ffff::', family: 'IPv6', internal: false, scopeid: 0 } as never] });

/** UDP sockets: a PCP router that grants each MAP (`pcp`: or refuses it, or for another time, by address), and an SSDP router at 192.168.1.1. */
type Pcp = (address?: string) => { refused?: number; lifetime?: number };
function sockets(sent: Array<{ family: string; bound?: string; host: string; message: Buffer }>, pcp: Pcp = () => ({})) {
  return (family: 'udp4' | 'udp6') => {
    const socket = new EventEmitter() as EventEmitter & Record<string, unknown>;
    let bound: string | undefined;
    socket.bind = (_port: number, address: string, done: () => void) => { bound = address; setImmediate(done); };
    socket.send = (message: Buffer, _port: number, host: string, done: (error?: Error) => void) => {
      sent.push({ family, bound, host, message: Buffer.from(message) });
      done();
      if (family === 'udp6') {
        const answer = Buffer.from(message);
        const { refused, lifetime } = pcp(bound);
        answer[1] = 0x81; answer[3] = refused ?? 0;
        if (lifetime) answer.writeUInt32BE(lifetime, 4);
        setImmediate(() => socket.emit('message', answer));
      } else if (host === '192.168.1.1') {
        setImmediate(() => socket.emit('message', Buffer.from('HTTP/1.1 200 OK\r\nLOCATION: http://192.168.1.1:49000/igd2desc.xml\r\n\r\n')));
      }
    };
    socket.close = () => undefined;
    socket.unref = () => undefined;
    return socket as unknown as Socket;
  };
}

test('PCP MAP messages: version 2, opcode MAP, lifetime, the client address, nonce, TCP and the port; answers by nonce', () => {
  assert.deepEqual([...ip6Bytes('2a02:8071:1:2::5%3')], [0x2a, 0x02, 0x80, 0x71, 0, 1, 0, 2, 0, 0, 0, 0, 0, 0, 0, 5]);
  assert.deepEqual([...ip6Bytes('fe80::1')].slice(0, 2), [0xfe, 0x80]);
  const nonce = Buffer.alloc(12, 7);
  const request = pcpRequest(ADDRESS, 47812, 3600, nonce);
  assert.equal(request.length, 60);
  assert.deepEqual([request[0], request[1], request.readUInt32BE(4), request[36], request.readUInt16BE(40), request.readUInt16BE(42)], [2, 1, 3600, 6, 47812, 47812]);
  assert.ok(request.subarray(8, 24).equals(ip6Bytes(ADDRESS)) && request.subarray(24, 36).equals(nonce));
  const answer = Buffer.from(request); answer[1] = 0x81;
  assert.deepEqual(pcpAnswer(answer, nonce), { lifetime: 3600 });
  answer[3] = 2;
  assert.deepEqual(pcpAnswer(answer, nonce), { refused: 2 }, 'NOT_AUTHORIZED');
  assert.equal(pcpAnswer(answer, Buffer.alloc(12, 1)), undefined, 'another nonce is not mine');
});

test('the default IPv6 gateway with its scope: Linux ipv6_route, Windows route print -6, macOS route get -inet6', () => {
  const linux = [
    `${'0'.repeat(32)} 00 ${'0'.repeat(32)} 00 fe800000000000000000000000000001 00000400 00000001 00000000 00000003   wlan0`,
    `fe800000000000000000000000000000 40 ${'0'.repeat(32)} 00 ${'0'.repeat(32)} 00000100 00000001 00000000 00000001 wlan0`,
  ].join('\n');
  assert.deepEqual(parseGateways6('linux', linux), ['fe80:0:0:0:0:0:0:1%wlan0']);
  const windows = 'IPv6-Routentabelle\n===\nAktive Routen:\n If Metrik Netzwerkziel             Gateway\n 16    281 ::/0                     fe80::1\n  1    331 ::1/128                  Auf Verbindung\n';
  assert.deepEqual(parseGateways6('win32', windows), ['fe80::1%16']);
  assert.deepEqual(parseGateways6('darwin', '   route to: default\n    gateway: fe80::1%en0\n  interface: en0\n'), ['fe80::1%en0']);
  assert.deepEqual(parseGateways6('win32', 'Aktive Routen:\n  Keine\n'), []);
});

test('PCP opens the pinhole from the PC\'s own address, renews it with the same nonce and removes it with lifetime 0; the log has no address', async () => {
  const sent: Array<{ family: string; bound?: string; host: string; message: Buffer }> = [];
  const lines: unknown[] = [];
  const hole = new Pinhole({ log: () => ({ ...silentLog, info: (_msg: string, data?: unknown) => { lines.push(data); } }), routes6: async () => ['fe80::1%16'], interfaces, udp: sockets(sent), lease: 1200 });
  const mapped = await hole.map(47812);
  assert.equal(mapped?.url, `http://[${ADDRESS}]:47812`);
  assert.deepEqual([mapped?.via, mapped?.lease], ['pcp', 1200]);
  assert.deepEqual([sent[0].family, sent[0].bound, sent[0].host], ['udp6', ADDRESS, 'fe80::1%16'], 'sent from the address the router lets through');
  await hole.map(47812);
  assert.ok(sent[1].message.subarray(24, 36).equals(sent[0].message.subarray(24, 36)), 'a renewal keeps the nonce');
  await mapped?.remove();
  assert.equal(sent.at(-1)?.message.readUInt32BE(4), 0, 'lifetime 0 removes');
  assert.equal(lines.length, 1, 'a renewal that ends the same writes nothing');
  assert.ok(!JSON.stringify(lines).includes('2a02') && !JSON.stringify(lines).includes('fe80'));
});

test('no IPv6 gateway: UPnP IGDv2 AddPinhole on the router, UpdatePinhole on renewal, DeletePinhole on remove', async () => {
  const sent: Array<{ family: string; bound?: string; host: string; message: Buffer }> = [];
  const actions: string[] = [];
  const description = '<root><device><serviceList><service><serviceType>urn:schemas-upnp-org:service:WANIPv6FirewallControl:1</serviceType><controlURL>/igd2upnp/control/WANIPv6Firewall1</controlURL></service></serviceList></device></root>';
  const fetch = (async (url: string, init?: { body?: string; headers?: Record<string, string> }) => {
    if (!init?.body) return new Response(url.endsWith('igd2desc.xml') ? description : '', { status: 200 });
    const action = /#(\w+)"/.exec(init.headers?.SOAPAction ?? '')?.[1] ?? '';
    actions.push(action);
    if (action === 'AddPinhole') assert.match(init.body, new RegExp(`<InternalClient>${ADDRESS}</InternalClient><InternalPort>47812</InternalPort><Protocol>6</Protocol>`));
    return new Response(action === 'AddPinhole' ? '<u:AddPinholeResponse><UniqueID>7</UniqueID></u:AddPinholeResponse>' : '<ok/>', { status: 200 });
  }) as typeof globalThis.fetch;
  const hole = new Pinhole({ log: () => silentLog, routes6: async () => [], routes: async () => ['192.168.1.1'], interfaces, udp: sockets(sent), fetch });
  const mapped = await hole.map(47812);
  assert.deepEqual([mapped?.via, mapped?.url], ['upnp-pinhole', `http://[${ADDRESS}]:47812`]);
  assert.match(sent[0].message.toString(), /ST: urn:schemas-upnp-org:device:InternetGatewayDevice:2/);
  await hole.map(47812);
  await mapped?.remove();
  assert.deepEqual(actions, ['AddPinhole', 'UpdatePinhole', 'DeletePinhole']);
});

test('without a global IPv6 address nothing is asked; a PCP refusal and no UPnP router open nothing', async () => {
  const sent: Array<{ family: string; bound?: string; host: string; message: Buffer }> = [];
  assert.equal(await new Pinhole({ log: () => silentLog, routes6: async () => ['fe80::1%16'], interfaces: () => ({}), udp: sockets(sent) }).map(47812), undefined);
  assert.equal(sent.length, 0);
  const refused = new Pinhole({ log: () => silentLog, routes6: async () => ['fe80::1%16'], routes: async () => [], interfaces, udp: sockets(sent, () => ({ refused: 2 })) });
  assert.equal(await refused.map(47812), undefined);
});

test('the meeting relay\'s port: a pinhole for UDP says 17 to the router, by PCP and by UPnP', async () => {
  const sent: Array<{ family: string; bound?: string; host: string; message: Buffer }> = [];
  const mapped = await new Pinhole({ log: () => silentLog, routes6: async () => ['fe80::1%16'], interfaces, udp: sockets(sent), lease: 600, protocol: 'UDP' }).map(47814);
  await mapped?.remove();
  assert.deepEqual(sent.map(({ message }) => [message[36], message.readUInt32BE(4)]), [[17, 600], [17, 0]]);
  const asked: string[] = [];
  const description = '<root><service><serviceType>urn:schemas-upnp-org:service:WANIPv6FirewallControl:1</serviceType><controlURL>/ctl</controlURL></service></root>';
  const fetch = (async (_url: string, init?: { body?: string }) => { if (init?.body) asked.push(/<Protocol>(\d+)</.exec(init.body)?.[1] ?? ''); return new Response(init?.body ? '<UniqueID>7</UniqueID>' : description); }) as unknown as typeof globalThis.fetch;
  await new Pinhole({ log: () => silentLog, routes6: async () => [], routes: async () => ['192.168.1.1'], interfaces, udp: sockets([]), fetch, protocol: 'UDP' }).map(47814);
  assert.deepEqual(asked, ['17']);
});

/** An IGDv2 router that remembers what is open; `found` false: it does not answer the search. It speaks PCP only with `pcp`. */
function igd2(interfacesNow: () => Record<string, never[]> = interfaces, pcp?: Pcp) {
  const router = { open: new Map<string, string>(), actions: [] as string[], found: true, refuses: '' };
  const description = '<root><service><serviceType>urn:schemas-upnp-org:service:WANIPv6FirewallControl:1</serviceType><controlURL>/ctl</controlURL></service></root>';
  let next = 7;
  const fetch = (async (_url: string, init?: { body?: string; headers?: Record<string, string> }) => {
    if (!init?.body) return new Response(description);
    const action = /#(\w+)"/.exec(init.headers?.SOAPAction ?? '')?.[1] ?? '';
    const of = (name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(init.body ?? '')?.[1] ?? '';
    const id = of('UniqueID');
    const target = `${of('InternalClient')} ${of('InternalPort')}`;
    router.actions.push(`${action} ${id || target.split(' ')[1]}`);
    if (action === 'AddPinhole') {
      if (router.refuses && target.startsWith(router.refuses)) return new Response('', { status: 500 });
      router.open.set(String(next), target);
      return new Response(`<UniqueID>${next++}</UniqueID>`);
    }
    if (!router.open.has(id) || (router.refuses && router.open.get(id)?.startsWith(router.refuses))) return new Response('', { status: 500 });
    if (action === 'DeletePinhole') router.open.delete(id);
    return new Response('<ok/>');
  }) as typeof globalThis.fetch;
  const hole = new Pinhole({ log: () => silentLog, routes6: async () => (pcp ? ['fe80::1%16'] : []), routes: async () => (router.found ? ['192.168.1.1'] : []), interfaces: interfacesNow, udp: sockets([], pcp), fetch });
  return { router, hole };
}

test('a router that misses one renewal: another port gets its own pinhole and the old one is closed, never kept open under the new port', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };
  const { router, hole } = igd2();
  const keeper = new PortKeeper(hole, () => undefined);
  await keeper.start(47812);
  router.found = false;
  t.mock.timers.tick(1_800_000); await settle();
  assert.equal(keeper.url(), undefined);
  router.found = true;
  await keeper.start(47900);
  assert.deepEqual(router.actions, ['AddPinhole 47812', 'DeletePinhole 7', 'AddPinhole 47900']);
  assert.deepEqual([...router.open.values()], [`${ADDRESS} 47900`]);
  router.found = false;
  t.mock.timers.tick(1_800_000); await settle();
  await keeper.stop();
  assert.equal(router.open.size, 0, 'and a close after a missed renewal leaves nothing open');
});

test('an id counts for its own port only, and a renewal that reaches one of two addresses still removes both', async () => {
  const second = '2a02:8071:1:2::6';
  const two = () => ({ eth: [ADDRESS, second].map((address) => ({ address, netmask: 'ffff:ffff:ffff:ffff::', family: 'IPv6', internal: false, scopeid: 0 }) as never) });
  const { router, hole } = igd2(two);
  const a = await hole.map(47812);
  const b = await hole.map(47900);
  assert.deepEqual(router.actions.splice(0), ['AddPinhole 47812', 'AddPinhole 47812', 'AddPinhole 47900', 'AddPinhole 47900'], 'no UpdatePinhole with the other port\'s id');
  await b?.remove();
  assert.deepEqual([...router.open.values()], [`${ADDRESS} 47812`, `${second} 47812`], 'only its own port');
  router.refuses = second;
  const partial = await hole.map(47812);
  assert.ok(partial && a);
  router.refuses = '';
  await partial.remove();
  assert.equal(router.open.size, 0);
});

test('two openings that end at different times: the longer one is still removed after the shorter one has ended', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };
  const second = '2a02:8071:1:2::6';
  const two = () => ({ eth: [ADDRESS, second].map((address) => ({ address, netmask: 'ffff:ffff:ffff:ffff::', family: 'IPv6', internal: false, scopeid: 0 }) as never) });
  let answers = true;
  const { router, hole } = igd2(two, (address) => (answers && address === ADDRESS ? { lifetime: 120 } : { refused: 2 }));
  const keeper = new PortKeeper(hole, () => undefined);
  await keeper.start(47812);
  assert.deepEqual([...router.open.values()], [`${second} 47812`], 'PCP for two minutes for one address, UPnP for an hour for the other');
  answers = router.found = false;
  t.mock.timers.tick(60_000); await settle();
  assert.equal(keeper.url(), undefined, 'the renewal is due by the shorter one, and missed');
  t.mock.timers.tick(70_000); await settle();
  await keeper.stop();
  assert.equal(router.open.size, 0);
});

test('PCP: the address is gone when the opening is removed – nothing is sent and nobody waits for ever', async () => {
  const sent: Array<{ family: string; bound?: string; host: string; message: Buffer }> = [];
  let gone = false;
  const udp = (family: 'udp4' | 'udp6') => {
    const socket = sockets(sent)(family) as unknown as EventEmitter & { bind: unknown };
    if (gone) socket.bind = () => { setImmediate(() => socket.emit('error', new Error('bind EADDRNOTAVAIL'))); };
    return socket as unknown as Socket;
  };
  const mapped = await new Pinhole({ log: () => silentLog, routes6: async () => ['fe80::1%16'], interfaces, udp }).map(47812);
  assert.equal(sent.length, 1);
  gone = true;
  await mapped?.remove();
  assert.equal(sent.length, 1);
});
