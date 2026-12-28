// What a held device (held.test.ts: who is held) means for everything around it: its link, a removal by hand, removals and
// joins from before, a phone that is paired again, and the ways into the company that settle where a device came from.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { READS_REFUSAL, type Removed } from '../../../src/runtime/company/removed.ts';
import { broughtOf, noteBrought, type Heard } from '../../../src/runtime/company/heard.ts';
import { followHolds, type HeldLinksDeps } from '../../../src/runtime/company/held-links.ts';
import { heldDevice } from '../../../src/runtime/company/rules.ts';
import { beginNotes } from '../../../src/runtime/company/origin.ts';
import { removedHere } from '../../../src/runtime/devices/removed-here.ts';
import { acceptDevice } from '../../../src/runtime/remote/accept.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { silentLog } from '../devices/fakes.ts';
import { companyOf, Fresh, hears, holding, HOUR, how, keyOf, knowsBy, later, meets, passes, says, saysOut, tells, toldOn } from './outsiders.ts';
import { company, join, level, makePc, pair, type Pc } from './pcs.ts';
import { ask, phoneInfo, phoneKeys, type PhoneKeys } from './phone.ts';
import { acceptOn, settle, World } from './rig.ts';

const five = () => companyOf('Beta', 'Gamma', 'Delta', 'Epsilon');
const id = (pc: Pc) => pc.dev.identity.deviceId;
const key = (pc: Pc) => pc.dev.company.selfKey;
const pubOf = (keys: PhoneKeys) => keys.publicKey.export({ format: 'jwk' }).x!;
const refusal = (by: Pc, of: Pc) => (by.dev.company as typeof by.dev.company & { removed: Pick<Removed, 'refusal'> }).removed.refusal(key(of), READS_REFUSAL);

/** The CEO's PC, with two more PCs of the same person. */
async function three(): Promise<{ world: World; a: Pc; b: Pc; c: Pc; t: Pc }> {
  const world = new World({ realNumbers: true });
  const { a, b } = await company(world);
  const c = await makePc(world, 'Gamma', 'http://10.0.0.3:47812');
  const t = await makePc(world, 'Tau', 'http://10.0.0.4:47812');
  await join(c, a);
  await join(t, a);
  await level(a, c, t);
  return { world, a, b, c, t };
}
/** `by` takes `pc` out, and an hour goes by for all of these. */
async function takesOut(by: Pc, pc: Pc, ...all: Pc[]): Promise<void> {
  for (const one of all) one.clock.advance(1000);
  by.dev.company.remove(key(pc));
  await settle(30);
  for (const one of all) one.clock.advance(HOUR);
}

test('a held device that a person takes out is out for good and told on, and what it said while it was held still does not count', async () => {
  const devs = await five();
  const [a, , c, d, e] = devs;
  const evil = await holding(devs, 'dev_evil0000025');
  await says(evil.key, c, { removed: [evil.saysOut(keyOf(e), c.clock.now())], listed: {} });
  assert.equal(how(c, keyOf(e)), 'in', 'the word of a held device takes nobody out');
  later(HOUR, ...devs);
  await tells(d, c);
  assert.deepEqual([how(c, evil.key), toldOn(c, evil.key), toldOn(c, keyOf(e))], ['held', false, false]);
  c.company.remove(evil.key);
  assert.deepEqual([how(c, evil.key), toldOn(c, evil.key), toldOn(c, keyOf(e))], ['out', true, false]);
  later(HOUR, ...devs);
  await tells(c, a);
  assert.deepEqual([how(a, evil.key) === 'in', how(a, keyOf(e))], [false, 'in']);
});

for (const from of ['this version', 'an older one'] as const) {
  test(`a removal kept by ${from} ${from === 'this version' ? 'holds a device whose way is open' : 'holds nobody, also when another PC tells it again'}`, async () => {
    const devs = await five();
    const [a, b, c, d, e] = devs;
    const word = saysOut(a, keyOf(b));
    for (const one of [a, e]) await hears(one, word);
    await tells(a, c);
    later(1000, ...devs);
    if (from === 'an older one') {
      const kv = new KvRepo(c.db);
      const { whose, ...note } = kv.get<Record<string, Heard>>('company', 'heard')![keyOf(b)]!;
      assert.ok(whose, 'this version notes whose removal it is');
      kv.set('company', 'heard', { [keyOf(b)]: note }, c.clock.now());
      beginNotes(c.db, c.clock.now(), true);
    }
    later(HOUR, ...devs);
    const one = new Fresh('dev_later000001');
    await meets(d, one.row(d, d));
    passes(d, c, one.key);
    const stands = from === 'this version' ? 'held' : 'in';
    assert.equal(how(c, one.key), stands);
    later(HOUR, ...devs);
    await tells(e, c);
    assert.equal(how(c, one.key), stands, 'Epsilon knows the removal, and says nothing of that device');
    await hears(d, word);
    await tells(d, c);
    assert.equal(how(c, one.key), 'in', 'Delta let it in and says so');
  });
}

test('two devices that each took out the PC the other came by are both held, until a person here keeps one', async () => {
  const devs = await five();
  const [a, b, c, , e] = devs;
  const [x, y] = [new Fresh('dev_cross000001'), new Fresh('dev_cross000002')];
  for (const one of [x, y]) await meets(c, one.row(a, a));
  later(1000, ...devs);
  assert.deepEqual([await hears(c, x.saysOut(keyOf(b), c.clock.now())), await hears(c, y.saysOut(keyOf(e), c.clock.now()))], [true, true]);
  later(HOUR, ...devs);
  noteBrought(c.db, c.numbers, y.key, [keyOf(b)], c.clock.now());
  noteBrought(c.db, c.numbers, x.key, [keyOf(e)], c.clock.now());
  assert.deepEqual([x, y].map((one) => how(c, one.key)), ['held', 'held']);
  assert.deepEqual([x, y].map((one) => toldOn(c, one.key)), [false, false]);
  c.company.letIn(x.key);
  assert.deepEqual([x, y].map((one) => how(c, one.key)), ['in', 'held']);
  c.company.letIn(y.key);
  assert.deepEqual([x, y].map((one) => how(c, one.key)), ['in', 'in']);
});

test('the link of a held PC ends once, and is dialed once when it is let go; one that is taken out is not dialed', async () => {
  const devs = await five();
  const c = devs[2]!;
  const steps: string[] = [];
  let changed: (event: { list: 'users' | 'devices'; n: number }) => void = () => {};
  const end = followHolds({
    bus: { on: (_: string, hear: typeof changed) => { changed = hear; return () => { changed = () => {}; }; } } as unknown as HeldLinksDeps['bus'],
    numbers: () => c.numbers,
    mesh: { unlink: (one: string) => { steps.push(`ends ${one}`); }, linked: (one: string, role: string) => { steps.push(`${role} ${one}`); }, emit: (one: string) => { steps.push(`shows ${one}`); } } as unknown as HeldLinksDeps['mesh'],
  });
  const told = (list: 'users' | 'devices' = 'devices'): string[] => { changed({ list, n: 1 }); return steps.splice(0); };
  assert.deepEqual(told(), [], 'nobody is held');
  const kept = await holding(devs, 'dev_kept0000001');
  assert.deepEqual(told('users'), [], 'a change of the people is not about devices');
  assert.deepEqual([told(), told()], [[`ends ${kept.ref}`, `shows ${kept.ref}`], []]);
  await tells(devs[3]!, devs[0]!);
  await tells(devs[0]!, c);
  assert.deepEqual([told(), told()], [[`shows ${kept.ref}`], []], 'one word less is missing: the page hears it, and the link is not ended again');
  c.company.letIn(kept.key);
  assert.deepEqual([told(), told()], [[`joiner ${kept.ref}`, `shows ${kept.ref}`], []]);
  const gone = await holding(devs, 'dev_gone0000001');
  assert.deepEqual(told(), [`ends ${gone.ref}`, `shows ${gone.ref}`]);
  c.company.remove(gone.key);
  assert.equal(how(c, gone.key), 'out');
  assert.deepEqual(told(), [], 'it is out: no link is asked for');
  end();
});

test('a real PC that is held has no link here and hears nothing of a removal; once it is kept the two are linked again', async () => {
  const { a, c, t } = await three();
  assert.ok(a.dev.mesh.online(id(c)), 'linked before');
  await takesOut(a, t, a, c);
  assert.ok(a.dev.mesh.online(id(c)), 'the removal of another PC does not touch this link');
  knowsBy(a.dev, key(c), key(t));
  await settle(20);
  assert.equal(how(a.dev, key(c)), 'held');
  assert.ok(!a.dev.mesh.online(id(c)) && !c.dev.mesh.online(id(a)), 'the link ended');
  assert.equal(a.dev.company.rowFor(key(c)), undefined, 'no row is signed for it');
  c.dev.refused.length = 0;
  await c.dev.mesh.connect(id(a)).catch(() => undefined);
  await a.dev.mesh.connect(id(c)).catch(() => undefined);
  await settle(20);
  assert.ok(!a.dev.mesh.online(id(c)) && !c.dev.mesh.online(id(a)), 'and none is made, from either side');
  assert.deepEqual([refusal(a, c), removedHere(c.dev.db), toldOn(a.dev, key(c))], [undefined, undefined, false]);
  assert.doesNotMatch(JSON.stringify(c.dev.refused), /removed/);
  a.dev.company.letIn(key(c));
  await settle(30);
  assert.equal(how(a.dev, key(c)), 'in');
  assert.ok(a.dev.mesh.online(id(c)) && c.dev.mesh.online(id(a)), 'linked again without a restart');
});

test('a PC that joins later holds nobody because of a removal from before it came', async () => {
  const { world, a, c, t } = await three();
  const keys = phoneKeys();
  await pair(t, { keys });
  await level(a, c, t);
  assert.equal(how(a.dev, pubOf(keys)), 'in');
  await takesOut(a, t, a, c);
  assert.equal(how(a.dev, pubOf(keys)), 'in', 'a phone that came by that PC before it was taken out stays');
  const n = await makePc(world, 'Nu', 'http://10.0.0.5:47812');
  n.dev.clock.set(a.dev.clock.now());
  await join(n, a);
  await level(a, c, n);
  assert.equal(how(n.dev, key(t)), 'out');
  assert.deepEqual([key(a), key(c), pubOf(keys)].map((one) => how(n.dev, one)), ['in', 'in', 'in']);
});

for (const which of ['the same pairing', 'another person']) test('a new phone pairing needs more than ' + which, async () => {
  const { a, b, c, t } = await three();
  const keys = phoneKeys();
  await pair(a, { keys });
  await level(a, c);
  await takesOut(a, t, a, c);
  knowsBy(a.dev, pubOf(keys), key(t));
  const { db, company: here, numbers } = a.dev;
  const info = phoneInfo(keys);
  const old = numbers.deviceByKey(info.pub)!;
  const other = numbers.deviceByKey(key(b))!.user;
  assert.notEqual(old.user, other);
  assert.ok(old.ref && old.ref !== info.id);
  assert.equal(numbers.deviceByRef(info.id), undefined);
  assert.deepEqual(heldDevice(numbers, info.pub), old);
  const same = which === 'the same pairing';
  if (same) info.id = old.ref;
  const check = (list: typeof numbers) => assert.rejects(acceptDevice({
    db, log: silentLog, company: here, numbers: () => list, companyName: () => 'Shop',
    addPc: () => assert.fail('added a PC'), addPhone: () => assert.fail('added a phone'),
  }, { info: { ...info, kind: 'phone' }, user: same ? old.user : other, kind: 'personal', byHand: true, localPhone: true }), /on hold/);
  await check(numbers);
  // The key alone already identifies the same pairing, even without the second lookup by id.
  if (same) await check({ ...numbers, deviceByRef: () => undefined });
  assert.deepEqual(heldDevice(numbers, info.pub), old);
});

test('who accepted a device is noted as sure, and a phone paired again gets a new note on every PC', async () => {
  const { a, c, t } = await three();
  const note = (on: Pc, one: string) => broughtOf(on.dev.db)[one];
  assert.deepEqual([note(a, key(c))?.by, note(a, key(c))?.sure], [[key(a)], true]);
  const keys = phoneKeys();
  await pair(a, { keys });
  await level(a, c);
  const first = note(c, pubOf(keys))!;
  await takesOut(a, t, a, c);
  for (const on of [a, c]) knowsBy(on.dev, pubOf(keys), key(t));
  assert.deepEqual([a, c].map((on) => how(on.dev, pubOf(keys))), ['held', 'held']);
  for (const on of [a, c]) on.clock.advance(HOUR);
  const old = a.dev.numbers.deviceByKey(pubOf(keys))!.ref!;
  const again = async (local: boolean) => {
    const phone = await ask(a.dev, undefined, true, keys);
    await acceptOn(a.dev, a.dev.remote.state().incoming[0].id, local ? { byHand: true, localPhone: true } : {});
    return { answer: await phone.wait(), id: phone.id };
  };
  const away = await again(false);
  assert.equal(away.answer.status, 'declined');
  assert.match(String(away.answer.reason), /on hold/);
  assert.equal(how(a.dev, pubOf(keys)), 'held');
  assert.equal(a.dev.numbers.deviceByKey(pubOf(keys))!.ref, old);
  const local = await again(true);
  assert.equal(local.answer.status, 'accepted');
  assert.notEqual(local.id, old);
  assert.equal(a.dev.numbers.deviceByKey(pubOf(keys))!.ref, local.id);
  assert.equal(how(a.dev, pubOf(keys)), 'in', 'the Accept here settles it');
  assert.equal(note(a, pubOf(keys))?.sure, true);
  await level(a, c);
  assert.equal(how(c.dev, pubOf(keys)), 'in', 'and on the other PC too');
  assert.ok(note(c, pubOf(keys))!.at > first.at + HOUR, 'by a note of this pairing');
});
