// #504: the company's credit-only approval of an account (table account_credit_grant), written by an owner action
// (credit-owner.ts) or by a linked CEO PC (devices/sync/kinds/credit.ts) – an approval clicked once counts everywhere.
// Owns: that row and the key's fingerprint. Never: holds a key or decides whether this PC may use it.

import { createHmac } from 'node:crypto';
import type { Db } from '../db/database.ts';

/** `fingerprint` null: the owner removed the approval. `revision`: one per owner click. */
export interface CreditGrant { secretId: string; revision: string; salt: string | null; fingerprint: string | null }

const HEX = /^[0-9a-f]{64}$/;

/** The same on every PC that holds this key; without the salt and the key it says nothing. */
export const fingerprintOf = (salt: string, secretId: string, key: string): string =>
  createHmac('sha256', Buffer.from(salt, 'hex')).update(secretId).update('\0').update(key).digest('hex');

export function readGrant(db: Db, accountId: string): CreditGrant | undefined {
  const row = db.get<{ secret_id: string; revision: string; salt: string | null; fingerprint: string | null }>(
    'SELECT secret_id, revision, salt, fingerprint FROM account_credit_grant WHERE account_id = ?', [accountId]);
  return row ? { secretId: row.secret_id, revision: row.revision, salt: row.salt, fingerprint: row.fingerprint } : undefined;
}

export const grantIds = (db: Db): string[] => db.all<{ account_id: string }>('SELECT account_id FROM account_credit_grant').map((row) => row.account_id);

export function writeGrant(db: Db, accountId: string, grant: CreditGrant): void {
  db.run(`INSERT INTO account_credit_grant (account_id, secret_id, revision, salt, fingerprint) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(account_id) DO UPDATE SET secret_id = excluded.secret_id, revision = excluded.revision, salt = excluded.salt, fingerprint = excluded.fingerprint`,
  [accountId, grant.secretId, grant.revision, grant.salt, grant.fingerprint]);
}

/** A grant as it arrives from a linked PC; throws on anything else. */
export function grantFrom(state: Record<string, unknown>): CreditGrant {
  const { secretId, revision, salt, fingerprint } = state;
  const removed = salt === null && fingerprint === null;
  const approved = typeof salt === 'string' && HEX.test(salt) && typeof fingerprint === 'string' && HEX.test(fingerprint);
  if (typeof secretId !== 'string' || secretId.length > 200 || typeof revision !== 'string' || !revision || revision.length > 36 || !(removed || approved)) {
    throw new Error('not a credit approval');
  }
  return { secretId, revision, salt: salt as string | null, fingerprint: fingerprint as string | null };
}
