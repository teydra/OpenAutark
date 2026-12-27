// A phone's side of the pairing as RemotePair.java sends it (remote1, remote2, remote3, remoteName, remoteCancel), for the tests of the
// company island. Owns: these messages. Never: a link afterwards – the mesh rig links PCs only.

import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { sas } from '../../../src/shared/link/index.ts';
import { sealAbout, type About } from '../../../src/shared/company/index.ts';
import { shows, type Dev } from './rig.ts';

export type Body = Record<string, unknown>;
export interface PhoneKeys { publicKey: KeyObject; privateKey: KeyObject }
export const phoneKeys = (): PhoneKeys => generateKeyPairSync('ed25519');

let phones = 0;
/** What a new phone says about itself in remote1. */
export const phoneInfo = (keys: PhoneKeys) => ({ id: `dev_phone00000${++phones}0`, name: 'Pixel', kind: 'phone', pub: keys.publicKey.export({ format: 'jwk' }).x!, addresses: [] as string[] });

/** remote1 and remote2 of a phone; `account` goes along in remote2, `mine`: with the My ID instead of the Company ID, `keys`: a phone that kept its key, `more`: goes along in remote2 as it is, `address`: where it comes from. `wait` may say what the phone says about itself (an app since 22.12.2026). */
export async function ask(dev: Dev, account?: { name: string; new: boolean; mac?: string }, mine = false, keys: PhoneKeys = phoneKeys(), more: Body = {}, address?: string) {
  const info = phoneInfo(keys);
  const from = address ?? `10.0.1.${phones}`;
  const eph = await sas.newEphemeral();
  const send = async (body: Body) => JSON.parse(JSON.stringify(await dev.remote.handle(body, { address: from }))) as Body;
  const first = await send({ kind: 'remote1', v: 2, accountPhone: true, device: info, eph: b64url(eph.pub), code: mine ? dev.company.ids().myId : dev.company.ids().companyId });
  const ephA = sas.bytesOf(first.eph)!;
  const session = first.session as string;
  const t = await sas.transcript(first.device as never, info as never, ephA, eph.pub, first.commit as string, mine ? `personal:${first.user}` : 'company');
  const key = await sas.sessionKey(eph.privateKey, ephA, t);
  const named = account && { name: account.name, new: account.new, mac: account.mac ?? await sas.mac(key, 'remote-name', session, account.name, account.new) };
  const nb = sas.newNonce();
  const second = await send({ kind: 'remote2', session, nb: b64url(nb), sig: b64url(sign(null, sas.signedBytes('B', t), keys.privateKey)), ...named, ...more });
  const na = sas.bytesOf(second.na, 16);
  const code = na ? await sas.matchCode(t, na, nb) : '';
  shows.set(info.id, () => code);
  const wait = async (about?: About, said: Body = {}) => send({ kind: 'remote3', session, mac: await sas.mac(key, 'remote-wait', session), ...(about ? { about: await sealAbout(key, t, about) } : {}), ...said });
  /** What it takes as the answer to the four digits it made itself, for try `n` (its number stands in it from the second on). */
  const typed = (last: string, n = 1) => sas.mac(key, 'remote-typed', session, last, ...(n > 1 ? [n] : []));
  /** What it says in its next wait once the last four of try `n` were wrong. */
  const again = async (n: number) => ({ again: await sas.mac(key, 'remote-again', session, n) });
  const rename = async (name: string) => send({ kind: 'remoteName', session, name, mac: await sas.mac(key, 'remote-name', session, name) });
  const cancel = async () => send({ kind: 'remoteCancel', session, mac: await sas.mac(key, 'remote-cancel', session) });
  return { second, code, wait, typed, again, rename, cancel, pub: info.pub, id: info.id };
}