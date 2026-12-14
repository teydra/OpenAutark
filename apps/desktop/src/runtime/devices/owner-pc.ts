// Owns: the narrow, read-only identity check for the personal PC list.
// Never: creates a person, assigns a number or interprets a missing link role as owner.

import { HUMAN_ID } from '../../shared/ids.ts';
import type { Db } from '../db/database.ts';
import type { DeviceIdentity } from './identity.ts';
import { b64url } from './keys.ts';

/** Read before DeviceIdentity.load refreshes self, createNumbers fills gaps and createPeople
 * ensures a local human even on a member PC. Check the same stored facts again on every call.
 * A pre-switch employee can also be user 1. Exclude every other device row, even an unnumbered
 * or revoked one, without relying on the lossy legacy link decoder. */
export function storedOwnerPc(db: Db): string | undefined {
  try {
    const row = db.get<{ id: string; public_key: string; fingerprint: string }>(
      `SELECT d.id, d.public_key, d.fingerprint FROM devices d
       JOIN users u ON u.n = d.user_n JOIN people p ON p.id = u.ref
       WHERE d.self = 1 AND d.kind = 'pc' AND d.role = 'home' AND d.status = 'online'
         AND d.revoked_at IS NULL AND d.paired_at IS NULL AND d.comm_only = 0 AND d.allow = '{}'
         AND d.n = 1 AND d.added_at IS NOT NULL AND d.added_by IS NULL
         AND u.n = 1 AND u.ref = ? AND u.kind = 'human' AND u.added_by IS NULL AND u.facts IS NULL
         AND p.status = 'active' AND p.revoked_at IS NULL AND p.joined_at IS NOT NULL
         AND json_valid(p.scopes) AND json_type(p.scopes) = 'object' AND json_type(p.scopes, '$.role') IS NULL
         AND NOT EXISTS (SELECT 1 FROM devices other WHERE other.id <> d.id)
         AND NOT EXISTS (SELECT 1 FROM kv WHERE ns = 'company.employer')`, [HUMAN_ID]);
    if (row?.id && row.public_key && row.fingerprint) return JSON.stringify([row.id, row.public_key, row.fingerprint]);
  } catch { /* Missing or malformed identity disables this list alone. */ }
}

/** Only an existing match to the identity loaded by this runtime can accompany its window port. */
export function bootOwnerPc(stored: string | undefined, identity: Pick<DeviceIdentity, 'deviceId' | 'publicKey' | 'fingerprint'>): string | undefined {
  if (stored && identity.publicKey.length === 32
    && stored === JSON.stringify([identity.deviceId, b64url(identity.publicKey), identity.fingerprint])) return stored;
}
