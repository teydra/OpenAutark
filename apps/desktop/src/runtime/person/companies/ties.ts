// A tie says which key of the person's list and which device in a company are the same device. Each signs the WHOLE
// pair and where it belongs. A tie outlives either membership: it says who, never who may join or who is still in.
// Owns: the two signed texts and their checks. Never: the lists or where the ties are kept.

import { isKey, isSig, signedBy } from '../../../shared/person/index.ts';
import { b64url } from '../../devices/keys.ts';
import { verify } from '../own.ts';

export interface Pair { company: string; person: string; device: string; ref: string }
export interface HalfTie extends Pair { byDevice: string }
export interface Tie extends HalfTie { byPerson: string }
export interface Identity { publicKey: Uint8Array; sign(data: Uint8Array): Uint8Array }

export const tieText = (side: 'device' | 'person', { company, person, device, ref }: Pair): string =>
  ['autark-tie-1', side, company, person, device, ref].join('\n');

/** In the company's own process. */
export function halfTie(identity: Identity, company: string, person: string, ref: string): HalfTie {
  const pair = { company, person, device: b64url(identity.publicKey), ref };
  return { ...pair, byDevice: b64url(identity.sign(Buffer.from(tieText('device', pair)))) };
}

/** Return only the fields of the tie; no other words travel with it. */
function halfOf(value: unknown): HalfTie | undefined {
  const { company, person, device, ref, byDevice } = (value ?? {}) as Partial<HalfTie>;
  if (!isKey(company) || !isKey(person) || !isKey(device) || typeof ref !== 'string' || !/^[\x21-\x7e]{1,128}$/.test(ref) || !isSig(byDevice)) return undefined;
  const half = { company, person, device, ref, byDevice };
  return signedBy(verify, device, tieText('device', half), byDevice) ? half : undefined;
}

/** In the process that speaks for this person key, with the half from this company of this local profile. */
export function finishTie(value: unknown, sign: (data: Uint8Array) => string): Tie | undefined {
  const half = halfOf(value);
  if (!half) return undefined;
  const byPerson = sign(Buffer.from(tieText('person', half)));
  return signedBy(verify, half.person, tieText('person', half), byPerson) ? { ...half, byPerson } : undefined;
}

export function tieOf(value: unknown): Tie | undefined {
  const half = halfOf(value);
  const { byPerson } = (value ?? {}) as Partial<Tie>;
  return half && isSig(byPerson) && signedBy(verify, half.person, tieText('person', half), byPerson) ? { ...half, byPerson } : undefined;
}
