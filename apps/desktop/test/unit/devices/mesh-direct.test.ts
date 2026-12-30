// Linked PCs can use an advertised socket or direct WebRTC after discovery. A live link stays
// with its calls; after it drops, retry uses the current routes. The meeting server carries no data.
// In-process sockets exercise the real mesh handshake and RPC, not actual ICE or a network.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { waysTo } from '../../../src/runtime/devices/reach.ts';
import type { DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { idOf, linkedBoth, linkedPair, nodes, settle, statusOf, until, waiting, type Node } from './mesh-nodes.ts';
import { socketPair } from './socket-pair.ts';

async function pair(t: TestContext) {
  const pair = await linkedPair({ connectOnPair: false });
  t.after(() => { pair.low.mesh.close(); pair.high.mesh.close(); });
  return pair;
}

function rtcBetween(from: Node, to: Node) {
  let tries = 0;
  let accepted: Promise<string | undefined> | undefined;
  from.mesh.setMeeting({
    rtc: async (target) => {
      assert.equal(target.fingerprint, to.identity.fingerprint);
      tries++;
      const [mine, theirs] = socketPair();
      accepted = to.mesh.accept(theirs, from.identity.fingerprint, 'rtc');
      void accepted.catch(() => undefined); // the test awaits this after connecting
      return mine;
    },
  });
  return { tries: () => tries, accepted: () => accepted };
}

const via = (node: Node, peer: Node) => node.mesh.list().find(({ id }) => id === idOf(peer))?.via;
const vias = (a: Node, b: Node) => [via(a, b), via(b, a)];
const bytes = (node: Node, peer: Node, way: 'direct' | 'rtc') => {
  const count = node.traffic.today().find(({ deviceId }) => deviceId === idOf(peer))?.ways[way];
  return (count?.in ?? 0) + (count?.out ?? 0);
};

test('a reachable advertised socket links both PCs without asking discovery for a route', async (t) => {
  const { low, high } = await pair(t);
  const rtc = rtcBetween(low, high);
  await low.mesh.connect(idOf(high));
  await until(() => linkedBoth(low, high));
  assert.deepEqual(vias(low, high), ['direct', 'direct']);
  assert.equal(rtc.tries(), 0);
});

test('after a direct socket drops, retry can link over direct WebRTC and counts RPC on that route', async (t) => {
  const { low, high } = await pair(t);
  const rtc = rtcBetween(low, high);
  const first = await low.mesh.connect(idOf(high));
  await until(() => linkedBoth(low, high));
  assert.deepEqual(vias(low, high), ['direct', 'direct']);
  high.down = true; // its advertised socket stops opening, but its WebRTC endpoint is still there
  first.channel.close();
  await until(() => !low.mesh.online(idOf(high)) && !high.mesh.online(idOf(low)));
  assert.equal(low.timers.count(), 1);
  low.timers.fire();
  await until(() => linkedBoth(low, high));
  assert.equal(await rtc.accepted(), idOf(low));
  assert.deepEqual(vias(low, high), ['rtc', 'rtc']);
  assert.equal(rtc.tries(), 1);
  assert.equal(low.timers.count() + high.timers.count(), 0);
  await settle();
  const paths = [[low, high], [high, low]] as const;
  const before = paths.map(([node, peer]) => [bytes(node, peer, 'direct'), bytes(node, peer, 'rtc')]);
  high.mesh.register('echo', async (params, from) => ({ params, from }));
  assert.deepEqual(await low.mesh.call(idOf(high), 'echo', { x: 1 }), { params: { x: 1 }, from: idOf(low) });
  paths.forEach(([node, peer], i) => {
    assert.equal(bytes(node, peer, 'direct'), before[i]![0]);
    assert.ok(bytes(node, peer, 'rtc') > before[i]![1]);
    assert.equal(node.traffic.today().find(({ deviceId }) => deviceId === idOf(peer))?.ways.tunnel, undefined);
  });
});

test('a new advertised address keeps live RTC calls and is used on the next dial', async (t) => {
  const { low, high } = await pair(t);
  high.down = true;
  const rtc = rtcBetween(low, high);
  const original = await low.mesh.connect(idOf(high));
  assert.equal(await rtc.accepted(), idOf(low));
  assert.deepEqual(vias(low, high), ['rtc', 'rtc']);

  const work = waiting(high, 'wait');
  const pending = low.mesh.call(idOf(high), 'wait', null);
  void pending.catch(() => undefined);
  await until(() => work.seen, 'the call on RTC');

  const address = 'http://100.64.0.2:47811'; // the peer's new tailnet address
  nodes.delete(high.address);
  nodes.set(address, high);
  high.down = false;
  high.mesh.updateSelf({ addresses: [address] });
  low.mesh.reconnect();
  await settle();
  assert.equal(await low.mesh.connect(idOf(high)), original);
  assert.deepEqual(vias(low, high), ['rtc', 'rtc']);
  assert.equal(low.timers.count() + high.timers.count(), 0);
  work.finish();
  assert.deepEqual(await pending, { ok: true });

  original.channel.close();
  await until(() => !low.mesh.online(idOf(high)) && !high.mesh.online(idOf(low)));
  low.timers.fire();
  await until(() => linkedBoth(low, high));
  assert.deepEqual(vias(low, high), ['direct', 'direct']);
  assert.equal(rtc.tries(), 1, 'a successful socket dial does not open a second RTC route');
  assert.equal(low.timers.count() + high.timers.count(), 0);
});

test('discovery without a direct route does not use a supplied legacy tunnel, and the next retry can connect', async (t) => {
  const { low, high } = await pair(t);
  high.down = true;
  let tunnelTries = 0;
  low.mesh.setMeeting({
    tunnel: async () => {
      tunnelTries++;
      const [mine, theirs] = socketPair();
      void high.mesh.accept(theirs, low.identity.fingerprint, 'tunnel').catch(() => undefined);
      return mine;
    },
  });
  await assert.rejects(low.mesh.connect(idOf(high)), /off or offline/);
  assert.equal(tunnelTries, 0);
  assert.equal(statusOf(low, high), 'offline');
  assert.equal(high.mesh.online(idOf(low)), false);
  assert.equal(low.timers.count(), 1);

  high.down = false;
  low.timers.fire();
  await until(() => linkedBoth(low, high));
  assert.deepEqual(vias(low, high), ['direct', 'direct']);
  assert.equal(tunnelTries, 0);
  assert.equal(low.timers.count() + high.timers.count(), 0);
});

test('failed direct routes report kinds and reasons, not addresses', async () => {
  const errors: Record<string, Error> = {
    'http://192.168.1.5:47811': Object.assign(new Error('connect EHOSTUNREACH 192.168.1.5:47811'), { code: 'EHOSTUNREACH' }),
    'http://203.0.113.7:47811': new Error('Opening handshake has timed out'),
    'http://[2001:db8::7]:47811': new Error('Unexpected server response: 421'),
    'https://desk.example.org': new Error('something about desk.example.org'),
  };
  const row = { addresses: Object.keys(errors), fingerprint: 'fp' } as DeviceRecord;
  const ways = waysTo(row, [], async (address) => { throw errors[address]; }, { rtc: async () => { throw new Error('no direct path (timeout)'); } });
  assert.equal(ways.dialed(), false);
  for (const open of ways.routes) await assert.rejects(open());
  assert.equal(ways.dialed(), true);
  assert.equal(ways.tried(false), 'home: EHOSTUNREACH, router: timeout, ipv6: http 421, name: failed, webrtc: timeout');

  const none = waysTo({ ...row, addresses: [] }, [], () => assert.fail('no address to dial'), undefined);
  for (const open of none.routes) await assert.rejects(open());
  assert.deepEqual([none.dialed(), none.tried(false)], [false, 'webrtc: not now']);
});
