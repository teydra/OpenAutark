// Two companies with one number (test/fixtures/same-number-companies.json): devices of the pairing rig (rig.ts) that hold
// the key of the first or the second one, so both answer to the same Company ID.
// Owns: these devices. Never: assertions.

import { readFileSync } from 'node:fs';
import { CompanyKeys, type KeyGrant } from '../../../src/runtime/company/keys.ts';
import { ManualClock, fakeHost, memoryDb, silentLog } from '../devices/fakes.ts';
import type { Dev, World } from './rig.ts';

const { companies } = JSON.parse(readFileSync(new URL('../../fixtures/same-number-companies.json', import.meta.url), 'utf8')) as {
  companies: Array<{ seed: string; pub: string; companyId: string }>;
};
const PKCS8_ED25519 = Buffer.from('302e020100300506032b657004220420', 'hex'); // stands before a raw seed

/** The Company ID both have. */
export const NUMBER = companies[0]!.companyId;
/** Their two keys (raw public key, base64url). */
export const KEYS = companies.map((company) => company.pub);

/** The key of one of the two, as a device keeps it. */
export const keyOf = (at: 0 | 1): KeyGrant => ({
  pub: companies[at]!.pub, pkcs8: Buffer.concat([PKCS8_ED25519, Buffer.from(companies[at]!.seed, 'base64url')]).toString('base64'), gen: 0, madeAt: 0,
});

/** A device of the first or the second company. */
export async function addOf(world: World, at: 0 | 1, name: string, address: string): Promise<Dev> {
  const db = memoryDb();
  await new CompanyKeys({ db, host: fakeHost(), clock: new ManualClock(), log: silentLog }).take(keyOf(at));
  return world.add(name, address, { db });
}
