// A new device joins from a network whose outside port changes with every destination (devices/rendezvous/join-door.ts):
// two real werift ends on this PC's own addresses, with a home router in front of the answering one that lets in only
// who was sent to before, or whoever comes to a port it was asked to open. The offer names ports nobody sends from, as
// STUN saw them on such a network. No real router is asked.
// Owns: these assertions only.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import net from 'node:net';
import os from 'node:os';
import { PcRtc } from '../../../src/runtime/devices/rendezvous/pc-rtc.ts';
import { JoinDoors, type OpenJoinDoor } from '../../../src/runtime/devices/rendezvous/join-door.ts';
import type { RtcSocket } from '../../../src/runtime/devices/rendezvous/rtc-socket.ts';
import type { Mapped } from '../../../src/runtime/http/portmap.ts';
import { silentLog } from '../../unit/devices/fakes.ts';

const OUTSIDE = '203.0.113.9';
const TRY_MS = 6_000;
const portsIn = (sdp: string) => [...sdp.matchAll(/^a=candidate:\S+ \d+ udp \d+ \S+ (\d+) typ host/gim)].map((found) => Number(found[1]));

async function bound(t: TestContext, host: string): Promise<dgram.Socket> {
  const socket = dgram.createSocket('udp4');
  await new Promise<void>((resolve) => { socket.bind(0, host, resolve); });
  t.after(() => socket.close());
  return socket;
}

/** Answers every STUN request with OUTSIDE and a port of its own. */
async function stunServer(t: TestContext): Promise<string> {
  const host = Object.values(os.networkInterfaces()).flat().map((each) => each!.address).find((address) => net.isIPv4(address) && !address.startsWith('127.'))!;
  const socket = await bound(t, host);
  socket.on('message', (request, from) => {
    if (request.length < 20 || request.readUInt16BE(0) !== 0x0001) return;
    const mapped = Buffer.alloc(12);
    mapped.writeUInt16BE(0x0020, 0); // XOR-MAPPED-ADDRESS
    mapped.writeUInt16BE(8, 2);
    mapped[5] = 0x01;
    mapped.writeUInt16BE(40000 ^ 0x2112, 6);
    mapped.writeUInt32BE((Buffer.from(OUTSIDE.split('.').map(Number)).readUInt32BE(0) ^ 0x2112a442) >>> 0, 8);
    const header = Buffer.alloc(20);
    header.writeUInt16BE(0x0101, 0);
    header.writeUInt16BE(mapped.length, 2);
    request.copy(header, 4, 4, 20);
    socket.send(Buffer.concat([header, mapped]), from.port, from.address);
  });
  return `stun:${host}:${socket.address().port}`;
}

/** The home router: which ports of this PC lie behind it, which of them it keeps open, and what it dropped. */
function homeRouter(t: TestContext) {
  const behind = new Set<number>(), open = new Set<number>(), asked: number[] = [];
  const sentTo = new Map<number, Set<string>>();
  let dropped = 0;
  const proto = dgram.Socket.prototype;
  const { send, emit } = proto;
  const portOf = (socket: dgram.Socket) => { try { return socket.address().port; } catch { return 0; } };
  proto.send = function (this: dgram.Socket, ...args: unknown[]) {
    const port = portOf(this), to = args.slice(1).find((arg) => typeof arg === 'number' && arg >= 1024);
    sentTo.set(port, (sentTo.get(port) ?? new Set()).add(String(to)));
    return (send as (...all: unknown[]) => void).apply(this, args);
  } as typeof proto.send;
  proto.emit = function (this: dgram.Socket, event: string, ...args: unknown[]) {
    if (event === 'message') {
      const port = portOf(this);
      if (behind.has(port) && !open.has(port) && !sentTo.get(port)?.has(String((args[1] as dgram.RemoteInfo).port))) { dropped++; return true; }
    }
    return (emit as (...all: unknown[]) => boolean).call(this, event, ...args);
  } as typeof proto.emit;
  t.after(() => { proto.send = send; proto.emit = emit; });
  const map = async (port: number): Promise<Mapped> => {
    asked.push(port);
    open.add(port);
    return { url: `http://${OUTSIDE}:50000`, via: 'nat-pmp', lease: 120, remove: async () => { open.delete(port); } };
  };
  return { behind, open, asked, map, dropped: () => dropped };
}

async function join(t: TestContext, stun: string, router: ReturnType<typeof homeRouter>, door?: OpenJoinDoor) {
  const phone = new PcRtc({ log: silentLog, stun: () => [], dialMs: TRY_MS });
  const pc = new PcRtc({ log: silentLog, stun: () => [stun], dialMs: TRY_MS });
  t.after(() => { phone.stop(); pc.stop(); });
  const nobody = await bound(t, '0.0.0.0'); // the port STUN saw: what is sent there reaches nobody
  let told = '';
  const accepted: RtcSocket[] = [];
  const socket = await phone.dial((offer) => new Promise((resolve, reject) => {
    pc.answer('a-new-phone', {
      sdp: offer.replace(/^(a=candidate:\S+ \d+ udp \d+ \S+) \d+ /gim, `$1 ${nobody.address().port} `),
      accept: (each) => { accepted.push(each); },
      reply: (answer) => {
        if (!answer) { reject(new Error('no answer')); return true; }
        told = answer;
        for (const port of portsIn(answer)) router.behind.add(port);
        resolve(answer);
        return true;
      },
      door,
    });
  })).catch(() => undefined);
  return { socket, told, accepted };
}

const until = async (done: () => boolean) => { for (let i = 0; i < 100 && !done(); i++) await new Promise((resolve) => { setTimeout(resolve, 20); }); };

test('a join from a network with changing ports gets in through a router port that is open for this try only', async (t) => {
  const stun = await stunServer(t), router = homeRouter(t);
  const without = await join(t, stun, router);
  assert.equal(without.socket, undefined, 'as it was: the router drops what comes from a port nobody sent to');
  assert.ok(router.dropped() > 0);

  const doors = new JoinDoors({ log: silentLog, on: () => true, map: { map: router.map } });
  const { socket, told, accepted } = await join(t, stun, router, doors.open);
  assert.ok(socket, 'in');
  assert.equal(accepted.length, 1);
  assert.equal(router.asked.length, 1, 'one port for one try');
  assert.ok(portsIn(told).includes(router.asked[0]), "the try's own port");
  assert.match(told, new RegExp(`^a=candidate:\\S+ 1 udp \\d+ ${OUTSIDE.replaceAll('.', '\\.')} 50000 typ srflx`, 'm'), "the phone is told the router's port");
  assert.equal(router.open.size, 1, 'open while the channel stands');
  accepted[0].close();
  await until(() => !router.open.size);
  assert.equal(router.open.size, 0, 'closed with it');
});

test('a try that does not get in leaves no port open', async (t) => {
  const stun = await stunServer(t), router = homeRouter(t);
  const doors = new JoinDoors({ log: silentLog, on: () => true, map: { map: router.map } });
  const pc = new PcRtc({ log: silentLog, stun: () => [stun], dialMs: 1_000 });
  t.after(() => pc.stop());
  const dead = new PcRtc({ log: silentLog, stun: () => [], dialMs: 1_000 });
  let open = 0;
  await assert.rejects(dead.dial((offer) => new Promise((_, reject) => {
    pc.answer('a-phone-that-left', { sdp: offer, accept: () => undefined, door: doors.open, reply: () => { open = router.open.size; reject(new Error('gone')); return true; } });
  })));
  assert.equal(open, 1, 'open while it tries');
  await until(() => !router.open.size);
  assert.equal(router.open.size, 0);
});
