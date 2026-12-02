// Tokens of people (F-52) in the one token store (`tokens`): device tokens (kind 'person') of a person's browser from before
// P5 that still signs in to the PC's own address with one (no pairing issues one any more: a phone links by its key, P8).
// The scope column holds {personId}; only the sha256 of a token is stored, the plain value is handed out once. Rows of the
// old invite tickets (kind 'person-invite') are never made any more; revokeAll/removeAll still clear a person's leftover ones.
// One company (02.12.2026): every such browser is a device of the company – a row of the devices list with its number, as
// the person's (migration 127 gave one to each that lived in the tokens table only; `issue` makes it with the token), so a
// person's devices are their device rows, one list.
// F14: a person who never joined is removed with their rows (removeAll).
// Owns: issuing, checking, listing, revoking and removing those rows. Never: logs or keeps plain tokens, issues anything for the owner, or touches the device tokens of the owner's phones.

import { createHash, randomBytes } from 'node:crypto';
import { newId } from '../../shared/ids.ts';
import type { PersonDevice } from '../../shared/model/people.ts';
import type { Clock } from '../contracts.ts';
import { json, toJson, type Db } from '../db/database.ts';
import { DevicesRepo } from '../devices/repo.ts';
import { hashToken } from '../pwa/tokens.ts';

/** The kind of the old invite tickets (no longer issued): only cleared with a person's other tokens. */
const INVITE = 'person-invite';
const DEVICE = 'person';

interface Row {
  id: string; device_id: string | null; kind: string; hash: string; scope: string; name: string | null;
  created_at: number; expires_at: number | null; last_used_at: number | null; revoked_at: number | null;
}

const personOf = (row: Row): string => String(json<{ personId?: unknown }>(row.scope, {}).personId ?? '');
const plausible = (value: unknown): value is string => typeof value === 'string' && value.length >= 20 && value.length <= 200;

/**
 * The devices row of a browser that signs in with a token (`personId`: a person's; none: the owner's) – through the one
 * door every device comes in by (devices/repo.ts upsert, which gives it its number as that person's device). A row that is
 * there already is left as it is.
 */
export function browserRow(db: Db, browser: { deviceId: string; personId?: string; name: string; at: number; lastSeenAt?: number }): void {
  const repo = new DevicesRepo(db);
  if (repo.get(browser.deviceId)) return;
  repo.upsert({
    id: browser.deviceId, name: browser.name.slice(0, 60) || 'Browser', kind: 'browser', role: 'client',
    fingerprint: createHash('sha256').update(browser.deviceId).digest('hex'), addresses: [], caps: {}, status: 'offline', self: false,
    pairedAt: browser.at, ...(browser.lastSeenAt !== undefined ? { lastSeenAt: browser.lastSeenAt } : {}), ...(browser.personId ? { personId: browser.personId } : {}),
  });
}

export class PersonTokens {
  private readonly db: Db;
  private readonly clock: Clock;

  constructor(db: Db, clock: Clock) {
    this.db = db;
    this.clock = clock;
  }

  /** A device token for a person's browser (plain value once), with its row in the devices list – the person's device, numbered. */
  issue(personId: string, name: string): { token: string; tokenId: string; deviceId: string } {
    const now = this.clock.now();
    const token = randomBytes(32).toString('base64url');
    const tokenId = newId('tok', now);
    const deviceId = newId('dev', now);
    this.db.tx(() => {
      this.db.run('INSERT INTO tokens (id, device_id, kind, hash, scope, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [tokenId, deviceId, DEVICE, hashToken(token), toJson({ personId }), name.slice(0, 60), now]);
      browserRow(this.db, { deviceId, personId, name, at: now });
    });
    return { token, tokenId, deviceId };
  }

  /** A presented token → its person and device (undefined = not a live person token). */
  authenticate(token: unknown): { personId: string; deviceId: string; tokenId: string } | undefined {
    if (!plausible(token)) return undefined;
    const row = this.db.get<Row>('SELECT * FROM tokens WHERE hash = ? AND kind = ?', [hashToken(token), DEVICE]);
    if (!row || row.revoked_at !== null || !row.device_id) return undefined;
    const personId = personOf(row);
    if (!personId) return undefined;
    this.db.run('UPDATE tokens SET last_used_at = ? WHERE id = ?', [this.clock.now(), row.id]);
    return { personId, deviceId: row.device_id, tokenId: row.id };
  }

  /** True when the token is a person token that was revoked (the page shows "removed"). */
  isRevoked(token: unknown): boolean {
    if (!plausible(token)) return false;
    const row = this.db.get<Row>('SELECT revoked_at FROM tokens WHERE hash = ? AND kind = ?', [hashToken(token), DEVICE]);
    return Boolean(row && row.revoked_at !== null);
  }

  /** Still live: the token row of a connection (checked on every call of a person). */
  live(tokenId: string): boolean {
    return Boolean(this.db.get(`SELECT 1 FROM tokens WHERE id = ? AND kind = ? AND revoked_at IS NULL`, [tokenId, DEVICE]));
  }

  /** identity-sync P8: a person's phone on its link (no token): its device row is there and not removed. */
  deviceLive(deviceId: string): boolean {
    return Boolean(this.db.get(`SELECT 1 FROM devices WHERE id = ? AND revoked_at IS NULL AND status != 'revoked'`, [deviceId]));
  }

  /**
   * A person's phones and browsers: their device rows (identity-sync P8 – a phone accepted for the person holds no token,
   * its row names the person; a browser that signs in with a person token has its row too, one company 02.12.2026).
   */
  devices(personId: string): PersonDevice[] {
    const rows = this.db.all<{ id: string; name: string; paired_at: number | null; last_seen_at: number | null }>(
      `SELECT id, name, paired_at, last_seen_at FROM devices WHERE kind IN ('phone', 'browser') AND revoked_at IS NULL AND status != 'revoked'
         AND json_extract(allow, '$.personId') = ? ORDER BY paired_at`, [personId]);
    return rows.map((row) => ({ id: row.id, name: row.name || 'Phone', createdAt: Number(row.paired_at ?? 0), ...(row.last_seen_at !== null ? { lastSeenAt: Number(row.last_seen_at) } : {}) }));
  }

  /** Revokes one device of a person – its row and any token; returns how many ended. */
  revokeDevice(personId: string, deviceId: string): number {
    const now = this.clock.now();
    const tokens = this.db.run(`UPDATE tokens SET revoked_at = ? WHERE kind = ? AND device_id = ? AND revoked_at IS NULL AND json_extract(scope, '$.personId') = ?`,
      [now, DEVICE, deviceId, personId]).changes;
    const rows = this.db.run(`UPDATE devices SET status = 'revoked', revoked_at = ? WHERE id = ? AND kind IN ('phone', 'browser') AND revoked_at IS NULL AND json_extract(allow, '$.personId') = ?`,
      [now, deviceId, personId]).changes;
    return tokens + rows;
  }

  /** Every device token of a person ends (revocation; a leftover invite with them). Their phones' links end by the person's
   *  status – a revoked person's phone gets no scope (devices/phones/scope.ts). */
  revokeAll(personId: string): number {
    return this.db.run(`UPDATE tokens SET revoked_at = ? WHERE kind IN (?, ?) AND revoked_at IS NULL AND json_extract(scope, '$.personId') = ?`,
      [this.clock.now(), DEVICE, INVITE, personId]).changes;
  }

  /** F14: every token row of a person goes (a removed person); returns how many. */
  removeAll(personId: string): number {
    return this.db.run(`DELETE FROM tokens WHERE kind IN (?, ?) AND json_extract(scope, '$.personId') = ?`, [DEVICE, INVITE, personId]).changes;
  }
}
