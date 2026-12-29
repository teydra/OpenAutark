// A removal on the public relays (company/gone-words.ts, rendezvous/gone-way.ts): no server between the PCs, and no direct link that
// could carry it either. Who was off hears it when it is back, the removed PC gets in nowhere and is told, and telling ends.
// Owns: these assertions. Never: what a removed PC does then (company/removed-pc.test.ts), or a leave (company/leave-relays.test.ts).

import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { MINUTE, Net } from '../link/find-net.ts';
import { World, settle, stopAll } from '../company/rig.ts';
import { company, join, level, makePc, type Pc } from '../company/pcs.ts';
import { GoneWords } from '../../../src/runtime/company/gone-words.ts';
import { removalsOf } from '../../../src/runtime/company/heard.ts';
import { KEEP_MS, type Removed } from '../../../src/runtime/company/removed.ts';
import { removedHere } from '../../../src/runtime/devices/removed-here.ts';
import { Air, onRelays, type Found } from './ways-rig.ts';

afterEach(stopAll);

const id = (pc: Pc): string => pc.dev.identity.deviceId;
const key = (pc: Pc): string => pc.dev.company.selfKey;
const lists = (on: Pc, pc: Pc): boolean => { const entry = on.dev.numbers.deviceByKey(key(pc)); return Boolean(entry && !entry.removedAt); };
const linked = (one: Pc, two: Pc): boolean => one.dev.mesh.online(id(two)) || two.dev.mesh.online(id(one));

const goneOf = ({ dev }: Pc): GoneWords => new GoneWords({
  company: dev.company, removed: (dev.company as typeof dev.company & { removed: Removed }).removed, db: dev.db, numbers: () => dev.numbers, clock: dev.clock,
});
/** As devices/connect.ts wires it. */
function relays(net: Net, air: Air, pc: Pc): Found {
  const { dev } = pc, gone = goneOf(pc);
  const found: Found = onRelays(net, air, dev, {
    gone, over: () => found.finding.look(), rows: () => dev.company.state.rows(),
    knows: (of) => of === dev.company.selfKey || Boolean(dev.numbers.deviceByKey(of)) || removalsOf(dev.db).some((one) => one.key === of),
  });
  found.ways.words = async (deviceId, word, answered) => { if (word.w === 'gone') await gone.read(dev.repo.get(deviceId)!.publicKey!, word, answered); };
  dev.company.onChange(() => found.finding.look());
  return found;
}
/** Nothing but the relays reaches any of them from here on: every link is cut and no new one opens. */
async function onlyRelays(...pcs: Pc[]): Promise<Air> {
  for (const { dev } of pcs) dev.off = true;
  for (const one of pcs) for (const two of pcs) if (one !== two && one.dev.mesh.online(id(two))) (await one.dev.mesh.connect(id(two))).channel.close();
  await settle(10);
  for (const one of pcs) for (const two of pcs) assert.ok(one === two || !linked(one, two));
  return Object.assign(new Air(), { blocked: true });
}
async function three(): Promise<{ a: Pc; b: Pc; c: Pc; world: World }> {
  const world = new World({ realNumbers: true }), { a, b } = await company(world);
  const c = await makePc(world, 'Gamma', 'http://10.0.0.3:47812');
  await join(c, a); // another PC of the CEO, so all three may link
  await level(a, b, c);
  assert.ok(lists(b, c) && lists(c, b));
  return { a, b, c, world };
}
const removes = async (by: Pc, pc: Pc): Promise<void> => { by.clock.advance(1000); by.dev.company.remove(key(pc)); await settle(30); };
const sent = (net: Net, name: string, from: number): number => net.relays.flatMap((relay) => relay.sent).filter((one) => one.device === name && one.at >= from).length;

test('a PC that was off while another one was removed hears it when it is back', async () => {
  const { a, b, c } = await three(), air = await onlyRelays(a, b, c), net = new Net();
  relays(net, air, a);
  await removes(a, c);
  await net.time.advance(5 * MINUTE);
  assert.ok(lists(b, c), 'it was off');
  relays(net, air, b);
  await net.time.advance(MINUTE);
  assert.equal(lists(b, c), false);
  assert.ok(removalsOf(b.dev.db).some((one) => one.key === key(c) && one.by === key(a)), 'with the signed removal, which it can show on');
  assert.equal(air.opened.length, 0);
  assert.ok(lists(a, b) && lists(b, a), 'the two stay in the company');
  net.stop();
});

test('a PC that only heard of a removal tells it on to one that was off, and nobody says it back', async () => {
  const { a, b, c, world } = await three(), d = await makePc(world, 'Delta', 'http://10.0.0.4:47812');
  await join(d, a);
  await level(a, b, c, d);
  const air = await onlyRelays(a, b, c, d), net = new Net(), first = relays(net, air, a);
  relays(net, air, b);
  await removes(a, c);
  await net.time.advance(MINUTE);
  first.ways.stop(); // the PC that removed it is not seen again
  first.finding.stop();
  relays(net, air, d);
  await net.time.advance(MINUTE);
  assert.equal(lists(d, c), false);
  assert.equal(goneOf(d).due(key(a)).length, 0, 'it is not said to the one that signed it');
  assert.equal(goneOf(d).due(key(b)).length, 0, 'nor to the one it came from');
  assert.equal(goneOf(b).due(key(d)).length, 0, 'which has its confirmation');
  net.stop();
});

test('the removed PC gets in at no PC that knows, and any of them tells it', async () => {
  const { a, b, c } = await three(), air = await onlyRelays(a, b, c), net = new Net();
  const first = relays(net, air, a);
  relays(net, air, b);
  await removes(a, c);
  await net.time.advance(MINUTE);
  assert.equal(lists(b, c), false);
  first.ways.stop(); // the PC that removed it is off now: the other one tells it
  first.finding.stop();
  air.blocked = false; // a link could open
  const back = relays(net, air, c);
  assert.equal(removedHere(c.dev.db), undefined);
  await net.time.advance(5 * MINUTE);
  assert.equal(removedHere(c.dev.db)?.by, key(a));
  assert.equal(air.opened.length, 0, 'nobody answered with an offer');
  assert.ok(!linked(a, c) && !linked(b, c));
  assert.equal(back.finding.open, false, 'it is off the relays once it has confirmed that');
  net.stop();
});

test('the removed PC is told without knocking, its confirmation arrives, and then nobody says it again', async () => {
  const { a, b } = await company(new World({ realNumbers: true })), air = await onlyRelays(a, b), net = new Net();
  relays(net, air, a);
  relays(net, air, b);
  await net.time.advance(MINUTE);
  await removes(a, b);
  await net.time.advance(MINUTE);
  assert.equal(removedHere(b.dev.db)?.by, key(a));
  const from = net.time.at;
  await net.time.advance(120 * MINUTE);
  assert.equal(sent(net, 'Alpha', from), 0);
  net.stop();
});

test('to a PC that stays off it is said about every 30 min, also after a restart, and for 30 days', async () => {
  const { a, b } = await company(new World({ realNumbers: true })), air = await onlyRelays(a, b), net = new Net();
  const before = relays(net, air, a);
  await removes(a, b);
  let from = net.time.at;
  await net.time.advance(2 * MINUTE);
  assert.ok(sent(net, 'Alpha', from) > 0, 'at once');
  from = net.time.at;
  await net.time.advance(20 * MINUTE);
  assert.equal(sent(net, 'Alpha', from), 0, 'then it rests');
  await net.time.advance(15 * MINUTE);
  assert.ok(sent(net, 'Alpha', from) > 0, 'and says it again');
  before.ways.stop();
  before.finding.stop();
  from = net.time.at;
  relays(net, air, a);
  await net.time.advance(2 * MINUTE);
  assert.ok(sent(net, 'Alpha', from) > 0, 'after a restart too');
  a.clock.advance(KEEP_MS);
  from = net.time.at;
  await net.time.advance(120 * MINUTE);
  assert.equal(sent(net, 'Alpha', from), 0, 'the limit');
  net.stop();
});
