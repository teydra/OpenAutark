// A phone's side of the pairing as RemotePair.java sends it (remote1, remote2, remote3, remoteName), for the tests of the
// company island. Owns: these messages. Never: a link afterwards – the mesh rig links PCs only.

import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { sas } from '../../../src/shared/link/index.ts';
import { sealAbout, type About } from '../../../src/shared/company/index.ts';
import type { Dev } from './rig.ts';

export type Body = Record<string, unknown>;
export interface PhoneKeys { publicKey: KeyObject; privateKey: KeyObject }
export const phoneKeys = (): PhoneKeys => generateKeyPairSync('ed25519');

let phones = 0;

/** remote1 and remote2 of a phone; `account` goes along in remote2, `mine`: with the My ID instead of the Company ID, `keys`: a phone that kept its key, `more`: goes along in remote2 as it is. `wait` may say what the phone says about itself (an app since 22.12.2026). */
export async function ask(dev: Dev, account?: { name: string; new: boolean; mac?: string }, mine = false, keys: PhoneKeys = phoneKeys(), more: Body = {}) {
  const n = ++phones;
  const info = { id: `dev_phone00000${n}0`, name: 'Pixel', kind: 'phone', pub: keys.publicKey.export({ format: 'jwk' }).x!, addresses: [] };
  const eph = await sas.newEphemeral();
  const send = async (body: Body) => JSON.parse(JSON.stringify(await dev.remote.handle(body, { address: `10.0.1.${n}` }))) as Body;
  const first = await send({ kind: 'remote1', v: 2, accountPhone: true, device: info, eph: b64url(eph.pub), code: mine ? dev.company.ids().myId : dev.company.ids().companyId });
  const ephA = sas.bytesOf(first.eph)!;
  const session = first.session as string;
  const t = await sas.transcript(first.device as never, info as never, ephA, eph.pub, first.commit as string, mine ? `personal:${first.user}` : 'company');
  const key = await sas.sessionKey(eph.privateKey, ephA, t);
  const named = account && { name: account.name, new: account.new, mac: account.mac ?? await sas.mac(key, 'remote-name', session, account.name, account.new) };
  const second = await send({ kind: 'remote2', session, nb: b64url(sas.newNonce()), sig: b64url(sign(null, sas.signedBytes('B', t), keys.privateKey)), ...named, ...more });
  const wait = async (about?: About) => send({ kind: 'remote3', session, mac: await sas.mac(key, 'remote-wait', session), ...(about ? { about: await sealAbout(key, t, about) } : {}) });
  const rename = async (name: string) => send({ kind: 'remoteName', session, name, mac: await sas.mac(key, 'remote-name', session, name) });
  return { second, wait, rename, pub: info.pub, id: info.id };
}