// The meeting relay on a company PC is no way into its network (runtime/calls/relay/allocations.ts, turn.ts): a login of a
// running meeting reaches the other logins of that meeting and nothing else – no private, loopback, link-local,
// carrier-grade NAT, multicast or reserved address, in no IPv4 or IPv6 form, not this PC, not the router from outside, not
// a server on the internet, not another meeting. Each address is tried in the three ways TURN names one.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Relay } from '../../../../src/runtime/calls/relay/turn.ts';
import { TurnClient, carried } from './turn-client.ts';

const HOME = '84.150.20.30'; // the outside address of the router the relaying PC is behind

const NOBODY = '192.0.2.77'; // one of the addresses the relay gives its clients, but nobody in these tests has it

/** The relay gives each client one of only 762 addresses, and a permission names an address without its port. When two clients
 * share one, or one of them has NOBODY, the relay rightly answers 0 where these tests expect 403, so the draw is made again. */
function meeting(): ReturnType<typeof drawn> {
  for (let draw = 0; draw < 20; draw++) {
    const clients = drawn();
    if (new Set([NOBODY, ...[clients.a, clients.b, clients.c].map((client) => client.relayed!.ip)]).size === 4) return clients;
  }
  throw new Error('20 draws, and never three addresses of their own: the relay no longer draws them by chance');
}

function drawn() {
  let now = 1_800_000_000_000;
  const relay = new Relay({ now: () => now });
  relay.hold('meeting one', [{ name: 'guest-a', word: 'word-a' }, { name: 'guest-b', word: 'word-b' }]);
  relay.hold('meeting two', [{ name: 'guest-c', word: 'word-c' }]);
  const a = new TurnClient(relay, 'guest-a', 'word-a', { address: '93.200.1.1', port: 50001 });
  const b = new TurnClient(relay, 'guest-b', 'word-b', { address: HOME, port: 50002 }); // behind the same router as the PC
  const c = new TurnClient(relay, 'guest-c', 'word-c', { address: '93.200.3.3', port: 50003 });
  for (const client of [a, b, c]) { assert.equal(client.allocate(), 0); client.take(); }
  return { relay, a, b, c, pass: (ms: number) => { now += ms; } };
}

const FORBIDDEN4: Record<string, string> = {
  'this network': '0.0.0.0',
  'private 10/8': '10.0.0.1',
  'private 172.16/12, first': '172.16.0.1',
  'private 172.16/12, last': '172.31.255.254',
  'private 192.168/16: the router settings page': '192.168.178.1',
  'private 192.168/16: the PC itself': '192.168.178.20',
  'carrier-grade NAT, also Tailscale': '100.64.0.1',
  'carrier-grade NAT, last': '100.127.255.254',
  loopback: '127.0.0.1',
  'loopback, another': '127.8.8.8',
  'link-local': '169.254.10.10',
  'link-local: a cloud machine\'s metadata': '169.254.169.254',
  'IETF protocol assignments': '192.0.0.1',
  '6to4 relay anycast': '192.88.99.1',
  'benchmarking 198.18/15': '198.18.0.1',
  'documentation, the relay\'s own names, nobody there': NOBODY,
  multicast: '224.0.0.251',
  'multicast: device discovery': '239.255.255.250',
  reserved: '240.0.0.1',
  broadcast: '255.255.255.255',
  'the router\'s outside address, which would come back in': HOME,
  'the client\'s own address': '93.200.1.1',
  'a server on the internet': '9.9.9.9',
};

const FORBIDDEN6: Record<string, string> = {
  unspecified: '::',
  loopback: '::1',
  'link-local': 'fe80::1',
  'site-local': 'fec0::1',
  'unique local fc00::/8': 'fc00::1',
  'unique local fd00::/8: a router\'s home prefix': 'fd00::3ea6:2fff:fe11:2233',
  multicast: 'ff02::1',
  'mapped 192.168.178.1': '::ffff:c0a8:b201',
  'mapped 127.0.0.1': '::ffff:7f00:1',
  'compatible 192.168.178.1': '::c0a8:b201',
  '6to4 of 192.168.178.1': '2002:c0a8:b201::1',
  'NAT64 of 192.168.178.1': '64:ff9b::c0a8:b201',
  'local NAT64 of 192.168.178.1': '64:ff9b:1::c0a8:b201',
  'Teredo': '2001:0:4136:e378:8000:63bf:3f57:4dfe',
  documentation: '2001:db8::1',
  discard: '100::1',
  'a global address: the PC\'s own': '2003:e1:1:2::20',
};

for (const [family, list, code] of [['IPv4', FORBIDDEN4, 403], ['IPv6', FORBIDDEN6, 443]] as const) {
  for (const [what, ip] of Object.entries(list)) {
    test(`${family} ${ip} (${what}) is out of reach`, () => {
      const { relay, a, b, c } = meeting();
      assert.equal(a.permit(ip), code, 'permission');
      assert.equal(a.permit(b.relayed!.ip, ip), code, 'permission beside a good one');
      for (const port of [80, 443, 47811, 50002]) assert.equal(a.bind(0x4001, ip, port), code, `channel to port ${port}`);
      for (const port of [80, 50001, 50002]) { a.indicate(ip, port, Buffer.from('GET / HTTP/1.0\r\n\r\n')); a.channel(0x4001, Buffer.from('GET /')); }
      assert.deepEqual([a, b, c].map((client) => client.take().length), [0, 0, 0], 'nobody hears of it');
      assert.equal(relay.use().packets, 0);
    });
  }
}

test('two behind the same relay reach each other: relay to relay, with indications and with channels', () => {
  const { a, b, relay } = meeting();
  assert.equal(a.permit(b.relayed!.ip), 0);
  a.indicate(b.relayed!.ip, b.relayed!.port, Buffer.from('early'));
  assert.equal(b.take().length, 0, 'b has not said yet that it takes packets from a');
  assert.equal(b.permit(a.relayed!.ip), 0);
  a.indicate(b.relayed!.ip, b.relayed!.port, Buffer.from('hello'));
  assert.deepEqual(b.take().map(carried), [{ data: 'hello', from: `${a.relayed!.ip}:${a.relayed!.port}` }]);
  assert.equal(b.bind(0x4005, a.relayed!.ip, a.relayed!.port), 0);
  assert.equal(b.channel(0x4005, Buffer.from('picture')), true);
  assert.deepEqual(a.take().map(carried), [{ data: 'picture', from: `${b.relayed!.ip}:${b.relayed!.port}` }]);
  a.indicate(b.relayed!.ip, b.relayed!.port, Buffer.from('sound'));
  assert.deepEqual(b.take().map(carried), [{ data: 'sound', from: '#4005' }]);
  assert.equal(relay.use().packets, 3);
});

test('a name of the same meeting with another port is nobody', () => {
  const { a, b } = meeting();
  assert.equal(b.permit(a.relayed!.ip), 0);
  assert.equal(a.permit(b.relayed!.ip), 0);
  const port = b.relayed!.port === 5000 ? 5001 : 5000;
  a.indicate(b.relayed!.ip, port, Buffer.from('x'));
  assert.equal(a.bind(0x4001, b.relayed!.ip, port), 403);
  assert.equal(b.take().length, 0);
});

test('its own name is nobody either: a packet cannot go in circles', () => {
  const { a, relay } = meeting();
  assert.equal(a.permit(a.relayed!.ip), 403);
  assert.equal(a.bind(0x4001, a.relayed!.ip, a.relayed!.port), 403);
  assert.equal(relay.use().packets, 0);
});

test('another meeting at the same relay is out of reach, although its name is known', () => {
  const { a, c, relay } = meeting();
  assert.equal(a.permit(c.relayed!.ip), 403);
  assert.equal(c.permit(a.relayed!.ip), 403);
  assert.equal(a.bind(0x4001, c.relayed!.ip, c.relayed!.port), 403);
  a.indicate(c.relayed!.ip, c.relayed!.port, Buffer.from('x'));
  assert.equal(c.take().length, 0);
  assert.equal(relay.use().packets, 0);
});

test('whoever was put out reaches nobody from that moment, and nobody reaches him', () => {
  const { relay, a, b } = meeting();
  assert.equal(a.bind(0x4001, b.relayed!.ip, b.relayed!.port), 0);
  assert.equal(b.bind(0x4001, a.relayed!.ip, a.relayed!.port), 0);
  a.channel(0x4001, Buffer.from('before'));
  assert.equal(b.take().length, 1);
  relay.hold('meeting one', [{ name: 'guest-b', word: 'word-b' }]);
  assert.equal(a.channel(0x4001, Buffer.from('after')), false);
  b.channel(0x4001, Buffer.from('after'));
  assert.deepEqual([a.take().length, b.take().length], [0, 0]);
  assert.equal(a.allocate(), 401, 'his login is no login any more');
  assert.equal(b.refresh(), 0, 'the other one stays');
});

test('an hour after the meeting its login gets nothing', () => {
  const { relay, a, b, pass } = meeting();
  relay.hold('meeting one', []);
  assert.deepEqual([relay.use().meetings, relay.use().logins, relay.use().allocations], [1, 1, 1]);
  pass(3_600_000);
  a.nonce = '';
  assert.equal(a.allocate(), 401);
  assert.equal(b.refresh(), 438, 'and an old nonce is stale');
  assert.equal(relay.use().logins, 1);
});
