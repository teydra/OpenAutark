// A leave or goodbye on the public relays (devices/rendezvous/courier-way.ts): the company is gone from the PC where it was left, our
// server answers nobody, and the others still hear it from the parcel that lies there.
// Owns: these assertions. Never: the way over the meeting server (leave-carried.test.ts), or removals (devices/gone-ways.test.ts).

import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { PARCEL_MS, dropParcel } from '../../../src/runtime/company/parcels.ts';
import { AppFinder } from '../../../src/runtime/devices/finding.ts';
import type { Courier } from '../../../src/runtime/devices/rendezvous/courier.ts';
import { silentLog } from '../devices/fakes.ts';
import { Air, companyOnRelays } from '../devices/ways-rig.ts';
import { MINUTE, Net } from '../link/find-net.ts';
import { settle, type Dev } from './rig.ts';
import { Stage, off, parcels, targets, type Pc } from './stage.ts';

const DAY = 24 * 60 * MINUTE;

class Relays {
  readonly net = new Net();
  readonly air = Object.assign(new Air(), { blocked: true });
  readonly stage: Stage;
  constructor(t: TestContext, stage: Stage) { this.stage = stage; t.after(() => this.net.stop()); }
  /** Another Autark on that PC carries; it finds others under the name `<PC> courier`. */
  courier(pc: Pc): Courier {
    const finding = new AppFinder({ on: () => true, open: () => this.net.finder(`${pc.dev.name} courier`), log: silentLog });
    return this.stage.courier(pc, () => pc.dev.clock.now(), { finding, timers: this.net.time.timers, socket: () => { throw new Error('our server is gone'); } });
  }
  on(dev: Dev): void { companyOnRelays(this.net, this.air, dev); }
  sent(name: string, from: number): number { return this.net.relays.flatMap((relay) => relay.sent).filter((one) => one.device === name && one.at >= from).length; }
}
const lists = (on: Dev, dev: Dev): boolean => { const entry = on.numbers.deviceByKey(dev.company.selfKey); return Boolean(entry && !entry.removedAt); };

/** Every text in it, also read as base64. */
function holds(value: unknown, secret: Buffer): boolean {
  if (typeof value === 'string') return [Buffer.from(value), Buffer.from(value, 'base64'), Buffer.from(value, 'base64url'), Buffer.from(value, 'hex')].some((bytes) => bytes.includes(secret));
  return typeof value === 'object' && value !== null && Object.values(value).some((one) => holds(one, secret));
}
const seedOf = (dev: Dev): Buffer => Buffer.from((dev.identity as unknown as { privateKey: { export(as: { format: 'jwk' }): { d: string } } }).privateKey.export({ format: 'jwk' }).d, 'base64url');

test('a leave reaches a PC that was off, after the company is gone from the PC where it was asked; the parcel holds no device key', async (t) => {
  const stage = await Stage.open(t), relays = new Relays(t, stage);
  const a = await stage.add('Alpha', 'http://10.0.0.1:47812'), b = await stage.add('Beta', 'http://10.0.0.2:47812', a);
  const [pa, pb] = [stage.pc(a), stage.pc(b)];
  off(b, a);
  await pa.leaving.leaveAll();
  assert.equal(pa.removed, 1);
  assert.deepEqual(targets(pa), [b.company.selfKey]);
  assert.equal(holds(parcels(pa), seedOf(a)), false);
  assert.equal(holds({ in: [seedOf(a).toString('base64url')] }, seedOf(a)), true, 'one that lay there would be found');

  relays.courier(pa);
  await relays.net.time.advance(65 * MINUTE);
  assert.equal(pb.removed, 0);
  relays.on(b);
  await relays.net.time.advance(MINUTE);
  await settle(30);
  assert.equal(pb.removed, 1, 'it knocked and was told');
  assert.deepEqual(parcels(pa), []);
  const from = relays.net.time.at + MINUTE;
  await relays.net.time.advance(2 * 60 * MINUTE);
  assert.equal(relays.sent('Alpha courier', from), 0, 'nothing is said after the confirmation');
  assert.equal(relays.air.opened.length, 0);
});

test('a PC that never heard of the one that left is shown who let that one in, and hears the leave', async (t) => {
  const stage = await Stage.open(t), relays = new Relays(t, stage);
  const a = await stage.add('Alpha', 'http://10.0.0.1:47812'), b = await stage.add('Beta', 'http://10.0.0.2:47812', a);
  off(b, a);
  const c = await stage.add('Gamma', 'http://10.0.0.3:47812', a);
  const [pa, pb, pc] = [stage.pc(a), stage.pc(b), stage.pc(c)];
  assert.equal(b.numbers.deviceByKey(c.company.selfKey), undefined);
  await pc.leaving.leaveAll();
  await settle(30);
  assert.ok(pa.removed === 1 && pc.removed === 1 && targets(pc).includes(b.company.selfKey));
  relays.on(b);
  relays.courier(pc); // Alpha's PC stays off
  await relays.net.time.advance(5 * MINUTE);
  await settle(30);
  assert.equal(pb.removed, 1);
  assert.equal(targets(pc).includes(b.company.selfKey), false);
});

test('the goodbye of one PC reaches another one that was off, which stays in the company', async (t) => {
  const stage = await Stage.open(t), relays = new Relays(t, stage);
  const a = await stage.add('Alpha', 'http://10.0.0.1:47812'), b = await stage.add('Beta', 'http://10.0.0.2:47812', a);
  const [pa, pb] = [stage.pc(a), stage.pc(b)];
  off(b, a);
  await pa.leaving.alone();
  a.off = true;
  assert.deepEqual(targets(pa), [b.company.selfKey]);
  relays.courier(pa);
  relays.on(b);
  await relays.net.time.advance(MINUTE);
  await settle(30);
  assert.equal(lists(b, a), false);
  assert.equal(pb.removed, 0);
  assert.deepEqual(parcels(pa), []);
});

test('to a PC that stays off it is said again, and no more once the parcel is taken back or its year is over', async (t) => {
  const stage = await Stage.open(t), relays = new Relays(t, stage), { time } = relays.net;
  const a = await stage.add('Alpha', 'http://10.0.0.1:47812'), b = await stage.add('Beta', 'http://10.0.0.2:47812', a);
  const pa = stage.pc(a);
  off(b, a);
  await pa.leaving.leaveAll();
  const says = async (ms: number): Promise<number> => { const from = time.at; await time.advance(ms); return relays.sent('Alpha courier', from); };
  relays.courier(pa);
  assert.ok(await says(MINUTE) > 0, 'at once');
  assert.equal(await says(20 * MINUTE), 0);
  assert.ok(await says(15 * MINUTE) > 0, 'about every 30 min');
  a.clock.advance(PARCEL_MS - DAY);
  assert.ok(await says(35 * MINUTE) > 0, 'also on the last day');
  a.clock.advance(DAY);
  await says(MINUTE);
  assert.equal(await says(2 * 60 * MINUTE), 0, 'the year is over');
  assert.deepEqual(parcels(pa), []);

  const c = await stage.add('Gamma', 'http://10.0.0.3:47812'), d = await stage.add('Delta', 'http://10.0.0.4:47812', c), pc = stage.pc(c);
  off(d, c);
  await pc.leaving.leaveAll();
  relays.courier(pc);
  await time.advance(MINUTE);
  dropParcel(pc.dir, parcels(pc)[0]!.leave);
  const from = time.at + MINUTE;
  await time.advance(2 * 60 * MINUTE);
  assert.equal(relays.sent('Gamma courier', from), 0, 'taken back');
});
