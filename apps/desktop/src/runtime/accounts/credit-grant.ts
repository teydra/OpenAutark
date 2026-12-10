// #504: the company's credit-only approval of an account (table account_credit_grant), written by an owner action
// (credit-owner.ts) or by a linked CEO PC (devices/sync/kinds/credit.ts) – an approval clicked once counts everywhere.
// Owns: that row and the key's fingerprint. Never: holds a key or decides whether this PC may use it.

import { createHmac } from 'node:crypto';
import { json, type Db } from '../db/database.ts';

/** Who gave or removed an approval: the person, or in Trust AI mode a named agent. */
export interface Approver { kind: 'person' | 'agent'; id?: string; name: string }

/** `fingerprint` null: the approval was removed. `revision`: one per click. `by`/`at`: absent when nobody is named. */
export interface CreditGrant { secretId: string; revision: string; salt: string | null; fingerprint: string | null; by?: Approver; at?: number }

const HEX = /^[0-9a-f]{64}$/;

/** The same on every PC that holds this key; without the salt and the key it says nothing. */
export const fingerprintOf = (salt: string, secretId: string, key: string): string =>
  createHmac('sha256', Buffer.from(salt, 'hex')).update(secretId).update('\0').update(key).digest('hex');

export function readGrant(db: Db, accountId: string): CreditGrant | undefined {
  const row = db.get<{ secret_id: string; revision: string; salt: string | null; fingerprint: string | null; approver: string | null; at: number | null }>(
    'SELECT secret_id, revision, salt, fingerprint, approver, at FROM account_credit_grant WHERE account_id = ?', [accountId]);
  if (!row) return undefined;
  const by = approverFrom(json(row.approver, undefined));
  return { secretId: row.secret_id, revision: row.revision, salt: row.salt, fingerprint: row.fingerprint, ...(by ? { by } : {}), ...(row.at === null ? {} : { at: row.at }) };
}

/** A well-formed approver of a stored or arriving grant, else undefined (it only names someone, it grants nothing). */
function approverFrom(value: unknown): Approver | undefined {
  const { kind, id, name } = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  if ((kind !== 'person' && kind !== 'agent') || typeof name !== 'string' || !name || name.length > 200) return undefined;
  return { kind, name, ...(typeof id === 'string' && id.length <= 128 ? { id } : {}) };
}

export const grantIds = (db: Db): string[] => db.all<{ account_id: string }>('SELECT account_id FROM account_credit_grant').map((row) => row.account_id);

export function writeGrant(db: Db, accountId: string, grant: CreditGrant): void {
  db.run(`INSERT INTO account_credit_grant (account_id, secret_id, revision, salt, fingerprint, approver, at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(account_id) DO UPDATE SET secret_id = excluded.secret_id, revision = excluded.revision, salt = excluded.salt,
      fingerprint = excluded.fingerprint, approver = excluded.approver, at = excluded.at`,
  [accountId, grant.secretId, grant.revision, grant.salt, grant.fingerprint, grant.by ? JSON.stringify(grant.by) : null, grant.at ?? null]);
}

/** A grant as it arrives from a linked PC; throws on anything else. */
export function grantFrom(state: Record<string, unknown>): CreditGrant {
  const { secretId, revision, salt, fingerprint, at } = state;
  const by = approverFrom(state.by);
  const removed = salt === null && fingerprint === null;
  const approved = typeof salt === 'string' && HEX.test(salt) && typeof fingerprint === 'string' && HEX.test(fingerprint);
  if (typeof secretId !== 'string' || secretId.length > 200 || typeof revision !== 'string' || !revision || revision.length > 36 || !(removed || approved)) {
    throw new Error('not a credit approval');
  }
  return {
    secretId, revision, salt: salt as string | null, fingerprint: fingerprint as string | null,
    ...(by ? { by } : {}), ...(typeof at === 'number' && Number.isSafeInteger(at) && at > 0 ? { at } : {}),
  };
}
