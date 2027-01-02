// B-078 port mapping of the peer listener (http/portmap.ts): NAT-PMP's messages, a router behind another NAT (private or
// carrier-grade outside address) advertises nothing, UPnP-IGD's description and SOAP calls when NAT-PMP is silent, and
// the keeper renews at half the lease and removes the mapping on stop; the router is the routing table's default gateway
// (http/gateway.ts), and each step logs its why without an address. Fake UDP and fetch; no router is touched.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { Socket } from 'node:dgram';
import { parseGateways, subnetAddress } from '../../../src/runtime/http/gateway.ts';
import { guessGateways, peerPortMap, pmpAnswer, pmpRequest, PortKeeper, PortMap, unreachableIp, wanService, type FoundRouter } from '../../../src/runtime/http/portmap.ts';
import { PACE, againIn } from '../../../src/shared/flow/again.ts';
import { silentLog } from '../devices/fakes.ts';

/** A UDP socket whose router answers NAT-PMP with `outside` (undefined: silent). */
function router(outside: string | undefined, sent: Buffer[] = []): () => Socket {
  return () => {
    const socket = new EventEmitter() as EventEmitter & { send: unknown; close: () => void; unref: () => void };
    socket.send = (message: Buffer, _port: number, _host: string, done: (error?: Error) => void) => {
      sent.push(Buffer.from(message));
      done();
      if (!outside || message.length === 0) return;
      const answer = message[1] === 0
        ? Buffer.from([0, 128, 0, 0, 0, 0, 0, 1, ...outside.split('.').map(Number)])
        : (() => { const out = Buffer.alloc(16); out[1] = 130; out.writeUInt16BE(message.readUInt16BE(4), 8); out.writeUInt16BE(message.readUInt16BE(6), 10); out.writeUInt32BE(message.readUInt32BE(8), 12); return out; })();
      setImmediate(() => socket.emit('message', answer));
    };
    socket.close = () => undefined;
    socket.unref = () => undefined;
    return socket as unknown as Socket;
  };
}

test('NAT-PMP messages: the outside address request, a TCP mapping with its lease, and their answers', () => {
  assert.deepEqual([...pmpRequest(0)], [0, 0]);
  const map = pmpRequest(2, 47812, 3600);
  assert.deepEqual([map[0], map[1], map.readUInt16BE(4), map.readUInt16BE(6), map.readUInt32BE(8)], [0, 2, 47812, 47812, 3600]);
  assert.deepEqual(pmpAnswer(Buffer.from([0, 128, 0, 0, 0, 0, 0, 1, 198, 51, 100, 7])), { ip: '198.51.100.7' });
  assert.equal(pmpAnswer(Buffer.from([0, 128, 0, 3, 0, 0, 0, 1, 198, 51, 100, 7])), undefined, 'a result code ≠ 0 is no answer');
  assert.ok(unreachableIp('100.72.1.1') && unreachableIp('192.168.0.2') && unreachableIp('10.1.2.3') && unreachableIp('172.20.0.1'));
  assert.equal(unreachableIp('198.51.100.7'), false);
  assert.deepEqual(guessGateways({ wifi: [{ address: '192.168.1.37', netmask: '255.255.255.0', family: 'IPv4', internal: false } as never] }), ['192.168.1.1']);
});

test('NAT-PMP maps the port at the router; a router behind another NAT advertises nothing; removing asks for lease 0', async () => {
  const sent: Buffer[] = [];
  const map = new PortMap({ log: () => silentLog, routes: async () => ['192.168.1.1'], udp: router('198.51.100.7', sent), lease: 600 });
  const mapped = await map.map(47812);
  assert.equal(mapped?.url, 'http://198.51.100.7:47812');
  assert.equal(mapped?.via, 'nat-pmp');
  assert.equal(mapped?.lease, 600);
  await mapped!.remove();
  assert.equal(sent.at(-1)!.readUInt32BE(8), 0, 'lease 0 removes it');

  const cgnat = new PortMap({ log: () => silentLog, routes: async () => ['192.168.1.1'], udp: router('100.80.3.4'), fetch: async () => { throw new Error('no UPnP'); } });
  assert.equal(await cgnat.map(47812), undefined);
});

test('UPnP-IGD when NAT-PMP is silent: the WAN service from the description, the outside address, AddPortMapping, DeletePortMapping', async () => {
  const description = `<root><URLBase>http://192.168.1.1:5000/</URLBase><device><serviceList>
    <service><serviceType>urn:schemas-upnp-org:service:Layer3Forwarding:1</serviceType><controlURL>/l3f</controlURL></service>
    <service><serviceType>urn:schemas-upnp-org:service:WANIPConnection:1</serviceType><controlURL>/ctl/IPConn</controlURL></service>
  </serviceList></device></root>`;
  assert.deepEqual(wanService(description, 'http://192.168.1.1:5000/rootDesc.xml'), { type: 'urn:schemas-upnp-org:service:WANIPConnection:1', control: 'http://192.168.1.1:5000/ctl/IPConn' });
  const actions: string[] = [];
  const fetch = (async (url: string, init?: { headers?: Record<string, string>; body?: string }) => {
    if (!init?.headers) return new Response(description);
    const action = init.headers.SOAPAction.split('#')[1].replace('"', '');
    actions.push(action);
    return new Response(action === 'GetExternalIPAddress' ? '<NewExternalIPAddress>203.0.113.9</NewExternalIPAddress>' : '<ok/>');
  }) as unknown as typeof globalThis.fetch;
  const ssdp = (): Socket => {
    const socket = new EventEmitter() as EventEmitter & { send: unknown; close: () => void; unref: () => void };
    socket.send = (message: Buffer, port: number, _host: string, done: (error?: Error) => void) => {
      done(port === 5351 ? new Error('no NAT-PMP') : undefined);
      if (port === 1900) setImmediate(() => socket.emit('message', Buffer.from('HTTP/1.1 200 OK\r\nLOCATION: http://192.168.1.1:5000/rootDesc.xml\r\n\r\n')));
    };
    socket.close = () => undefined;
    socket.unref = () => undefined;
    return socket as unknown as Socket;
  };
  const map = new PortMap({ log: () => silentLog, routes: async () => [], udp: ssdp, fetch, interfaces: () => ({ wifi: [{ address: '192.168.1.37', netmask: '255.255.255.0', family: 'IPv4', internal: false } as never] }) });
  const mapped = await map.map(47812);
  assert.equal(mapped?.url, 'http://203.0.113.9:47812');
  assert.equal(mapped?.via, 'upnp');
  await mapped!.remove();
  assert.deepEqual(actions, ['GetExternalIPAddress', 'AddPortMapping', 'DeletePortMapping']);
});

test('the keeper tells the URL, renews by its lease and removes the mapping on stop', async () => {
  const urls: Array<string | undefined> = [];
  let maps = 0;
  let removed = 0;
  const keeper = new PortKeeper({ map: async (port) => { maps++; return { url: `http://198.51.100.7:${port}`, via: 'nat-pmp', lease: 3600, remove: async () => { removed++; } }; } }, (url) => urls.push(url));
  await keeper.start(47812);
  await keeper.start(47812);
  assert.equal(maps, 1, 'the same port stays mapped');
  assert.equal(keeper.url(), 'http://198.51.100.7:47812');
  await keeper.stop();
  assert.deepEqual(urls, ['http://198.51.100.7:47812', undefined]);
  assert.equal(removed, 1);
  assert.equal(keeper.url(), undefined);
});

test('UPnP takes an SSDP answer only from a router address, and a control URL only on that host', async () => {
  const interfaces = () => ({ wifi: [{ address: '192.168.1.37', netmask: '255.255.255.0', family: 'IPv4', internal: false } as never] });
  const fetched: string[] = [];
  const answering = (location: string, control: string) => {
    const fetch = (async (url: string) => { fetched.push(url); return new Response(`<root><service><serviceType>urn:schemas-upnp-org:service:WANIPConnection:1</serviceType><controlURL>${control}</controlURL></service></root>`); }) as unknown as typeof globalThis.fetch;
    const udp = (): Socket => {
      const socket = new EventEmitter() as EventEmitter & { send: unknown; close: () => void; unref: () => void };
      socket.send = (_message: Buffer, port: number, _host: string, done: (error?: Error) => void) => { done(port === 5351 ? new Error('no NAT-PMP') : undefined); if (port === 1900) setImmediate(() => socket.emit('message', Buffer.from(`HTTP/1.1 200 OK\r\nLOCATION: ${location}\r\n\r\n`))); };
      socket.close = () => undefined;
      socket.unref = () => undefined;
      return socket as unknown as Socket;
    };
    return new PortMap({ log: () => silentLog, routes: async () => [], udp, fetch, interfaces });
  };
  assert.equal(await answering('http://192.168.1.50/desc.xml', '/ctl').map(47812), undefined, 'a rogue LAN device');
  assert.deepEqual(fetched, [], 'its description is not even fetched');
  assert.equal(await answering('http://192.168.1.1:5000/desc.xml', 'http://192.168.1.60/ctl').map(47812), undefined, 'a control URL on another host');
  assert.deepEqual(fetched, ['http://192.168.1.1:5000/desc.xml'], 'no SOAP to the other host');
});

test('the default gateway from the routing table: Windows in any language, Linux /proc/net/route, macOS; tailnet and loopback are no router', () => {
  const windows = [
    'IPv4-Routentabelle', '===========', 'Aktive Routen:',
    '     Netzwerkziel    Netzwerkmaske          Gateway    Schnittstelle Metrik',
    '          0.0.0.0          0.0.0.0       10.0.0.138        10.0.0.41     25',
    '          0.0.0.0          0.0.0.0     192.168.8.1    192.168.8.20     10',
    '          0.0.0.0          0.0.0.0   100.100.100.100  100.101.102.27      5',
    '          0.0.0.0          0.0.0.0         Auf Verbindung     172.18.0.1    5256',
    'Ständige Routen:', '  Keine',
  ].join('\r\n');
  assert.deepEqual(parseGateways('win32', windows), ['192.168.8.1', '10.0.0.138'], 'best metric first, no tailnet, no on-link');
  const linux = [
    'Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT',
    'eth0\t00000000\t8A00000A\t0003\t0\t0\t100\t00000000\t0\t0\t0',
    'eth0\t0000000A\t00000000\t0001\t0\t0\t100\t00FFFFFF\t0\t0\t0',
    'docker0\t000011AC\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0',
  ].join('\n');
  assert.deepEqual(parseGateways('linux', linux), ['10.0.0.138']);
  assert.deepEqual(parseGateways('darwin', '   route to: default\ndestination: default\n    gateway: 192.168.178.1\n  interface: en0\n'), ['192.168.178.1']);
  assert.deepEqual(parseGateways('win32', ''), []);
});

/** studio-server on 08.12.2026: Ethernet 10.0.0.41/24 behind an A1 Zyxel at 10.0.0.138, plus WSL, Hyper-V and Tailscale adapters. */
const teydraServer = () => ({
  'vEthernet (WSL (Hyper-V firewall))': [{ address: '172.18.0.1', netmask: '255.255.240.0', family: 'IPv4', internal: false } as never],
  'vEthernet (Default Switch)': [{ address: '172.22.192.1', netmask: '255.255.240.0', family: 'IPv4', internal: false } as never],
  Ethernet: [{ address: '10.0.0.41', netmask: '255.255.255.0', family: 'IPv4', internal: false } as never],
  Tailscale: [{ address: '100.101.102.27', netmask: '255.255.255.255', family: 'IPv4', internal: false } as never],
});

test('a router that is not at .1 (studio-server, Zyxel at 10.0.0.138): asked by NAT-PMP, its UPnP answer taken over a TV\'s and a WSL .1\'s, logs without addresses', async () => {
  assert.deepEqual(guessGateways(teydraServer()), ['172.18.0.1', '172.22.192.1', '10.0.0.1'], 'the old guess never reaches .138');
  assert.equal(subnetAddress('10.0.0.138', teydraServer()), '10.0.0.41');
  const sent: string[] = [];
  const soap: Array<{ action: string; body: string }> = [];
  const lines: unknown[] = [];
  const log = { ...silentLog, info: (msg: string, data?: unknown) => { lines.push([msg, data]); }, debug: (msg: string, data?: unknown) => { lines.push([msg, data]); } };
  const udp = (): Socket => {
    const socket = new EventEmitter() as EventEmitter & { send: unknown; close: () => void; unref: () => void };
    socket.send = (_message: Buffer, port: number, host: string, done: () => void) => {
      sent.push(`${host}:${port}`);
      done();
      if (port === 1900 && host === '239.255.255.250') {
        setImmediate(() => socket.emit('message', Buffer.from('HTTP/1.1 200 OK\r\nLOCATION: http://10.0.0.50:8080/tv.xml\r\n\r\n')));
        setImmediate(() => socket.emit('message', Buffer.from('HTTP/1.1 200 OK\r\nLOCATION: http://172.18.0.1:5000/rootDesc.xml\r\n\r\n')));
        setImmediate(() => socket.emit('message', Buffer.from('HTTP/1.1 200 OK\r\nLOCATION: http://10.0.0.138:5000/rootDesc.xml\r\n\r\n')));
      }
    }; // NAT-PMP (5351) stays silent: this router's UPnP is what maps
    socket.close = () => undefined;
    socket.unref = () => undefined;
    return socket as unknown as Socket;
  };
  const fetched: string[] = [];
  const fetch = (async (url: string, init?: { headers?: Record<string, string>; body?: string }) => {
    if (!init?.headers) { fetched.push(url); return new Response('<root><service><serviceType>urn:schemas-upnp-org:service:WANIPConnection:1</serviceType><controlURL>/ctl/IPConn</controlURL></service></root>'); }
    const action = init.headers.SOAPAction.split('#')[1].replace('"', '');
    soap.push({ action, body: init.body ?? '' });
    return new Response(action === 'GetExternalIPAddress' ? '<NewExternalIPAddress>93.184.216.62</NewExternalIPAddress>' : '<ok/>');
  }) as unknown as typeof globalThis.fetch;
  const map = new PortMap({ log: () => log, routes: async () => ['10.0.0.138'], udp, fetch, interfaces: teydraServer });
  const mapped = await map.map(47812);
  assert.equal(mapped?.via, 'upnp');
  assert.equal(mapped?.url, 'http://93.184.216.62:47812');
  assert.deepEqual(sent.filter((to) => to.endsWith(':5351')), ['10.0.0.138:5351'], 'NAT-PMP asks the real router, not 10.0.0.1 or WSL');
  assert.ok(sent.includes('10.0.0.138:1900'), 'the search goes straight to the router too');
  assert.deepEqual(fetched, ['http://10.0.0.138:5000/rootDesc.xml'], 'neither the TV\'s nor the WSL .1\'s (this PC) description is fetched: the .1 guess is no router once the system named one');
  assert.match(soap.find((call) => call.action === 'AddPortMapping')!.body, /<NewInternalClient>10\.0\.0\.41</, 'the Ethernet address, not a WSL one');
  const text = JSON.stringify(lines);
  assert.match(text, /"step":"router","from":"system","count":1/);
  assert.match(text, /"step":"nat-pmp","gateway":1,"result":"no answer"/);
  assert.match(text, /"step":"upnp","ssdp":"default","result":"mapped"/, 'the fake socket binds nowhere');
  assert.doesNotMatch(text, /\d+\.\d+\.\d+\.\d+/, 'no address of any kind in the log');
});

test('a routing table that cannot be read falls back to the first host of each subnet, and says so', async () => {
  const sent: string[] = [];
  const lines: unknown[] = [];
  const udp = router(undefined, []);
  const counting = (): Socket => { const socket = udp(); const send = socket.send.bind(socket) as (...a: unknown[]) => void; (socket as unknown as { send: unknown }).send = (m: Buffer, p: number, h: string, d: () => void) => { sent.push(`${h}:${p}`); send(m, p, h, d); }; return socket; };
  const map = new PortMap({ log: () => ({ ...silentLog, info: (msg: string, data?: unknown) => { lines.push([msg, data]); } }), routes: async () => [], udp: counting, fetch: async () => { throw new Error('no UPnP'); }, interfaces: () => ({ wifi: [{ address: '192.168.1.37', netmask: '255.255.255.0', family: 'IPv4', internal: false } as never] }) });
  assert.equal(await map.map(47812), undefined);
  assert.ok(sent.includes('192.168.1.1:5351'));
  assert.match(JSON.stringify(lines), /"from":"guess"/);
  const none = new PortMap({ log: () => ({ ...silentLog, info: (msg: string, data?: unknown) => { lines.push([msg, data]); } }), routes: async () => [], udp: counting, fetch: async () => { throw new Error('no UPnP'); }, interfaces: () => ({}) });
  assert.equal(await none.map(47812), undefined);
  assert.match(JSON.stringify(lines), /"step":"nat-pmp","result":"no gateway"/);
});

test('a renewal the router does not answer is tried again on the one timer, and the URL comes back', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const urls: Array<string | undefined> = [];
  const answers = [true, false, false, true];
  let maps = 0;
  const keeper = new PortKeeper({ map: async (port) => (answers[maps++] ? { url: `http://198.51.100.7:${port}`, via: 'nat-pmp', lease: 120, remove: async () => {} } : undefined) }, (url) => urls.push(url));
  const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  await keeper.start(47812);
  t.mock.timers.tick(60_000); await flush();
  assert.equal(maps, 2, 'renewed at half the lease');
  assert.equal(keeper.url(), undefined);
  t.mock.timers.tick(againIn(1, PACE.work)); await flush();
  assert.equal(maps, 3, 'first retry');
  t.mock.timers.tick(againIn(2, PACE.work)); await flush();
  assert.equal(maps, 4, 'second retry');
  assert.equal(keeper.url(), 'http://198.51.100.7:47812');
  assert.deepEqual(urls, ['http://198.51.100.7:47812', undefined, 'http://198.51.100.7:47812']);
  await keeper.stop();
});

test('a first try the router refuses is made again at the work pace, at most every 30 minutes, until it maps or the port is given up', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  const urls: Array<string | undefined> = [];
  let maps = 0;
  let refuse = 1;
  const map = async (port: number) => (++maps > refuse ? { url: `http://198.51.100.7:${port}`, via: 'nat-pmp' as const, lease: 3600, remove: async () => {} } : undefined);
  const keeper = new PortKeeper({ map }, (url) => urls.push(url));
  await keeper.start(47812);
  assert.deepEqual([maps, keeper.url(), urls], [1, undefined, []], 'refused right after the start');
  t.mock.timers.tick(againIn(1, PACE.work)); await flush();
  assert.deepEqual([maps, keeper.url(), urls], [2, 'http://198.51.100.7:47812', ['http://198.51.100.7:47812']], 'open a minute later, said once');
  await keeper.stop();

  maps = 0;
  refuse = Infinity;
  const none = new PortKeeper({ map }, (url) => urls.push(url));
  urls.length = 0;
  await none.start(1);
  for (const [index, minutes] of [1, 2, 4, 8, 16, 30, 30].entries()) {
    t.mock.timers.tick(minutes * 60_000 - 1); await flush();
    assert.equal(maps, index + 1, `not before ${minutes} min`);
    t.mock.timers.tick(1); await flush();
    assert.equal(maps, index + 2, `asked again after ${minutes} min`);
  }
  await none.stop();
  const asked = maps;
  t.mock.timers.tick(24 * 3_600_000); await flush();
  assert.equal(maps, asked, 'a port given up leaves no timer');
  assert.deepEqual(urls, [], 'and a router that never maps changes nothing');
});

test('a try that ends like the one before is only counted; a changed one is written again and says how many went by', async () => {
  const lines: unknown[] = [];
  const answering = router('198.51.100.7');
  let broken = false;
  const map = new PortMap({
    log: () => ({ ...silentLog, info: (_msg: string, data?: unknown) => { lines.push(data); } }),
    routes: async () => ['192.168.1.1'],
    udp: () => { if (broken) throw new Error('send EHOSTUNREACH 192.168.1.1'); return answering(); },
  });
  for (let i = 0; i < 3; i++) await map.map(47812);
  assert.deepEqual(lines, [{ step: 'router', from: 'system', count: 1 }, { step: 'nat-pmp', gateway: 1, result: 'mapped' }], 'three tries, written once');
  broken = true;
  await map.map(47812);
  assert.deepEqual(lines.slice(2), [{ step: 'router', from: 'system', count: 1, quiet: 2 }, { step: 'failed', result: 'error', error: 'Error' }], 'no error text, no address');
});

/** A UPnP router that says no to the outside ports in `taken`; `calls` hears each action with what it asked. */
function upnpRouter(taken: number[], calls: string[]) {
  const fetch = (async (url: string, init?: { headers?: Record<string, string>; body?: string }) => {
    if (!init?.headers) return new Response('<root><service><serviceType>urn:schemas-upnp-org:service:WANIPConnection:1</serviceType><controlURL>/ctl</controlURL></service></root>');
    const value = (name: string) => new RegExp(`<${name}>([^<]*)<`).exec(init.body ?? '')?.[1];
    const action = init.headers.SOAPAction.split('#')[1].replace('"', '');
    if (action === 'GetExternalIPAddress') return new Response('<NewExternalIPAddress>198.51.100.7</NewExternalIPAddress>');
    calls.push([action, value('NewProtocol'), value('NewExternalPort'), value('NewInternalPort'), value('NewPortMappingDescription'), value('NewLeaseDuration')].filter((part) => part !== undefined).join(' '));
    return new Response('<ok/>', { status: taken.includes(Number(value('NewExternalPort'))) ? 500 : 200 });
  }) as unknown as typeof globalThis.fetch;
  const udp = (): Socket => {
    const socket = new EventEmitter() as EventEmitter & { send: unknown; close: () => void; unref: () => void };
    socket.send = (_message: Buffer, port: number, _host: string, done: (error?: Error) => void) => { done(port === 5351 ? new Error('no NAT-PMP') : undefined); if (port === 1900) setImmediate(() => socket.emit('message', Buffer.from('HTTP/1.1 200 OK\r\nLOCATION: http://192.168.1.1:5000/desc.xml\r\n\r\n'))); };
    socket.close = () => undefined;
    socket.unref = () => undefined;
    return socket as unknown as Socket;
  };
  return { log: () => silentLog, routes: async () => ['192.168.1.1'], fetch, udp, interfaces: () => ({ wifi: [{ address: '192.168.1.37', netmask: '255.255.255.0', family: 'IPv4', internal: false } as never] }) };
}

test('the meeting relay\'s port: UDP by NAT-PMP and by UPnP, taken back as UDP too', async () => {
  const sent: Buffer[] = [];
  const pmp = await new PortMap({ log: () => silentLog, routes: async () => ['192.168.1.1'], udp: router('198.51.100.7', sent), lease: 600, protocol: 'UDP' }).map(47814);
  await pmp!.remove();
  assert.deepEqual(sent.filter((message) => message.length === 12).map((message) => [message[1], message.readUInt16BE(4), message.readUInt32BE(8)]), [[1, 47814, 600], [1, 47814, 0]]);
  assert.deepEqual(pmpAnswer(Buffer.from([0, 129, 0, 0, 0, 0, 0, 1, 0, 1, 0, 2, 0, 0, 2, 88])), { port: 2, lease: 600 });

  const calls: string[] = [];
  const upnp = await new PortMap({ ...upnpRouter([], calls), protocol: 'UDP', title: 'Autark meeting', lease: 600 }).map(47814);
  assert.equal(upnp?.url, 'http://198.51.100.7:47814');
  await upnp!.remove();
  assert.deepEqual(calls, ['AddPortMapping UDP 47814 47814 Autark meeting 600', 'DeletePortMapping UDP 47814']);
});

test('a second PC in the same home: the next outside port when it is allowed one, else nothing', async () => {
  const calls: string[] = [];
  const second = await new PortMap({ ...upnpRouter([47814, 47815], calls), protocol: 'UDP', spare: 3 }).map(47814);
  assert.equal(second?.url, 'http://198.51.100.7:47816');
  await second!.remove();
  assert.deepEqual(calls.map((call) => call.split(' ').slice(0, 4).join(' ')), ['AddPortMapping UDP 47814 47814', 'AddPortMapping UDP 47815 47814', 'AddPortMapping UDP 47816 47814', 'DeletePortMapping UDP 47816']);
  assert.equal(await new PortMap({ ...upnpRouter([47812], []) }).map(47812), undefined);
});

test('a renewal asks for the outside port it already has first; once taken back, a new start begins at the first one again', async () => {
  const taken = [47812];
  const calls: string[] = [];
  const map = peerPortMap(upnpRouter(taken, calls));
  const ports = () => calls.splice(0).map((call) => call.split(' ')).map(([action, , outside, inner]) => (action === 'AddPortMapping' ? [outside, inner].join(' > ') : 'removed ' + outside));
  const first = await map.map(47812);
  assert.equal(first?.url, 'http://198.51.100.7:47832', 'clear of 47815 and up, which the meeting relay asks for');
  assert.deepEqual(ports(), ['47812 > 47812', '47832 > 47812']);
  taken.length = 0; // the PC that held it is off
  assert.equal((await map.map(47812))?.url, first!.url, 'whoever knows the address keeps it');
  assert.deepEqual(ports(), ['47832 > 47812']);
  await first!.remove();
  assert.equal((await map.map(47812))?.url, 'http://198.51.100.7:47812');
  assert.deepEqual(ports(), ['removed 47832', '47812 > 47812']);
});

test('a router that does not answer in time is not asked for a spare port: it may have opened the first one all the same', async () => {
  const calls: string[] = [];
  const router = upnpRouter([], calls);
  let late = true;
  const fetch = (async (url: string, init?: { headers?: Record<string, string> }) => {
    const answer = await router.fetch(url, init as RequestInit);
    if (late && init?.headers?.SOAPAction.includes('AddPortMapping')) throw new DOMException('too late', 'TimeoutError');
    return answer;
  }) as unknown as typeof globalThis.fetch;
  const map = peerPortMap({ ...router, fetch });
  assert.equal(await map.map(47812), undefined);
  late = false;
  assert.equal((await map.map(47812))?.url, 'http://198.51.100.7:47812');
  assert.deepEqual(calls.map((call) => call.split(' ')[2]), ['47812', '47812'], 'no second opening that nobody would close');
});

test('a PC that gets another outside port takes back the one before too when it stops', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const calls: string[] = [];
  const taken: number[] = [];
  const keeper = new PortKeeper(peerPortMap(upnpRouter(taken, calls)), () => undefined);
  await keeper.start(47812);
  assert.equal(keeper.url(), 'http://198.51.100.7:47812');
  taken.push(47812); // the PC has another home address now: the router keeps this port for the old one
  t.mock.timers.tick(1_800_000);
  for (let i = 0; i < 50 && keeper.url() !== 'http://198.51.100.7:47832'; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(keeper.url(), 'http://198.51.100.7:47832');
  calls.length = 0;
  await keeper.stop();
  assert.deepEqual(calls.map((call) => call.split(' ').slice(0, 3).join(' ')).sort(), ['DeletePortMapping TCP 47812', 'DeletePortMapping TCP 47832']);
});

test('what the router still holds is removed although its last renewal got no answer: at a stop and at another port, not once its lease has ended', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  const calls: string[] = [];
  let answers = true;
  const map = async (port: number) => {
    calls.push(answers ? `map ${port}` : `no answer ${port}`);
    return answers ? { url: `http://198.51.100.7:${port}`, via: 'upnp' as const, lease: 3600, remove: async () => { calls.push(`remove ${port}`); } } : undefined;
  };
  const keeper = new PortKeeper({ map }, () => undefined);
  const missed = async (port: number) => {
    answers = true;
    await keeper.start(port);
    answers = false;
    t.mock.timers.tick(1_800_000); await flush();
    assert.equal(keeper.url(), undefined, 'not advertised after the missed renewal');
  };
  await missed(1);
  await keeper.stop();
  assert.deepEqual(calls.splice(0), ['map 1', 'no answer 1', 'remove 1'], 'half the lease was left');
  await missed(1);
  answers = true;
  await keeper.start(2);
  assert.deepEqual(calls.splice(0), ['map 1', 'no answer 1', 'remove 1', 'map 2'], 'the old port goes before the new one comes');
  await keeper.stop();
  calls.length = 0;
  await missed(1);
  t.mock.timers.tick(1_800_000); await flush();
  await keeper.stop();
  assert.ok(!calls.includes('remove 1'), 'after its lease the port may be another PC\'s');
});

test('a stop while the router is asked removes what that try opened; a start right after it maps only once that is gone', async () => {
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const calls: string[] = [];
  const urls: Array<string | undefined> = [];
  const answer: Array<() => void> = [];
  const map = (port: number) => new Promise<{ url: string; via: 'nat-pmp'; lease: number; remove: () => Promise<void> }>((resolve) => {
    calls.push(`map ${port}`);
    answer.push(() => resolve({ url: `http://198.51.100.7:${port}`, via: 'nat-pmp', lease: 3600, remove: async () => { await settle(); calls.push(`remove ${port}`); } }));
  });
  const keeper = new PortKeeper({ map }, (url) => urls.push(url));
  const first = keeper.start(1);
  await settle();
  const stopped = keeper.stop();
  const again = keeper.start(1);
  await settle();
  assert.deepEqual(calls, ['map 1'], 'one request at a time');
  answer[0]();
  await stopped;
  await settle();
  assert.deepEqual(calls, ['map 1', 'remove 1', 'map 1'], 'the old removal cannot close the new opening');
  answer[1]();
  await Promise.all([first, again]);
  assert.deepEqual(urls, ['http://198.51.100.7:1'], 'the ended try was never advertised');
  await keeper.stop();
  assert.equal(calls.at(-1), 'remove 1');
  const early = keeper.start(3);
  await keeper.stop();
  await early;
  assert.ok(!calls.includes('map 3'), 'a start that was stopped at once asks nobody');
});

test('a UPnP service found once is asked at once by every map that shares it; its no stands, its silence searches again', async () => {
  const actions: string[] = [];
  let searches = 0, mode: 'yes' | 'no' | 'silent' = 'yes';
  const fetch = (async (_url: string, init?: { headers?: Record<string, string> }) => {
    if (!init?.headers) return new Response('<root><service><serviceType>urn:schemas-upnp-org:service:WANIPConnection:1</serviceType><controlURL>/ctl</controlURL></service></root>');
    const action = init.headers.SOAPAction.split('#')[1].replace('"', '');
    actions.push(action);
    if (mode === 'silent') throw new Error('gone');
    if (action === 'AddPortMapping' && mode === 'no') return new Response('<errorCode>606</errorCode>', { status: 500 });
    return new Response('<NewExternalIPAddress>203.0.113.9</NewExternalIPAddress>');
  }) as unknown as typeof globalThis.fetch;
  const udp = (): Socket => {
    const socket = new EventEmitter() as EventEmitter & { send: unknown; close: () => void; unref: () => void };
    socket.send = (_message: Buffer, port: number, _host: string, done: (error?: Error) => void) => {
      done(port === 5351 ? new Error('no NAT-PMP') : undefined);
      if (port === 1900) { searches++; setImmediate(() => socket.emit('message', Buffer.from('HTTP/1.1 200 OK\r\nLOCATION: http://192.168.1.1:5000/desc.xml\r\n\r\n'))); }
    };
    socket.close = () => undefined;
    socket.unref = () => undefined;
    return socket as unknown as Socket;
  };
  const found: FoundRouter = {};
  const make = () => new PortMap({ log: () => silentLog, found, routes: async () => ['192.168.1.1'], udp, fetch, interfaces: () => ({ wifi: [{ address: '192.168.1.37', netmask: '255.255.255.0', family: 'IPv4', internal: false } as never] }) });
  const [peer, joining] = [make(), make()];
  assert.ok(await peer.map(47812));
  const first = searches;
  assert.ok(first > 0);
  assert.equal((await joining.map(5001))?.url, 'http://203.0.113.9:5001');
  assert.equal(searches, first, 'no second search');

  mode = 'no';
  actions.length = 0;
  assert.equal(await joining.map(5002), undefined);
  assert.deepEqual(actions, ['GetExternalIPAddress', 'AddPortMapping'], 'a refusal is not asked for twice');
  assert.equal(searches, first);
  mode = 'yes';
  assert.ok(await joining.map(5003));
  assert.ok(searches > first, 'the next try searches again');

  const second = searches;
  mode = 'silent';
  assert.equal(await joining.map(5004), undefined);
  assert.ok(searches > second, 'a service that is gone is searched for in the same try');
});
