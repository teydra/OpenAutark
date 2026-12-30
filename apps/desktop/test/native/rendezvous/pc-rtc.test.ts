// Direct data channel with local introductions and the real pinned handshake.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import { acceptSecure, connectSecure, type SocketLike } from '../../../src/runtime/devices/channel.ts';
import { introduce } from './introduce.ts';
import { PcRtc } from '../../../src/runtime/devices/rendezvous/pc-rtc.ts';
import { systemClock } from '../../../src/runtime/system/clock.ts';
import { fakeHost, memoryDb, silentLog } from '../../unit/devices/fakes.ts';

const identity = (name: string) => DeviceIdentity.load({ db: memoryDb(), host: fakeHost(), clock: systemClock, name });
const ends: PcRtc[] = [];
afterEach(() => { for (const end of ends.splice(0)) end.stop(); });

test('two PCs agree on a direct path with one introduction; the handshake and the data run on the data channel', async () => {
  const [a, b] = await Promise.all([identity('Desk'), identity('Laptop')]);
  let accepted: Promise<unknown> | undefined;
  const bEnd = new PcRtc({ log: silentLog, stun: () => [] });
  const sig = introduce(bEnd, a.fingerprint, (socket, fp) => (accepted = acceptSecure(socket, b, (pub) => (fp === a.fingerprint && Buffer.compare(pub, a.publicKey) === 0 ? a.deviceId : undefined)).then((channel) => { (socket as { trusted?: () => void }).trusted?.(); return channel; })));
  const aEnd = new PcRtc({ log: silentLog, stun: () => [] });
  ends.push(aEnd, bEnd);

  const socket = await aEnd.dial(sig.open);
  const channelA = await connectSecure(socket, a, b.fingerprint);
  (socket as { trusted?: () => void }).trusted?.();
  const channelB = await accepted as Awaited<ReturnType<typeof acceptSecure>>;
  const big = 'x'.repeat(1024 * 1024);
  const got = new Promise<string>((resolve) => channelB.onMessage((message) => resolve((message as { big: string }).big)));
  channelA.send({ big });
  assert.equal((await got).length, big.length, '1 MiB over the data channel, past the pre-handshake cap');
  const back = new Promise<unknown>((resolve) => channelA.onMessage(resolve));
  channelB.send({ ok: true });
  assert.deepEqual(await back, { ok: true });
  assert.equal(sig.offers.length, 1);
  assert.ok(sig.offers[0].sdp.length < 16 * 1024);
  channelA.close();
  channelB.close();
});

test('RTC off or missing: no path; cancellation never waits for a silent server', async () => {
  const a = new PcRtc({ log: silentLog, stun: () => [] });
  const b = new PcRtc({ log: silentLog, stun: () => undefined });
  ends.push(a, b);
  await assert.rejects(a.dial(introduce(b, 'other').open), /no direct path/);
  await assert.rejects(a.dial(introduce().open), /closed/);
  const controller = new AbortController();
  await assert.rejects(a.dial(() => { controller.abort(); return new Promise(() => {}); }, controller.signal), /cancelled/);
});

test('a handshake with another key on the data channel ends that way', async () => {
  const [a, b, stranger] = await Promise.all([identity('Desk'), identity('Laptop'), identity('Stranger')]);
  let refused: Promise<unknown> | undefined;
  const bEnd = new PcRtc({ log: silentLog, stun: () => [] });
  const sig = introduce(bEnd, a.fingerprint, (socket, fp) => (refused = acceptSecure(socket, b, (pub) => (fp === a.fingerprint && Buffer.compare(pub, a.publicKey) === 0 ? a.deviceId : undefined)).catch((error: unknown) => { socket.close(4003); throw error; })));
  const aEnd = new PcRtc({ log: silentLog, stun: () => [] });
  const socket = await aEnd.dial(sig.open);
  await assert.rejects(connectSecure(socket, stranger, b.fingerprint));
  await assert.rejects(refused!);
});

test('among listed devices only the tries are limited: links that stand take no place', async () => {
  const a = new PcRtc({ log: silentLog, stun: () => [], listed: 1 }), b = new PcRtc({ log: silentLog, stun: () => [], listed: 1 });
  ends.push(a, b);
  for (let n = 0; n < 3; n++) {
    let there = (): void => undefined;
    const accepted = new Promise<void>((resolve) => { there = resolve; });
    await a.dial(introduce(b, 'other', async () => there()).open);
    await accepted;
  }
  const stop = new AbortController(), silent = a.dial(() => new Promise(() => {}), stop.signal);
  await assert.rejects(a.dial(introduce(b, 'other').open), /unavailable|cancelled/);
  stop.abort();
  await assert.rejects(silent, /cancelled/);
});
