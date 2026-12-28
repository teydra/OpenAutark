// The tap belongs to one folder, one holder and one introduction on that holder's line.
// Owns: the signed request and its checks in BOTH processes. Never: taking a peer's word for the line or membership.

import { isKey, signedBy } from '../../../shared/person/index.ts';
import { DEVICE_ID } from '../../devices/pair-proof.ts';
import { verify } from '../own.ts';
import { tieOf, type Tie } from './ties.ts';

export interface Load {
  company: string; holder: string; person: string; device: string; kind: 'pc' | 'phone';
  n: string; id: string; name: string; ref: string; tie: Tie; sig: string; agent?: string;
}

export const loadText = ({ company, holder, person, device, kind, n, id }: Omit<Load, 'sig'>): string =>
  ['autark-load-1', company, holder, person, device, kind, n, id].join('\n');

export function signLoad(load: Omit<Load, 'sig'>, sign: (bytes: Uint8Array) => string): Load {
  return { ...load, sig: sign(Buffer.from(loadText(load))) };
}

const random = (s: unknown): s is string => typeof s === 'string' && /^[a-zA-Z0-9_-]{22}$/.test(s);
const label = (s: unknown): s is string => typeof s === 'string' && !!s.trim() && s.length <= 60 && !/[\x00-\x1f\x7f]/.test(s);

/** The ref is covered by BOTH tie signatures. Name and agent are display words only. */
export function askOk(value: unknown, peer: string, me: string, here: string, nonce: string | undefined): Load | undefined {
  const { company, holder, person, device, kind, n, id, name, ref, sig, agent } = (value ?? {}) as Partial<Load>;
  if (!random(n) || !random(id) || n !== nonce || holder !== me || !isKey(holder) || person !== peer || person === holder) return;
  if (company !== here || !isKey(company) || !isKey(device) || (kind !== 'pc' && kind !== 'phone') || !sig) return;
  if (typeof ref !== 'string' || !DEVICE_ID.test(ref) || !label(name) || (agent !== undefined && !label(agent))) return;
  const tie = tieOf((value as Load).tie);
  if (!tie || tie.person !== person || tie.company !== company || tie.device !== device || tie.ref !== ref) return;
  const ask = { company, holder, person, device, kind, n, id, name, ref, tie, sig, ...(agent ? { agent } : {}) } satisfies Load;
  return signedBy(verify, person, loadText(ask), sig) ? ask : undefined;
}
