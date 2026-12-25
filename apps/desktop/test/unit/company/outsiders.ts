// A company of one person whose PCs all list each other, and devices from outside it with a key of their own: for the tests about
// what goes with a device that is taken out (heard-brought.test.ts, heard-lists.test.ts).
// Owns: these helpers only.

import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { removalText, rowText, type Removal, type RowBody, type SignedRow } from '../../../src/shared/company/index.ts';
import { noteBrought } from '../../../src/runtime/company/heard.ts';
import { liveDevice } from '../../../src/runtime/company/rules.ts';
import type { StateMessage } from '../../../src/runtime/company/state.ts';
import { admitByRow } from '../../../src/runtime/company/trust.ts';
import { silentLog } from '../devices/fakes.ts';
import { World, settle, type Dev } from './rig.ts';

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
      await holder.remote.decide((holder.remote.state().incoming.find((entry) => !entry.via) ?? holder.remote.state().incoming[0]).id, true);
      for (let n = 0; n < 100 && dev.remote.state().outgoing?.status !== 'accepted'; n++) await settle(20);
    }
    devs.push(dev);
  }
  await settle(20);
  for (const dev of devs) for (const other of devs) if (dev !== other) dev.numbers.take({ users: other.numbers.users(), devices: other.numbers.devices() });
  for (const dev of devs) for (const other of devs) assert.ok(live(dev, keyOf(other)), `${dev.name} lists ${other.name}`);
  later(HOUR, ...devs);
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

/** `on` meets the device that shows `row`. */
export async function meets(on: Dev, row: SignedRow): Promise<void> {
  const { key, ref, kind } = row.device;
  assert.equal(await admitByRow({ db: on.db, numbers: on.numbers, log: silentLog, clock: on.clock }, [row], key, ref, kind === 'phone' ? 'phone' : 'pc'), true, `${on.name} lets it in`);
}
