// 2.1.83, review of PR 903: a member's PC whose own change of its row (a rename) has the higher logical time still ends on
// the security a CEO set for it, and so does the CEO's devices list – the CEO's word is final and nothing goes back and
// forth for ever. The sync runs for real between the two devices (sync-net.ts: DeviceSync, versions, access.ts, apply.ts,
// kinds/numbers.ts); the numbers islands are FakeNumbers.
// 3.1.25: the same when its person turned "Agents may work on this device" there; that switch is theirs and reaches the CEO's list.
// Its follow-up: a switch 0.3.75 refused reaches the list by itself after the update, and between two CEO's PCs the
// security set last stays, also when one of them was away and hears of the row through the other.
// Owns: these assertions only. Never: a real network or settings file.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { link, makePc, Net, settle, unitCalls, type Pc } from './sync-net.ts';
import { POSITION_NS, PULL_METHOD } from '../../../src/runtime/devices/sync/pull.ts';
import type { Wire } from '../../../src/runtime/devices/sync/kinds/kind.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { securityDefaults, type PcSecurity } from '../../../src/shared/model/security-settings.ts';

const { pcUse: _pcUse, ...defaults } = securityDefaults('secure');
/** What Lukas's PC said of itself once, while its row held none (security/pc-security.ts). */
const SAID: PcSecurity = { ...defaults, mode: 'secure' };
/** What the CEO set for it later on their own PC (devices.setSecurity). */
const WORD: PcSecurity = { ...defaults, mode: 'trust' };

/** A CEO's PC and Lukas's PC, which joined as a member and said its section once – both hold it. */
async function company(): Promise<{ net: Net; ceo: Pc; lukas: Pc; n: number }> {
  const net = new Net();
  const ceo = makePc(net, 'dev_ceo');
  const lukas = makePc(net, 'dev_lukas');
  link(ceo, lukas, 'per_lukas');
  await settle();
  const n = lukas.device.n;
  lukas.numbers.setSecurity(n, SAID);
  await settle();
  assert.deepEqual(ceo.numbers.device(n)!.security, SAID, 'its first word reached the CEO\'s devices list');
  return { net, ceo, lukas, n };
}

/** Lukas's PC renames itself `times` times while it is away: each change is a newer logical time on its side. */
async function renamesAway(lukas: Pc, n: number, times: number): Promise<string> {
  let name = '';
  for (let i = 1; i <= times; i++) {
    name = `DESKTOP-LUKAS-${i}`;
    lukas.numbers.put({ list: 'devices', entry: { ...lukas.numbers.device(n)!, name } });
    await settle();
  }
  return name;
}

/** Lukas turns "Agents may work on this device" off, on and off again on his PC while it is away. */
async function switchesAway(lukas: Pc, n: number): Promise<void> {
  for (const off of [true, false, true]) { lukas.numbers.setCommOnly(n, off); await settle(); }
}

for (const first of ['ceo', 'lukas'] as const) {
  test(`3.1.25: a member's PC whose person turned agents off there before the CEO's security arrived ends on both (${first === 'ceo' ? 'the CEO\'s PC' : 'Lukas\'s PC'} pulls first)`, async () => {
    const { net, ceo, lukas, n } = await company();
    net.part(ceo, lukas);
    ceo.numbers.setSecurity(n, WORD);
    await switchesAway(lukas, n);
    const line = (pc: Pc) => { const { l, at, by, h } = pc.sync.core.feed.get('devices', String(n))!; return { l, at, by, h }; };
    assert.ok(line(lukas).l > line(ceo).l, 'its own change is the newer one by logical time');

    net.together(ceo, lukas);
    const [a, b] = first === 'ceo' ? [ceo, lukas] : [lukas, ceo];
    await a.sync.catchUp(b.id);
    await b.sync.catchUp(a.id);
    await settle();

    for (const pc of [ceo, lukas]) {
      assert.deepEqual(pc.numbers.device(n)!.security, WORD, `${pc.id}: the CEO's security, without another change by the CEO`);
      assert.equal(pc.numbers.device(n)!.commOnly, true, `${pc.id}: agents stay off, as the person there set it`);
    }
    assert.deepEqual(line(lukas), line(ceo), 'both hold the same version of the row: nothing more travels');
    const calls = net.calls.length;
    await ceo.sync.catchUp(lukas.id);
    await lukas.sync.catchUp(ceo.id);
    assert.deepEqual(unitCalls({ calls: net.calls.slice(calls) } as Net, 'devices'), [], 'no loop: a further round brings no devices row');
  });
}

test('3.1.25: a member\'s own agents switch reaches the CEO\'s list, and a later word of the CEO on the security leaves it as it is', async () => {
  const { ceo, lukas, n } = await company();
  lukas.numbers.setCommOnly(n, true);
  await settle();
  assert.equal(ceo.numbers.device(n)!.commOnly, true, 'the CEO\'s PC knows that agents are off there');
  ceo.numbers.setSecurity(n, WORD);
  await settle();
  assert.deepEqual(lukas.numbers.device(n)!.security, WORD);
  assert.equal(lukas.numbers.device(n)!.commOnly, true, 'the CEO\'s row does not turn agents on again on Lukas\'s PC');
  lukas.numbers.setCommOnly(n, false);
  await settle();
  assert.equal(ceo.numbers.device(n)!.commOnly, false, 'and his "on" reaches the CEO\'s list too');
});

test('3.1.25: nothing else of its row changes by a member\'s PC, also not together with the switch', async () => {
  const { ceo, lukas, n } = await company();
  const before = ceo.numbers.device(n)!;
  lukas.numbers.put({ list: 'devices', entry: { ...lukas.numbers.device(n)!, commOnly: true, addedBy: 7 } });
  await settle();
  assert.deepEqual(ceo.numbers.device(n), before, 'the row is refused whole');
});

for (const first of ['ceo', 'lukas'] as const) {
  test(`2.1.83 review: a member's PC that renamed itself with a higher logical time still ends on the CEO's security (${first === 'ceo' ? 'the CEO\'s PC' : 'Lukas\'s PC'} pulls first)`, async () => {
    const { net, ceo, lukas, n } = await company();
    net.part(ceo, lukas);
    ceo.numbers.setSecurity(n, WORD); // devices.setSecurity on the CEO's PC while Lukas's PC is away
    const name = await renamesAway(lukas, n, 3);
    const line = (pc: Pc) => { const { l, at, by, h } = pc.sync.core.feed.get('devices', String(n))!; return { l, at, by, h }; }; // seq is each device's own
    assert.ok(line(lukas).l > line(ceo).l, 'its own change is the newer one by logical time');

    net.together(ceo, lukas);
    const [a, b] = first === 'ceo' ? [ceo, lukas] : [lukas, ceo];
    await a.sync.catchUp(b.id);
    await b.sync.catchUp(a.id);
    await settle();

    assert.equal(ceo.numbers.device(n)!.name, name, 'the CEO\'s list takes its rename');
    assert.deepEqual(ceo.numbers.device(n)!.security, WORD, 'and keeps the CEO\'s security');
    assert.deepEqual(lukas.numbers.device(n)!.security, WORD, 'Lukas\'s PC ends on the CEO\'s security (pc-security.ts takes it into its settings)');
    assert.equal(lukas.numbers.device(n)!.name, name, 'and keeps its name');
    assert.deepEqual(line(lukas), line(ceo), 'both hold the same version of the row: nothing more travels');

    const calls = net.calls.length;
    await ceo.sync.catchUp(lukas.id);
    await lukas.sync.catchUp(ceo.id);
    assert.deepEqual(unitCalls({ calls: net.calls.slice(calls) } as Net, 'devices'), [], 'no loop: a further round brings no devices row');
  });
}

test('2.1.83 review: a member\'s PC that changes its own security after its first word ends on the CEO\'s again', async () => {
  const { ceo, lukas, n } = await company();
  ceo.numbers.setSecurity(n, WORD);
  await settle();
  assert.deepEqual(lukas.numbers.device(n)!.security, WORD, 'the CEO\'s word reached Lukas\'s PC');
  lukas.numbers.setSecurity(n, { ...WORD, mode: 'secure' }); // its own row written by itself (an older app, a hand edit)
  await settle();
  assert.deepEqual(ceo.numbers.device(n)!.security, WORD, 'the CEO\'s list keeps the CEO\'s word');
  assert.deepEqual(lukas.numbers.device(n)!.security, WORD, 'and it goes back to Lukas\'s PC');
});

test('2.1.83 review: while the line held for a member\'s PC is its own, a different security from it is not taken', async () => {
  const { ceo, lukas, n } = await company();
  lukas.numbers.setSecurity(n, WORD); // after its first word: not its to say, and no CEO's device said anything yet
  await settle();
  assert.deepEqual(ceo.numbers.device(n)!.security, SAID, 'the CEO\'s list keeps what it held');
});

const { pcUse: _trustUse, ...trusting } = securityDefaults('trust');
/** What a CEO set after WORD. */
const LATER: PcSecurity = { ...trusting, mode: 'trust' };

/** The version of row `n` in a device's list, without its place there (`seq` is each device's own). */
const versionAt = (pc: Pc, n: number) => { const { l, at, by, h } = pc.sync.core.feed.get('devices', String(n))!; return { l, at, by, h }; };

/** devices.setSecurity on a CEO's PC (security/pc-security.ts): the section with the time it was set. */
function ceoSets(pc: Pc, n: number, security: PcSecurity): void {
  pc.h.clock.set(pc.h.clock.now() + 60_000);
  pc.numbers.setSecurity(n, security, pc.h.clock.now());
}

/** All hold the same version of the row, and a further round of everyone with everyone brings no devices row. */
async function atRest(net: Net, pcs: Pc[], n: number): Promise<void> {
  for (const pc of pcs) assert.deepEqual(versionAt(pc, n), versionAt(pcs[0]!, n), `${pc.id}: the same version of the row as everywhere`);
  const calls = net.calls.length;
  for (const pc of pcs) for (const other of pcs) if (other !== pc) await pc.sync.catchUp(other.id);
  assert.deepEqual(unitCalls({ calls: net.calls.slice(calls) } as Net, 'devices'), [], 'no loop: a further round brings no devices row');
}

/** `ceo` runs 0.3.75: it refuses the row of a member's PC whose agents switch changed, and its position moves past it. */
function runsOld(ceo: Pc): void {
  const core = ceo.sync.core;
  const apply = core.apply.bind(core);
  core.apply = (rows, from, first) => apply((rows as Wire[]).filter((row) =>
    !(row.k === 'devices' && from.user.role !== 'ceo' && row.s && row.s.commOnly !== ceo.numbers.device(Number(row.id))?.commOnly)), from, first);
}

/** The PC restarts with this version on the database 0.3.75 left: its positions hold only what 0.3.75 kept there. */
function updates(pc: Pc): void {
  const kv = new KvRepo(pc.h.db);
  for (const { key, value } of kv.list<Record<string, unknown>>(POSITION_NS)) {
    const { after, epoch, retry, first } = value;
    kv.set(POSITION_NS, key, { after, epoch, retry, first }, pc.h.clock.now());
  }
  pc.restart();
}

/** How often `pc` asked for a devices row by its key. */
const askedByKey = (net: Net, pc: Pc): number => net.calls.filter((call) => call.from === pc.id && call.method === PULL_METHOD
  && ((call.params as { retry?: string[][] }).retry ?? []).some(([kind]) => kind === 'devices')).length;

for (const first of ['lukas', 'ceo'] as const) {
  test(`3.1.25 follow-up: an agents switch 0.3.75 refused reaches the CEO's list by itself after the update (${first === 'ceo' ? 'the CEO\'s PC' : 'Lukas\'s PC'} updates first)`, async () => {
    const { net, ceo, lukas, n } = await company();
    ceoSets(ceo, n, WORD);
    await settle();
    runsOld(ceo);
    lukas.numbers.setCommOnly(n, true);
    await settle();
    await ceo.sync.catchUp(lukas.id);
    assert.equal(ceo.numbers.device(n)!.commOnly, false, 'stuck: the CEO\'s list says agents may work there');

    if (first === 'lukas') {
      updates(lukas);
      await lukas.sync.catchUp(ceo.id);
      await ceo.sync.catchUp(lukas.id);
      assert.equal(ceo.numbers.device(n)!.commOnly, false, 'the CEO\'s PC still runs 0.3.75 and takes nothing');
    }
    updates(ceo);
    await ceo.sync.catchUp(lukas.id);
    for (const pc of [ceo, lukas]) {
      assert.equal(pc.numbers.device(n)!.commOnly, true, `${pc.id}: agents are off, as the person there set it`);
      assert.deepEqual(pc.numbers.device(n)!.security, WORD, `${pc.id}: the CEO's security stays`);
    }
    if (first === 'ceo') {
      updates(lukas);
      await lukas.sync.catchUp(ceo.id);
    }

    ceoSets(ceo, n, LATER);
    await settle();
    for (const pc of [ceo, lukas]) {
      assert.deepEqual(pc.numbers.device(n)!.security, LATER, `${pc.id}: the CEO's later security`);
      assert.equal(pc.numbers.device(n)!.commOnly, true, `${pc.id}: it turns no agents on again`);
    }
    await atRest(net, [ceo, lukas], n);
    ceo.restart();
    await ceo.sync.catchUp(lukas.id);
    assert.equal(askedByKey(net, ceo), 1, 'the CEO\'s PC asked for that row once, not again after another restart');
  });
}

test('3.1.25 follow-up: a member\'s PC that is off while the CEO\'s PC updates is asked for its row when it comes back', async () => {
  const { net, ceo, lukas, n } = await company();
  runsOld(ceo);
  lukas.numbers.setCommOnly(n, true);
  await settle();
  net.part(ceo, lukas);
  updates(ceo);
  await ceo.sync.catchUp(lukas.id);
  assert.equal(ceo.numbers.device(n)!.commOnly, false, 'nobody to ask yet');
  net.together(ceo, lukas);
  await ceo.sync.catchUp(lukas.id);
  assert.equal(ceo.numbers.device(n)!.commOnly, true, 'the row came');
  await atRest(net, [ceo, lukas], n);
});

/** Two PCs of the CEO and Lukas's PC, each linked with the others; all hold what Lukas's PC said of itself. */
async function twoCeoPcs(): Promise<{ net: Net; tower: Pc; laptop: Pc; lukas: Pc; n: number }> {
  const net = new Net();
  const tower = makePc(net, 'dev_ceo');
  const laptop = makePc(net, 'dev_laptop');
  const lukas = makePc(net, 'dev_lukas');
  link(tower, laptop);
  link(tower, lukas, 'per_lukas');
  link(laptop, lukas, 'per_lukas');
  await settle();
  const n = lukas.device.n;
  lukas.numbers.setSecurity(n, SAID);
  await settle();
  for (const pc of [tower, laptop]) assert.deepEqual(pc.numbers.device(n)!.security, SAID);
  return { net, tower, laptop, lukas, n };
}

/** `pc` was away and exchanges with one of the others first, then with the other one. */
async function comesBack(net: Net, pc: Pc, order: Pc[]): Promise<void> {
  for (const other of order) {
    net.together(pc, other);
    await pc.sync.catchUp(other.id);
    await other.sync.catchUp(pc.id);
  }
  await settle();
}

for (const first of ['laptop', 'lukas'] as const) {
  const via = first === 'laptop' ? 'the CEO\'s laptop' : 'Lukas\'s PC';

  test(`3.1.25 follow-up: a security set on a CEO's PC that was away stays, although Lukas's later change reached the CEO's laptop (it asks ${via} first)`, async () => {
    const { net, tower, laptop, lukas, n } = await twoCeoPcs();
    net.part(tower, laptop);
    net.part(tower, lukas);
    ceoSets(tower, n, WORD);
    await switchesAway(lukas, n);
    assert.equal(laptop.numbers.device(n)!.commOnly, true, 'the laptop took his switch');
    assert.deepEqual(laptop.numbers.device(n)!.security, SAID, 'and knows nothing of the security');
    assert.ok(versionAt(laptop, n).l > versionAt(tower, n).l, 'his change is the newer one by logical time');

    await comesBack(net, tower, first === 'laptop' ? [laptop, lukas] : [lukas, laptop]);
    for (const pc of [tower, laptop, lukas]) {
      assert.deepEqual(pc.numbers.device(n)!.security, WORD, `${pc.id}: the security the CEO set`);
      assert.equal(pc.numbers.device(n)!.commOnly, true, `${pc.id}: agents stay off`);
    }
    await atRest(net, [tower, laptop, lukas], n);

    ceoSets(laptop, n, LATER);
    await settle();
    for (const pc of [tower, laptop, lukas]) assert.deepEqual(pc.numbers.device(n)!.security, LATER, `${pc.id}: a later one set on the other CEO's PC wins`);
    await atRest(net, [tower, laptop, lukas], n);
  });

  test(`3.1.25 follow-up: a CEO's PC that was away with an older security does not undo the one set later on the laptop (it asks ${via} first)`, async () => {
    const { net, tower, laptop, lukas, n } = await twoCeoPcs();
    net.part(tower, laptop);
    net.part(tower, lukas);
    ceoSets(tower, n, WORD);
    laptop.h.clock.set(tower.h.clock.now());
    ceoSets(laptop, n, LATER);
    await settle();
    assert.deepEqual(lukas.numbers.device(n)!.security, LATER);
    await switchesAway(lukas, n);

    await comesBack(net, tower, first === 'laptop' ? [laptop, lukas] : [lukas, laptop]);
    for (const pc of [tower, laptop, lukas]) {
      assert.deepEqual(pc.numbers.device(n)!.security, LATER, `${pc.id}: the security set last`);
      assert.equal(pc.numbers.device(n)!.commOnly, true, `${pc.id}: agents stay off`);
    }
    await atRest(net, [tower, laptop, lukas], n);
  });
}

test('3.1.25 follow-up: when a CEO set a security goes between the CEO\'s PCs only; a member\'s PC neither keeps nor sends it', async () => {
  const { net, tower, laptop, lukas, n } = await twoCeoPcs();
  ceoSets(tower, n, WORD);
  await settle();
  const set = tower.h.clock.now();
  assert.equal(laptop.numbers.device(n)!.securityAt, set, 'the laptop knows it');
  assert.equal(lukas.numbers.device(n)!.securityAt, undefined);
  const calls = net.calls.length;
  lukas.numbers.setCommOnly(n, true);
  await settle();
  const sent = net.calls.slice(calls).filter((call) => call.from === lukas.id && call.method === 'rows')
    .flatMap((call) => (call.params as { rows: Wire[] }).rows).filter((row) => row.k === 'devices');
  assert.ok(sent.length > 0, 'his switch went out');
  for (const row of sent) assert.equal('securityAt' in row.s!, false, 'a CEO\'s PC on 0.3.75 would refuse the row for a field it does not know');
  for (const pc of [tower, laptop]) assert.equal(pc.numbers.device(n)!.securityAt, set, `${pc.id}: and it leaves the time as it is`);
});
