// Two removals against each other, heard in every order (company/asks.ts): the PC that was taken out says of the others that they are
// out, and a PC that has not heard its removal yet hears that first. No honest device is lost for good: the person at that PC is asked,
// and says Keep for each honest device that was named, and Remove for the stolen one where that is the one in question.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign as edSign, type KeyObject } from 'node:crypto';
import { removalText, rowText, type Removal, type RowBody, type SignedRow } from '../../../src/shared/company/index.ts';
import { liveDevice } from '../../../src/runtime/company/rules.ts';
import { admitByRow } from '../../../src/runtime/company/trust.ts';
import { silentLog } from '../devices/fakes.ts';
import { World, acceptOn, settle, type Dev } from './rig.ts';

const HOUR = 3_600_000;

// ---------------------------------------------------------------- light rig, as in removed-keys.test.ts
async function join(world: World, holder: Dev, dev: Dev, code: string): Promise<void> {
  await world.ask(dev, code);
  const row = holder.remote.state().incoming.find((entry) => !entry.via) ?? holder.remote.state().incoming[0];
  await acceptOn(holder, row.id);
  for (let i = 0; i < 100 && dev.remote.state().outgoing?.status !== 'accepted'; i++) await settle(20);
  assert.equal(dev.remote.state().outgoing?.status, 'accepted', `${dev.name} joined`);
}
async function companyOf(...names: string[]): Promise<Dev[]> {
  const world = new World({ realNumbers: true });
  const devs: Dev[] = [];
  for (const [i, name] of ['Alpha', ...names].entries()) {
    const dev = await world.add(name, `http://10.0.0.${i + 1}:47812`, i ? { setUp: false } : {});
    // Each comes in a minute after the one before, as in real use: with a clock that stands still nobody came after a word dated back.
    for (const one of devs) one.clock.advance(60_000);
    dev.clock.advance(i * 60_000);
    await settle();
    if (i) await join(world, devs[0], dev, devs[0].company.ids().myId!);
    devs.push(dev);
  }
  await settle(20);
  for (const dev of devs) for (const other of devs) if (dev !== other) dev.numbers.take({ users: other.numbers.users(), devices: other.numbers.devices() });
  for (const dev of devs) for (const other of devs) assert.ok(live(dev, keyOf(other)), `${dev.name} lists ${other.name}`);
  return devs;
}
const keyOf = (dev: Dev): string => dev.company.selfKey;
const live = (on: Dev, key: string): boolean => liveDevice(on.numbers, key) !== undefined;
const later = (ms: number, ...devs: Dev[]): void => { for (const dev of devs) dev.clock.advance(ms); };
const saysOut = (by: Dev, key: string, at = by.clock.now()): Removal => by.company.confirmed({ key, at, by: '', sig: '' });
const hears = (on: Dev, removal: Removal): Promise<boolean> => on.company.state.takeRemoval(on.numbers, removal);
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const tells = (from: Dev, to: Dev) => to.company.state.receive(plain(from.company.state.message(undefined, (removal) => from.company.passedOn(removal))), keyOf(from));
const newKey = (): string => generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }).x!;
/** `on` meets the device `key` of the shared person, which shows the row that `by` signed about it. */
async function shows(by: Dev, on: Dev, key: string, ref: string): Promise<boolean> {
  const me = by.numbers.user(by.numbers.self()!.user)!;
  const row: SignedRow = by.company.sign({
    device: { n: 40, user: me.n, kind: 'pc', name: 'Good', key, ref, addedAt: by.clock.now() },
    user: { n: me.n, kind: 'human', name: me.name, role: me.role === 'ceo' ? 'ceo' : 'member', ref: me.ref, addedAt: me.addedAt ?? 0 },
  });
  return admitByRow({ db: on.db, numbers: on.numbers, log: silentLog, clock: on.clock }, [row], key, ref, 'pc');
}

/** A device outside the rig with a key of its own. */
class Fresh {
  private readonly pair = generateKeyPairSync('ed25519');
  readonly key = this.pair.publicKey.export({ format: 'jwk' }).x!;
  readonly ref: string;
  constructor(ref: string) { this.ref = ref; }
  signs(text: string): string { return edSign(null, Buffer.from(text, 'utf8'), this.pair.privateKey as KeyObject).toString('base64url'); }
  saysOut(key: string, at: number): Removal {
    const body = { key, at, by: this.key };
    return { ...body, sig: this.signs(removalText(body)) };
  }
  row(by: Dev | Fresh, person: Dev): SignedRow {
    const me = person.numbers.user(person.numbers.self()!.user)!;
    const body: RowBody = {
      device: { n: 41, user: me.n, kind: 'pc', name: 'Fresh', key: this.key, ref: this.ref, addedAt: person.clock.now() },
      user: { n: me.n, kind: 'human', name: me.name, role: me.role === 'ceo' ? 'ceo' : 'member', ref: me.ref, addedAt: me.addedAt ?? 0 },
    };
    return by instanceof Fresh ? { ...body, by: by.key, sig: by.signs(rowText(body, by.key)) } : by.company.sign(body);
  }
}
const says = (from: string, to: Dev, message: Record<string, unknown>) => to.company.state.receive(plain(message), from);
async function meets(on: Dev, row: SignedRow): Promise<void> {
  assert.equal(await admitByRow({ db: on.db, numbers: on.numbers, log: silentLog, clock: on.clock }, [row], row.device.key, row.device.ref, 'pc'), true, `${on.name} lets it in`);
}
/** The person at `on` answers for every device they are asked about: Remove for `stolen`, Keep for the others. Whom they were asked about, by name. */
async function answersAll(on: Dev, devs: Dev[], stolen: Dev): Promise<string[]> {
  const names: string[] = [];
  for (let i = 0; i < 8; i++) {
    const [ask] = on.company.asks().values();
    if (!ask) break;
    names.push(devs.find((dev) => keyOf(dev) === ask.key)?.name ?? ask.key);
    if (ask.key === keyOf(stolen)) on.company.remove(ask.key); else on.company.keep(on.numbers.deviceByKey(ask.key)!.ref!);
    await settle();
  }
  assert.equal(on.company.asks().size, 0, `${on.name} has no question left`);
  return names;
}
const toldOn = (from: Dev, key: string): boolean => plain(from.company.state.message(undefined, (removal) => from.company.passedOn(removal))).removed!.some((one) => (one as Removal).key === key);

// ---------------------------------------------------------------- X7 Gamma noted that Alpha brought Delta and Epsilon in, as in real use
for (const dated of ['now', 'long ago'] as const) for (const first of ['Beta', 'Delta'] as const) {
  test(`X7 the PC that is out says Alpha is out, dated ${dated}; Gamma hears ${first} first`, async () => {
    // Without a note of who brought whom nothing goes along with Alpha.
    const noteBrought = await import('../../../src/runtime/company/heard.ts').then((heard) => heard.noteBrought, () => () => undefined);
    const devs = await companyOf('Beta', 'Gamma', 'Delta', 'Epsilon');
    const [a, b, c, d, e] = devs;
    for (const one of [d, e]) noteBrought(c.db, c.numbers, keyOf(one), [keyOf(a)], c.numbers.deviceByKey(keyOf(one))!.addedAt);
    const alphaCame = c.numbers.deviceByKey(keyOf(a))!.addedAt;
    console.log(`X7 came: Alpha ${alphaCame}, Delta +${c.numbers.deviceByKey(keyOf(d))!.addedAt - alphaCame}, Epsilon +${c.numbers.deviceByKey(keyOf(e))!.addedAt - alphaCame}`);
    later(HOUR, ...devs);
    const out = saysOut(d, keyOf(b));
    for (const on of [a, d]) assert.equal(await hears(on, out), true);
    later(HOUR, ...devs);
    const back = saysOut(b, keyOf(a), dated === 'now' ? b.clock.now() : alphaCame + 1);
    later(60_000, ...devs);
    const beta = () => says(keyOf(b), c, { removed: [back], words: [{ key: back.key, at: back.at }], listed: {} });
    if (first === 'Beta') await beta(); else { await tells(d, c); await beta(); }
    const state = () => ({ alpha: live(c, keyOf(a)), beta: live(c, keyOf(b)), delta: live(c, keyOf(d)), epsilon: live(c, keyOf(e)), saysAlphaIsOut: toldOn(c, keyOf(a)) });
    const at = state();
    later(HOUR, ...devs);
    for (let round = 0; round < 2; round++) for (const from of [d, e, c]) for (const to of [d, e, c]) if (from !== to) await tells(from, to);
    // Beta may not come back by itself, and nobody honest is lost: the person at Gamma is asked about Alpha where Gamma has it out. Dated
    // to when Delta was not in yet, Beta's word speaks against its own removal by what Alpha brought in: then Beta is the one asked about.
    const askedOf = await answersAll(c, devs, b);
    assert.deepEqual(askedOf, first === 'Beta' ? ['Alpha'] : dated === 'long ago' ? ['Beta'] : [], 'whom the person at Gamma is asked about');
    later(HOUR, ...devs);
    for (let round = 0; round < 2; round++) for (const from of [d, e, c]) for (const to of [d, e, c]) if (from !== to) await tells(from, to);
    assert.deepEqual(await answersAll(e, devs, b), dated === 'long ago' ? ['Beta'] : [], 'whom the person at Epsilon is asked about');
    const end = state();
    console.log(`X7 ${dated}, ${first} first: ${JSON.stringify(at)} end ${JSON.stringify(end)}; Alpha on Delta ${live(d, keyOf(a))}, on Epsilon ${live(e, keyOf(a))}`);
    assert.deepEqual({ alpha: end.alpha, beta: end.beta, delta: end.delta, epsilon: end.epsilon, on: end.saysAlphaIsOut, onDelta: live(d, keyOf(a)), onEpsilon: live(e, keyOf(a)), asks: e.company.asks().size },
      { alpha: true, beta: false, delta: true, epsilon: true, on: false, onDelta: true, onEpsilon: true, asks: 0 });
  });
}
// ---------------------------------------------------------------- X7b the same for each one named, whatever the date
// Delta took Beta out; Alpha and Delta know, Gamma and Epsilon do not. Beta tells Gamma first.
for (const [name, whom, early] of [
  ['Alpha, dated long ago', ['a'], true],
  ['Alpha, Delta and Epsilon, each dated now', ['a', 'd', 'e'], false],
  ['Alpha and Delta, each dated now', ['a', 'd'], false],
  ['Delta alone, dated now', ['d'], false],
] as const) {
  test(`X7b the PC that is out says of ${name} that they are out, and Gamma hears it first`, async () => {
    const noteBrought = await import('../../../src/runtime/company/heard.ts').then((heard) => heard.noteBrought, () => () => undefined);
    const devs = await companyOf('Beta', 'Gamma', 'Delta', 'Epsilon');
    const [a, b, c, d, e] = devs;
    const named = { a, d, e };
    for (const one of [d, e]) noteBrought(c.db, c.numbers, keyOf(one), [keyOf(a)], c.numbers.deviceByKey(keyOf(one))!.addedAt);
    const alphaCame = c.numbers.deviceByKey(keyOf(a))!.addedAt;
    later(HOUR, ...devs);
    const out = saysOut(d, keyOf(b));
    for (const on of [a, d]) assert.equal(await hears(on, out), true);
    later(HOUR, ...devs);
    const back = whom.map((one) => saysOut(b, keyOf(named[one]), early ? alphaCame + 1 : b.clock.now()));
    later(60_000, ...devs);
    for (const one of back) await says(keyOf(b), c, { removed: [one], words: [{ key: one.key, at: one.at }], listed: {} });
    const state = () => ({ alpha: live(c, keyOf(a)), beta: live(c, keyOf(b)), delta: live(c, keyOf(d)), epsilon: live(c, keyOf(e)) });
    const at = state();
    later(HOUR, ...devs);
    for (let round = 0; round < 2; round++) for (const from of [d, e, a, c]) for (const to of [d, e, a, c]) if (from !== to) await tells(from, to);
    const askedOf = await answersAll(c, devs, b);
    assert.deepEqual(askedOf.sort(), whom.map((one) => named[one].name).sort(), 'the person at Gamma is asked about each that was named');
    later(HOUR, ...devs);
    for (let round = 0; round < 2; round++) for (const from of [d, e, a, c]) for (const to of [d, e, a, c]) if (from !== to) await tells(from, to);
    const end = state();
    const others = { alphaOnDelta: live(d, keyOf(a)), alphaOnEpsilon: live(e, keyOf(a)), deltaOnEpsilon: live(e, keyOf(d)), betaOnEpsilon: live(e, keyOf(b)), deltaOnAlpha: live(a, keyOf(d)), epsilonOnAlpha: live(a, keyOf(e)) };
    console.log(`X7b ${name}: Gamma after Beta's word ${JSON.stringify(at)}, at the end ${JSON.stringify(end)}; the others ${JSON.stringify(others)}; Gamma says out: ${[a, d, e].map((one) => toldOn(c, keyOf(one)))}`);
    assert.deepEqual({ alpha: end.alpha, beta: end.beta, delta: end.delta, epsilon: end.epsilon, ...others },
      { alpha: true, beta: false, delta: true, epsilon: true, alphaOnDelta: true, alphaOnEpsilon: true, deltaOnEpsilon: true, betaOnEpsilon: false, deltaOnAlpha: true, epsilonOnAlpha: true });
  });
}
