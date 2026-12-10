// Accounts table repository.
// Owns: row ↔ Account mapping, the few queries AccountService needs and the log line of an added or removed row (id and provider only).
// Never: stores secrets (only `secret_id` references and, for auth 'env', the variable's name in
// `env_var`) or emits events.

import type { Db, Row } from '../db/database.ts';
import { bool, int, json, toJson } from '../db/database.ts';
import type { Account } from '../../shared/model/providers.ts';
import type { Logger } from '../contracts.ts';

// SQL reads effective state, not the legacy writable column. It contains no key, hash or proof in its result.
const ACCOUNT_VIEW = `SELECT a.*,
  EXISTS (SELECT 1 FROM account_credit_owner o WHERE o.account_id = a.id AND o.proof IS NOT NULL) AS credit_owner,
  (SELECT json_object('by', json_extract(g.approver, '$.kind'), 'name', json_extract(g.approver, '$.name'), 'at', g.at)
    FROM account_credit_grant g JOIN account_credit_owner o ON o.account_id = g.account_id AND o.revision = g.revision
    WHERE g.account_id = a.id AND o.proof IS NOT NULL AND g.approver IS NOT NULL AND g.at IS NOT NULL) AS credit_approval,
  EXISTS (SELECT 1 FROM account_credit_owner o WHERE o.held = 1 AND (o.account_id = a.id OR
    o.secret_id = CASE WHEN substr(a.secret_id, 1, 9) = 'secret://' THEN substr(a.secret_id, 10) ELSE a.secret_id END)) AS credit_held
  FROM accounts a`;

function toAccount(row: Row): Account {
  const opt = <T>(value: unknown): T | undefined => (value === null || value === undefined ? undefined : (value as T));
  return {
    id: String(row.id), provider: row.provider as Account['provider'], label: String(row.label), auth: row.auth as Account['auth'],
    home: opt<string>(row.home), baseUrl: opt<string>(row.base_url), secretId: opt<string>(row.secret_id), envVar: opt<string>(row.env_var),
    state: row.state as Account['state'], plan: opt<string>(row.plan), email: opt<string>(row.email),
    limits: json<Account['limits']>(row.limits, undefined), coolingUntil: opt<number>(row.cooling_until),
    priority: Number(row.priority), enabled: bool(row.enabled), detected: bool(row.detected),
    deviceId: opt<string>(row.device_id), createdAt: Number(row.created_at), checkedAt: opt<number>(row.checked_at),
    ...(bool(row.credits) ? { credits: true } : {}), // B-083: holds a plan's monthly API credits
    ...(bool(row.credit_owner) ? { prepaidOnly: true } : {}), // #504: effective approval on this PC
    ...(row.credit_approval ? { prepaidApproval: json<Account['prepaidApproval']>(row.credit_approval, undefined) } : {}),
    ...(bool(row.credit_held) ? { prepaidCreditHeld: true } : {}),
    ...(bool(row.extra_usage) ? { extraUsage: true } : {}), // 17.11.2026: the plan may go on past its limit on the provider's extra usage
    ...(bool(row.this_pc_only) ? { thisPcOnly: true } : {}), // 17.11.2026: stays on this PC (not synced)
    ...(bool(row.plan_voice) ? { planVoice: true } : {}), // 07.12.2026 calls P4b: its ChatGPT plan may speak in calls (unofficial)
    ...(row.hold ? { hold: json<Account['hold']>(row.hold, undefined) } : {}), // 06.12.2026: switched itself off (a payment problem)
    ...(row.check_message ? { checkMessage: String(row.check_message) } : {}), // 07.12.2026: why its check fails here
  };
}

export class AccountRepo {
  private readonly db: Db;
  private readonly log?: Logger;
  constructor(db: Db, log?: Logger) { this.db = db; this.log = log; }

  list(): Account[] {
    return this.db.all(`${ACCOUNT_VIEW} ORDER BY a.priority, a.created_at`).map(toAccount);
  }

  get(id: string): Account | undefined {
    const row = this.db.get(`${ACCOUNT_VIEW} WHERE a.id = ?`, [id]);
    return row ? toAccount(row) : undefined;
  }

  save(a: Account): Account {
    const added = !this.db.get('SELECT 1 FROM accounts WHERE id = ?', [a.id]);
    this.db.run(`INSERT INTO accounts (id, provider, label, auth, home, base_url, secret_id, env_var, state, plan, email, limits, cooling_until, priority, enabled, detected, device_id, created_at, checked_at, credits, extra_usage, this_pc_only, hold, plan_voice, check_message)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET provider = excluded.provider, label = excluded.label, auth = excluded.auth, home = excluded.home,
        base_url = excluded.base_url, secret_id = excluded.secret_id, env_var = excluded.env_var, state = excluded.state, plan = excluded.plan,
        email = excluded.email, limits = excluded.limits, cooling_until = excluded.cooling_until, priority = excluded.priority,
        enabled = excluded.enabled, detected = excluded.detected, device_id = excluded.device_id,
        checked_at = excluded.checked_at, credits = excluded.credits, extra_usage = excluded.extra_usage, this_pc_only = excluded.this_pc_only, hold = excluded.hold, plan_voice = excluded.plan_voice, check_message = excluded.check_message`, [
      a.id, a.provider, a.label, a.auth, a.home ?? null, a.baseUrl ?? null, a.secretId ?? null, a.envVar ?? null, a.state, a.plan ?? null,
      a.email ?? null, a.limits ? toJson(a.limits) : null, a.coolingUntil ?? null, a.priority, int(a.enabled), int(a.detected),
      a.deviceId ?? null, a.createdAt, a.checkedAt ?? null, int(a.credits === true), int(a.extraUsage === true), int(a.thisPcOnly === true),
      a.hold ? toJson(a.hold) : null, int(a.planVoice === true), a.checkMessage ?? null,
    ]);
    if (added) this.log?.info('account added', { account: a.id, provider: a.provider });
    return this.get(a.id)!; // effective flags after storage triggers; the DB also supplies defaults
  }

  remove(id: string): void {
    const provider = this.log && this.get(id)?.provider;
    this.db.run('DELETE FROM accounts WHERE id = ?', [id]);
    if (provider) this.log?.info('account removed', { account: id, provider });
  }
}
