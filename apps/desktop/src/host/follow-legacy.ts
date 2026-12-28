// A tap interrupted in versions that saved the key, lists, signed row and first run separately.
// Owns: recognising the two resumable cuts. Never: admits, removes, or changes any company.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { stripJsonc } from '../shared/jsonc.ts';
import { LOCAL_PROFILE_FILE, REMOVED_FILE } from '../shared/model/companies.ts';
import type { FollowMark } from './company-loading.ts';

export interface Interrupted {
  device: string;
  place?: { user: number; device: number };
  /** A signed row already saved by the old grant: finish onboarding, no new admission. */
  onboard?: true;
}

/** Autark ended between making this database and preparing it: all its tables but `meta` come in one step (runtime/db/migrate.ts).
 *  It holds nothing, and no other PC was asked from here: this device had no name yet. */
export const unprepared = (db: DatabaseSync): boolean => !db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name <> 'meta'").get();

export function setUpBefore(dir: string, db: DatabaseSync): boolean {
  if (db.prepare("SELECT 1 FROM kv WHERE ns = 'company.state' AND key = 'setUp'").get()) return true;
  const settings = path.join(dir, 'settings.json');
  return existsSync(settings) && JSON.parse(stripJsonc(readFileSync(settings, 'utf8')))?.onboarding?.step === 'done';
}

const legacy = (mark: FollowMark): boolean => !!mark.recover || !(mark.operation || mark.holder || mark.pressed || mark.asked || mark.device);

/** The old mark had only key and from. A retry preserves the original device even if it is interrupted too. */
export function interrupted(dir: string, db: DatabaseSync, mark: FollowMark): Interrupted | undefined {
  if (!legacy(mark) || existsSync(path.join(dir, REMOVED_FILE)) || unprepared(db) || setUpBefore(dir, db)) return;
  return oldGrant(dir, db, mark);
}

/** Older versions finished setup *before* withdrawing the previous leave, then dialled.
 * A signed tap with no pull may still owe that withdrawal even after setup or local removal.
 * A staged tap is covered by 'withdrawing' until settled; never fence a later leave on its account. */
export function legacyWithdrawal(dir: string, db: DatabaseSync, mark: FollowMark): boolean {
  if (!legacy(mark) || unprepared(db) || (setUpBefore(dir, db) && db.prepare("SELECT 1 FROM kv WHERE ns = 'sync.pos'").get())) return false;
  const staged = db.prepare("SELECT value FROM kv WHERE ns = 'company' AND key = 'withdrawal-staged'").get();
  return (!staged || JSON.parse(String(staged.value)) !== mark.key) && !!oldGrant(dir, db, mark)?.onboard;
}

function oldGrant(dir: string, db: DatabaseSync, mark: FollowMark): Interrupted | undefined {
  const binding = path.join(dir, LOCAL_PROFILE_FILE);
  if (!existsSync(binding) || JSON.parse(readFileSync(binding, 'utf8'))?.start !== 'join') return;
  const saved = (ns: string, key: string) => JSON.parse(String(db.prepare('SELECT value FROM kv WHERE ns = ? AND key = ?').get(ns, key)?.value ?? 'null'));
  const key = saved('company', 'key');
  if (key?.pub !== mark.key || !key.cipher || saved('company', 'joining') || saved('company', 'loading') || saved('company', 'removed-here')) return;
  const identity = saved('device', 'identity');
  const self = db.prepare("SELECT id, public_key, paired_at, user_n, n FROM devices WHERE self = 1 AND kind = 'pc' AND revoked_at IS NULL").get();
  if (!self || !identity?.privateCipher || identity.deviceId !== self.id || !identity.publicKey || identity.publicKey !== self.public_key ||
      (mark.device && mark.device !== identity.publicKey)) return;
  const device: string = identity.publicKey;
  const joined = self.paired_at != null && !!self.user_n && !!self.n &&
    !!db.prepare("SELECT 1 FROM devices WHERE self = 0 AND kind = 'pc' AND revoked_at IS NULL AND status <> 'revoked'").get();
  const rows = saved('company', 'rows');
  if (rows) {
    if (joined && Array.isArray(rows) && rows.some((row) => row?.device?.key === device && row.device.ref === self.id &&
        row.device.n === self.n && row.device.user === self.user_n)) return { device, onboard: true };
    return;
  }
  if (db.prepare("SELECT 1 FROM kv WHERE ns = 'sync.pos'").get()) return;
  if (!joined) {
    if (self.paired_at != null || db.prepare('SELECT 1 FROM devices WHERE self = 0').get()) return;
    return { device };
  }
  // settleRows can already have written some or all addresses before the signed row.
  // They identify no holder. Only a repeat of the very same place can complete this tap.
  if (db.prepare(`SELECT 1 FROM devices WHERE self = 0 AND
    (last_seen_at IS NOT NULL OR status NOT IN ('offline', 'revoked'))`).get()) return;
  return { device, place: { user: Number(self.user_n), device: Number(self.n) } };
}
