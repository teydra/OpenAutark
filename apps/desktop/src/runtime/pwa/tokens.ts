// Device tokens of the owner's phones: one per phone accepted by Remote ID (pwa/service.ts pairPhone, issueDevice). Only
// the sha256 hash of a token is stored (`tokens` table); the plain value travels once, sealed in the accepted answer. A
// paired phone is the owner's: every device token carries FULL_ACCESS (one tier – older rows with a narrower `scope` are
// read as full too, except 'permissions': a token issued before B-078 keeps what it had, capabilitiesOf). B-078:
// FULL_ACCESS holds 'permissions' too – it counts only on a secure transport (rpc/table.ts), which the phone app's
// loopback stream is. People's devices use people/tokens.ts.
// Owns: issuing, authenticating (→ ClientScope) and revoking these tokens. Never: logs or persists plain tokens, or grants
// owner scope.

import { createHash, randomBytes } from 'node:crypto';
import type { Clock } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { toJson } from '../db/database.ts';
import { newId } from '../../shared/ids.ts';
import type { ClientScope, DeviceCapability } from '../../shared/api/protocol.ts';

export type { DeviceCapability };
/** What a paired phone may do: everything a device scope knows. */
export const FULL_ACCESS: DeviceCapability[] = ['todo', 'chat', 'tasks', 'settings', 'manage', 'permissions'];

/**
 * A token's capabilities as issued: a narrower older row reads as full (one tier), but 'permissions' (secrets, plans)
 * counts only when the row was issued with it (B-078 on) – a token from before keeps what it had then.
 */
export function capabilitiesOf(scope: string): DeviceCapability[] {
  let stored: unknown;
  try { stored = JSON.parse(scope); } catch { stored = []; }
  const withPermissions = Array.isArray(stored) && stored.includes('permissions');
  return FULL_ACCESS.filter((capability) => capability !== 'permissions' || withPermissions);
}

interface TokenRow {
  id: string;
  device_id: string | null;
  kind: string;
  hash: string;
  scope: string;
  name: string | null;
  created_at: number;
  expires_at: number | null;
  last_used_at: number | null;
  revoked_at: number | null;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export class TokenService {
  private readonly db: Db;
  private readonly clock: Clock;

  constructor(db: Db, clock: Clock) {
    this.db = db;
    this.clock = clock;
  }

  /** A new device token for a phone accepted on this PC (paired by Remote ID and code); plain, shown once. */
  issueDevice(deviceId: string, name?: string): string {
    const now = this.clock.now();
    const token = randomBytes(32).toString('base64url');
    this.db.run(
      'INSERT INTO tokens (id, device_id, kind, hash, scope, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [newId('tok', now), deviceId, 'device', hashToken(token), toJson(FULL_ACCESS), name ?? null, now],
    );
    return token;
  }

  /** True when `token` is a device token that was revoked (the phone was removed). */
  isRevoked(token: string): boolean {
    if (typeof token !== 'string' || token.length < 20 || token.length > 200) return false;
    const row = this.db.get<TokenRow>(`SELECT * FROM tokens WHERE hash = ? AND kind = 'device'`, [hashToken(token)]);
    return Boolean(row && row.revoked_at !== null);
  }

  /** Maps a presented device token to its scope (undefined = reject). The transport adds `secure`. */
  authenticate(token: string): ClientScope | undefined {
    if (typeof token !== 'string' || token.length < 20 || token.length > 200) return undefined;
    const row = this.db.get<TokenRow>(`SELECT * FROM tokens WHERE hash = ? AND kind = 'device'`, [hashToken(token)]);
    const now = this.clock.now();
    if (!row || !row.device_id || row.revoked_at !== null || (row.expires_at !== null && Number(row.expires_at) <= now)) return undefined;
    this.db.run('UPDATE tokens SET last_used_at = ? WHERE id = ?', [now, row.id]);
    return { kind: 'device', deviceId: row.device_id, capabilities: capabilitiesOf(row.scope) };
  }

  revokeDevice(deviceId: string): number {
    return this.db.run('UPDATE tokens SET revoked_at = ? WHERE device_id = ? AND revoked_at IS NULL', [this.clock.now(), deviceId]).changes;
  }
}
