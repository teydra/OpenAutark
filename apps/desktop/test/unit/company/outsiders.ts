// A company of one person whose PCs all list each other, and devices from outside it with a key of their own: for the tests about
// what goes with a device that is taken out (heard-brought.test.ts, heard-lists.test.ts, held*.test.ts).
// Owns: these helpers only.

import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { removalText, rowText, type Removal, type RowBody, type SignedRow } from '../../../src/shared/company/index.ts';
import { noteBrought } from '../../../src/runtime/company/heard.ts';
import { deviceEntryOf } from '../../../src/runtime/company/rows.ts';
import { liveDevice } from '../../../src/runtime/company/rules.ts';
import type { StateMessage } from '../../../src/runtime/company/state.ts';
import { admitByRow } from '../../../src/runtime/company/trust.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { silentLog } from '../devices/fakes.ts';
import { World, acceptOn, settle, type Dev } from './rig.ts';

export const HOUR = 3_600_000;

/** A company of one person, all of whose PCs list each other. */
export async function companyOf(...names: string[]): Promise<Dev[]> {
  const world = new World({ realNumbers: true });
  const devs: Dev[] = [];
  for (const [i, name] of ['Alpha', ...names].entries()) {
    const dev = await world.add(name, `http://10.0.0.${i + 1}:47812`, i ? { setUp: false } : {});
    await settle();
    if (i) {
      const [holder] = devs;
      await world.ask(dev, holder.company.ids().myId!);
      await acceptOn(holder, (holder.remote.state().incoming.find((entry) => !entry.via) ?? holder.remote.state().incoming[0]).id);
      for (let n = 0; n < 100 && dev.remote.state().outgoing?.status !== 'accepted'; n++) await settle(20);
    }
    devs.push(dev);
  }
  await settle(20);
  for (const dev of devs) for (const other of devs) if (dev !== other) dev.numbers.take({ users: other.numbers.users(), devices: other.numbers.devices() });
  for (const dev of devs) for (const other of devs) assert.ok(live(dev, keyOf(other)), `${dev.name} lists ${other.name}`);
  later(HOUR, ...devs);
  // From here a test passes every message on by hand. What a PC tells by itself goes out by the real clock (company/index.ts), a second
  // after its list changed, while the clock of the tests stands still. On a slow machine it came between two lines of a test and
  // contradicted what the test had just said in that PC's name.
  for (const dev of devs) dev.company.linkUp = async () => undefined;
  return devs;
}

export const keyOf = (dev: Dev): string => dev.company.selfKey;
export const live = (on: Dev, key: string): boolean => liveDevice(on.numbers, key) !== undefined;
export const later = (ms: number, ...devs: Dev[]): void => { for (const dev of devs) dev.clock.advance(ms); };
/** The signed word of `by` that the device with key `key` is out since `at`; nothing is applied or sent. */
export const saysOut = (by: Dev, key: string, at = by.clock.now()): Removal => by.company.confirmed({ key, at, by: '', sig: '' });
export const hears = (on: Dev, removal: Removal): Promise<boolean> => on.company.state.takeRemoval(on.numbers, removal);
export const says = (from: string, to: Dev, message: StateMessage) => to.company.state.receive(JSON.parse(JSON.stringify(message)), from);
/** What `from` tells `to` at a link-up about removals. */
export const tells = (from: Dev, to: Dev) => says(keyOf(from), to, from.company.state.message(undefined, (removal) => from.company.passedOn(removal)));
export const toldOn = (from: Dev, key: string): boolean => from.company.state.said().some((one) => one.key === key);

/** The person at `on` presses Keep for the device with key `key`. */
export const keeps = (on: Dev, key: string): void => on.company.keep(on.numbers.deviceByKey(key)!.ref!);
/** Whom the person at `on` is asked about, by the names of these. */
export const askedOn = (on: Dev, ...devs: Dev[]): string[] => [...on.company.asks().keys()].map((key) => devs.find((dev) => keyOf(dev) === key)?.name ?? key).sort();

/** Each of these tells each other one, `rounds` times. */
export async function all(rounds: number, ...devs: Dev[]): Promise<void> {
  for (let round = 0; round < rounds; round++) for (const from of devs) for (const to of devs) if (from !== to) await tells(from, to);
}

/** `to` takes the device with key `key` from the list of `from`, which may hold it itself, and notes whom it has it from. */
export function passes(from: Dev, to: Dev, key: string, by = [keyOf(from)]): void {
  to.numbers.take({ users: from.numbers.users(), devices: from.numbers.devices({ withRemoved: true }).filter((one) => one.key === key && one.removedAt === undefined) });
  assert.ok(to.numbers.deviceByKey(key), `${to.name} has it from ${from.name}`);
  noteBrought(to.db, to.numbers, key, by, to.clock.now());
}

/** How the device with key `key` stands on `on`: in its list, held (company/origin.ts), out, or not known at all. */
export function how(on: Dev, key: string): 'in' | 'held' | 'out' | undefined {
  if (live(on, key)) return 'in';
  const rows = on.numbers.devices({ withRemoved: true }).filter((one) => one.key === key);
  return rows.length ? rows.some((one) => one.removedAt === undefined) ? 'held' : 'out' : undefined;
}

/** A device outside the rig, with a key of its own to sign with. */
export class Fresh {
  private readonly pair = generateKeyPairSync('ed25519');
  readonly key = this.pair.publicKey.export({ format: 'jwk' }).x!;
  readonly ref: string;
  constructor(ref: string) { this.ref = ref; }

  saysOut(key: string, at: number): Removal {
    const body = { key, at, by: this.key };
    return { ...body, sig: this.signs(removalText(body)) };
  }

  /** The row about this device that `by` signs for the person of `person`. */
  row(by: Dev | Fresh, person: Dev, kind: 'pc' | 'phone' = 'pc'): SignedRow {
    const me = person.numbers.user(person.numbers.self()!.user)!;
    const body: RowBody = {
      device: { n: 40, user: me.n, kind, name: 'Fresh', key: this.key, ref: this.ref, addedAt: person.clock.now() },
      user: { n: me.n, kind: 'human', name: me.name, role: me.role === 'ceo' ? 'ceo' : 'member', ref: me.ref, addedAt: me.addedAt ?? 0 },
    };
    return by instanceof Fresh ? { ...body, by: by.key, sig: by.signs(rowText(body, by.key)) } : by.company.sign(body);
  }

  signs(text: string): string { return sign(null, Buffer.from(text, 'utf8'), this.pair.privateKey as KeyObject).toString('base64url'); }
}

/** Gamma (the third) holds a device that Beta let in after Delta had taken Beta out. */
export async function holding(devs: Dev[], ref: string): Promise<Fresh> {
  const [, b, c, d] = devs;
  if (live(d, keyOf(b))) await hears(d, saysOut(d, keyOf(b)));
  later(HOUR, ...devs);
  const evil = new Fresh(ref);
  passesRow(c, evil, b);
  later(HOUR, ...devs);
  await tells(d, c);
  assert.equal(how(c, evil.key), 'held');
  return evil;
}

/** `on` has `one` in its list by the word of `by`, as a line of the lists brings it, whether or not `by` is out by now. */
export function passesRow(on: Dev, one: Fresh, by: Dev): void {
  on.numbers.take({ users: on.numbers.users(), devices: [deviceEntryOf(one.row(by, by).device)] });
  assert.ok(on.numbers.deviceByKey(one.key), `${on.name} lists it`);
  noteBrought(on.db, on.numbers, one.key, [keyOf(by)], on.clock.now());
}

/** `on` has the device with key `key` by the word of `by` alone: no device has told it of that one yet, also not one that was here before. */
export function knowsBy(on: Dev, key: string, by: string): void {
  new KvRepo(on.db).set('company', 'accounts', {}, on.clock.now());
  noteBrought(on.db, on.numbers, key, [by], on.clock.now());
}

/** `on` meets the device that shows `row`. */
export async function meets(on: Dev, row: SignedRow): Promise<void> {
  const { key, ref, kind } = row.device;
  assert.equal(await admitByRow({ db: on.db, numbers: on.numbers, log: silentLog, clock: on.clock }, [row], key, ref, kind === 'phone' ? 'phone' : 'pc'), true, `${on.name} lets it in`);
}
