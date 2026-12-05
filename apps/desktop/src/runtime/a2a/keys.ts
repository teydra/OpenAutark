// A2A keys: the bearer tokens of foreign agents that may send this PC tasks (settings a2a.inbound). A key is a row of the
// tokens table with kind 'a2a' (the pattern of bridges/external-agents.ts): only the sha256 of the token is stored, the
// token itself is shown once, and its scope names the skills it may ask for – one key, one skill set. Its member id
// ('ext:api:a2a-<hex>:<label>', shared/model/external-agents.ts) is the sender of its chat lines.
// Owns: making, finding, listing and revoking keys, and the per-key call limits.
// Never: stores or logs a token after createKey, compares tokens other than by their hash, or reads a task or a chat.

import { createHash, randomBytes } from 'node:crypto';
import { newId } from '../../shared/ids.ts';
import { A2A_KEY_PREFIX, EXTERNAL_AGENT_PREFIX, type A2aKeyInfo } from '../../shared/model/external-agents.ts';
import type { RuntimeServices } from '../contracts.ts';
import { externalLabel } from '../bridges/external-agents.ts';
import { RateLimiter } from '../http/security.ts';
import { markA2aData } from '../db/a2a-schema.ts';

const TOKEN_KIND = 'a2a';
const MINUTE = 60_000;

/** What a key may do and how often: calls a minute (every method), new messages a minute (they cost a turn), text size. */
export const A2A_LIMITS = { callsPerMinute: 60, messagesPerMinute: 10, bodyChars: 8000, requestBytes: 64 * 1024, keysMax: 20, skillsMax: 20 } as const;

type Services = Pick<RuntimeServices, 'db' | 'clock'>;
interface Row { id: string; device_id: string | null; scope: string; name: string; created_at: number; last_used_at: number | null; revoked_at: number | null }

/** The caller after authentication – everything the core knows of it. The transport that authenticated it is not its business. */
export interface Principal {
  keyId: string;
  /** The key's member id in the chat of each context. */
  memberId: string;
  label: string;
  skills: readonly string[];
}

const hashToken = (token: string) => createHash('sha256').update(token, 'utf8').digest('hex');

function scopeOf(row: Row): { label: string; skills: string[]; memberId: string } | undefined {
  try {
    const value = JSON.parse(row.scope) as { label?: unknown; skills?: unknown; memberId?: unknown };
    if (typeof value.label !== 'string' || typeof value.memberId !== 'string' || !Array.isArray(value.skills)) return undefined;
    return { label: value.label, memberId: value.memberId, skills: value.skills.filter((skill): skill is string => typeof skill === 'string') };
  } catch { return undefined; }
}

/** A new key for the foreign agent `label` with the skills it may ask for; the token comes back this once. */
export function createKey(s: Services, input: { label: string; skills: readonly string[] }): { keyId: string; memberId: string; token: string } {
  const label = externalLabel(input.label, 'A2A-agent');
  const skills = [...new Set(input.skills.map((skill) => skill.trim()).filter(Boolean))].slice(0, A2A_LIMITS.skillsMax);
  if (!skills.length) throw new Error('A key names at least one skill.');
  const live = s.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM tokens WHERE kind = ? AND revoked_at IS NULL', [TOKEN_KIND]);
  if (Number(live?.n ?? 0) >= A2A_LIMITS.keysMax) throw new Error(`At most ${A2A_LIMITS.keysMax} A2A keys are active; revoke one first.`);
  const keyId = `${A2A_KEY_PREFIX}${randomBytes(4).toString('hex')}`;
  const memberId = `${EXTERNAL_AGENT_PREFIX}${keyId}:${label}`;
  const token = `wfa_${randomBytes(32).toString('base64url')}`;
  const now = s.clock.now();
  s.db.tx(() => { // a key is A2A data: the data file is marked with it, so the Autark before A2A refuses it (db/a2a-schema.ts)
    s.db.run(
      'INSERT INTO tokens (id, device_id, kind, hash, scope, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [newId('tok', now), keyId, TOKEN_KIND, hashToken(token), JSON.stringify({ label, skills, memberId }), label, now],
    );
    markA2aData(s.db);
  });
  return { keyId, memberId, token };
}

/** The token's key: its principal, 'revoked' for a key that was taken back, undefined for none. */
export function authenticateKey(s: Services, token: string): Principal | 'revoked' | undefined {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return undefined;
  const row = s.db.get<Row>('SELECT id, device_id, scope, name, created_at, last_used_at, revoked_at FROM tokens WHERE hash = ? AND kind = ?', [hashToken(token), TOKEN_KIND]);
  if (!row || !row.device_id) return undefined;
  if (row.revoked_at !== null) return 'revoked';
  const scope = scopeOf(row);
  if (!scope) return undefined;
  s.db.run('UPDATE tokens SET last_used_at = ? WHERE id = ?', [s.clock.now(), row.id]);
  return { keyId: row.device_id, memberId: scope.memberId, label: scope.label, skills: scope.skills };
}

/** Every key, newest first (never a token). */
export function listKeys(s: Pick<Services, 'db'>): A2aKeyInfo[] {
  return s.db.all<Row>('SELECT id, device_id, scope, name, created_at, last_used_at, revoked_at FROM tokens WHERE kind = ? ORDER BY created_at DESC', [TOKEN_KIND]).flatMap((row) => {
    const scope = scopeOf(row);
    if (!scope || !row.device_id) return [];
    return [{ keyId: row.device_id, label: scope.label, skills: scope.skills, createdAt: Number(row.created_at), ...(row.last_used_at !== null ? { lastUsedAt: Number(row.last_used_at) } : {}), revoked: row.revoked_at !== null }];
  });
}

/** Takes the key back for good; its tasks stay (the person reads them), nothing new gets in. False when there was none live. */
export function revokeKey(s: Services, keyId: string): boolean {
  return s.db.run('UPDATE tokens SET revoked_at = ? WHERE kind = ? AND device_id = ? AND revoked_at IS NULL', [s.clock.now(), TOKEN_KIND, keyId]).changes > 0;
}

/** Calls and new messages a minute per key (in this process). */
export class KeyLimits {
  private readonly calls: RateLimiter;
  private readonly messages: RateLimiter;

  constructor(now: () => number = Date.now) {
    this.calls = new RateLimiter(A2A_LIMITS.callsPerMinute, MINUTE, now);
    this.messages = new RateLimiter(A2A_LIMITS.messagesPerMinute, MINUTE, now);
  }

  call(keyId: string): boolean { return this.calls.take(keyId); }
  message(keyId: string): boolean { return this.messages.take(keyId); }
}
