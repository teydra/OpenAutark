// A key of this device while the process runs (My ID, 23.12.2026): made, sealed for the record, and opened again.
// The key speaks only where it was made. A PC copied with its disk carries the record along, but not the mark of the machine
// (devices/own-mark.ts): there the key is `copied` and stays silent, or two PCs would be one device to all others. A PC that
// gives no mark is never taken for a copy.
// Why a key could not be sealed or opened stays unsaid: such an error could carry a piece of it.
// Owns: those steps, and the check of a signature. Never: what is signed (speaker.ts), the file (record.ts).

import { createHash, createPublicKey, type KeyObject } from 'node:crypto';
import { WorkforceError } from '../../shared/errors.ts';
import type { Verify } from '../../shared/person/index.ts';
import { b64url, exportPrivate, generateEd25519, importPrivate, rawPublic, signEd25519, verifyEd25519 } from '../devices/keys.ts';
import type { KeyRow } from './record.ts';
import type { Seal } from './seal.ts';

/** A key this process can sign with: its public half as a list spells it, and the private one. */
export interface Own { key: string; private: KeyObject }

export const verify: Verify = (key, text, sig) => verifyEd25519(key, Buffer.from(text, 'utf8'), sig);
export const signed = (by: KeyObject, text: string): string => b64url(signEd25519(by, Buffer.from(text, 'utf8')));

/** The mark of the machine as it stands beside a key: only who can use the key can compare it. */
const markFor = (own: KeyObject, mark: string): string => createHash('sha256').update(signed(own, `wf-person-mark-v1|${mark}`)).digest('hex');

/** A new key and its row, sealed and opened again once: one that will not open is found out now, not after the next start. */
export async function madeKey(seal: Seal, mark: string | undefined): Promise<{ own: Own; row: KeyRow }> {
  const pair = generateEd25519();
  const own = { key: b64url(rawPublic(pair.publicKey)), private: pair.privateKey };
  const plain = exportPrivate(pair.privateKey);
  let sealed: Uint8Array | undefined;
  try {
    sealed = await seal.seal(plain);
    if (await seal.open(sealed) !== plain) sealed = undefined;
  } catch { sealed = undefined; }
  if (!sealed) throw new WorkforceError('unavailable', 'This PC cannot keep a key safely right now. Try again.');
  return { own, row: { key: own.key, sealed, seal: seal.id, ...(mark ? { mark: markFor(own.private, mark) } : {}) } };
}

/** The key in `row`. 'sealed': it does not open here, now or ever. 'copied': it was made on another machine. */
export async function openedKey(row: KeyRow, seal: Seal, mark: string | undefined): Promise<Own | 'sealed' | 'copied'> {
  if (row.seal !== seal.id) return 'sealed';
  let own: KeyObject;
  try {
    own = importPrivate(await seal.open(row.sealed));
    if (b64url(rawPublic(createPublicKey(own))) !== row.key) return 'sealed';
  } catch { return 'sealed'; }
  return row.mark && mark && markFor(own, mark) !== row.mark ? 'copied' : { key: row.key, private: own };
}
