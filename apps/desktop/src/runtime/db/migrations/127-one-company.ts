// Migration 127 (one company, 02.12.2026: equal devices and equal users, one numbers list):
// - `users.facts` – what a user's own record says (name, role, title, status) as it arrived from another device, read only
//   where that record is not on this device: a member's device names the CEO and the colleagues by it, a CEO's device a
//   member's own agents (runtime/numbers/entries.ts) – no more "CEO" or a record id;
// - a browser that signs in with a token but lived in the tokens table only becomes a row of the devices list – numbered
//   as its person's device (or the owner's, for an owner's token) through the one door (people/tokens.ts browserRow);
// - a phone paired for a person before P8, whose person lived in its token row only, carries that person on its row
//   (`allow.personId`) and is that person's device in the list – P4 numbered it as the owner's, so P8 gave it the owner's
//   scope (devices/phones/scope.ts);
// - the vectors the sync kept of "another company's" stamps (device -n) go: every link is one company's now.
// Owns: those steps, in this migration's one transaction. Never: changes an id, a token or a number of anything else.

import type { Db } from '../database.ts';
import { json } from '../database.ts';
import { browserRow } from '../../people/tokens.ts';

export const sql = `
ALTER TABLE users ADD COLUMN facts TEXT;
DELETE FROM sync_seen WHERE device < 0;
`;

interface TokenRow { device_id: string; kind: string; scope: string; name: string | null; created_at: number; last_used_at: number | null }

export function run(db: Db): void {
  const tokens = db.all<TokenRow>(`SELECT device_id, kind, scope, name, created_at, last_used_at FROM tokens
    WHERE kind IN ('device', 'person') AND revoked_at IS NULL AND device_id IS NOT NULL ORDER BY created_at`);
  for (const token of tokens) {
    const personId = token.kind === 'person' ? json<{ personId?: unknown }>(token.scope, {}).personId : undefined;
    const person = typeof personId === 'string' && personId ? personId : undefined;
    const row = db.get<{ kind: string; allow: string; revoked_at: number | null }>('SELECT kind, allow, revoked_at FROM devices WHERE id = ?', [token.device_id]);
    if (!row) {
      browserRow(db, { deviceId: token.device_id, ...(person ? { personId: person } : {}), name: token.name ?? 'Browser', at: Number(token.created_at), ...(token.last_used_at !== null ? { lastSeenAt: Number(token.last_used_at) } : {}) });
      continue;
    }
    const allow = json<Record<string, unknown>>(row.allow, {});
    if (!person || row.revoked_at !== null || (row.kind !== 'phone' && row.kind !== 'browser') || allow.personId) continue;
    const user = db.get<{ n: number }>('SELECT n FROM users WHERE ref = ?', [person])?.n;
    db.run('UPDATE devices SET allow = ?, user_n = COALESCE(?, user_n) WHERE id = ?', [JSON.stringify({ ...allow, personId: person }), user ?? null, token.device_id]);
  }
}
