// A device of the sync rig (sync-net.ts) with a real vault, and a keychain whose faults a test switches.
// Owns: that rig. Never: a real keychain or a real secret.

import { randomBytes } from 'node:crypto';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { fakeHost } from './fakes.ts';
import { makePc, type Net, type Pc } from './sync-net.ts';

export type VaultPc = Pc & { vault: SecretVault; logs: unknown[] };

/** A device with a real vault on the fake keychain, its log kept; its sync takes the vault in at its next start (`pc.restart()`). */
export function withVault(net: Net, id: string, host: ReturnType<typeof fakeHost> = fakeHost()): VaultPc {
  const pc = makePc(net, id);
  const logs: unknown[] = [];
  const log = { debug: (...args: unknown[]) => logs.push(args), info: (...args: unknown[]) => logs.push(args), warn: (...args: unknown[]) => logs.push(args), error: (...args: unknown[]) => logs.push(args) };
  const vault = new SecretVault({ db: pc.h.db, host, clock: pc.h.clock, log });
  Object.assign(pc.h.services, { secrets: vault, host, log });
  return Object.assign(pc, { vault, logs });
}

/** All a device keeps or says outside its vault: its log, the kv store, the change list and the methods called. */
export const all = (pc: VaultPc, net: Net) => JSON.stringify(pc.logs) + JSON.stringify(pc.h.db.all('SELECT * FROM kv')) + JSON.stringify(pc.h.db.all('SELECT * FROM feed')) + JSON.stringify(net.calls.map((call) => call.method));

/**
 * A keychain like the real one: each save has a fresh nonce, a value opens only with the key it was sealed with. `key` seals,
 * `keys` open, `locked` fails both. Its errors quote `quote`, so a test sees whether an error's text gets out.
 */
export function keychain(quote: string) {
  const state = { key: 1, keys: new Set([1]), locked: false };
  const host = fakeHost();
  host.encrypt = async (plain) => {
    if (state.locked) throw new Error(`keychain locked ${quote}`);
    return Buffer.from(`${state.key}:${randomBytes(8).toString('hex')}:${Buffer.from(plain, 'utf8').toString('base64')}`);
  };
  host.decrypt = async (cipher) => {
    const [key, , sealed] = Buffer.from(cipher).toString('utf8').split(':');
    if (state.locked || !state.keys.has(Number(key))) throw new Error(`cannot decrypt ${quote}`);
    return Buffer.from(sealed, 'base64').toString('utf8');
  };
  /** The PC got a new keychain: what was sealed before no longer opens. */
  const replaced = () => { state.key++; state.keys = new Set([state.key]); };
  return Object.assign(state, { host, replaced });
}
