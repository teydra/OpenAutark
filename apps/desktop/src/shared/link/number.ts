// The 9 digits a key is found under at the meeting server: eight from a SHA-256, the ninth a Luhn check digit
// (shared/company/codes.ts: Company ID and My ID; ui/meeting/guest-code.ts: a meeting's guest link). The meeting server
// (services/remote-relay/src/protocol.ts) and the runtime (runtime/remote/id.ts) derive the same digits with Node.
// Owns: the derivation. Never: reads what a person typed, network, trust.

import { hex, readU32, utf8 } from '../bytes.ts';
import { luhnDigit } from '../model/remote.ts';
import { sha256 } from './crypto.ts';

/** The 9 digits of `text`: 8 from its SHA-256, then the Luhn check digit. */
export async function codeOf(text: string): Promise<string> {
  const digest = await sha256(utf8(text));
  const payload = String(readU32(digest, 0) * 4 + (digest[4] & 3)).padStart(10, '0').slice(-8);
  return payload + luhnDigit(payload);
}

/** The 9 digits of a raw Ed25519 public key. */
export const numberOfKey = async (pub: Uint8Array): Promise<string> => codeOf(`wf-remote-id-v1|${hex(await sha256(pub))}`);
