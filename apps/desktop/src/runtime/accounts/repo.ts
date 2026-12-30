// Accounts table repository.
// Owns: row ↔ Account mapping, the few queries AccountService needs and the log line of an added or removed row (id and provider only).
// Never: stores secrets (only `secret_id` references and, for auth 'env', the variable's name in
// `env_var`) or emits events.

import type { Db, Row } from '../db/database.ts';
import { bool, int, json, toJson } from '../db/database.ts';
import type { Account, AccountLimits } from '../../shared/model/providers.ts';
import { hasPools, windowPool } from '../../shared/model/plan-quota.ts';
import type { Logger } from '../contracts.ts';
import { wordOf } from './only-me.ts';

/** 1.9.5: an older version held the whole account until one pool's reset. That pool's used-up window holds its models, so
 *  the hold goes; one that matches no pool's reset, or both, stays. */
function withoutPoolHold(account: Account): Account {
  const until = account.coolingUntil;
  if (account.provider !== 'antigravity' || until === undefined || !hasPools(account.limits)) return account;
  const pools = new Set(account.limits!.windows
    .filter((w) => w.usedPercent >= 100 && w.resetsAt !== undefined && Math.abs(w.resetsAt - until) <= SAME_RESET_MS)
    .map((w) => windowPool(w.name)));
  if (pools.size !== 1 || pools.has(undefined)) return account;
  return { ...account, state: account.state === 'cooling' ? 'ok' : account.state, coolingUntil: undefined };
}
/** A turn's "resets in …" and the reading's reset time name one moment this closely. */
const SAME_RESET_MS = 2 * 60_000;

// A new cooling is always global, even if an exhausted pool resets at the very same time.
// Keep its provenance local to the row, alongside the windows used for legacy inference.
type StoredLimits = AccountLimits & { accountCoolingUntil?: number };

function storedLimits(a: Account): string | null {
  if (!a.limits) return null;
  return toJson(a.provider === 'antigravity' && a.coolingUntil !== undefined
    ? { ...a.limits, accountCoolingUntil: a.coolingUntil } : a.limits);
}

function toAccount(row: Row): Account {
  const opt = <T>(value: unknown): T | undefined => (value === null || value === undefined ? undefined : (value as T));
  const limits = json<StoredLimits | undefined>(row.limits, undefined);
  const accountCoolingUntil = limits?.accountCoolingUntil;
  if (limits) delete limits.accountCoolingUntil;
  const account: Account = {
    id: String(row.id), provider: row.provider as Account['provider'], label: String(row.label), auth: row.auth as Account['auth'],
    home: opt<string>(row.home), baseUrl: opt<string>(row.base_url), secretId: opt<string>(row.secret_id), envVar: opt<string>(row.env_var),
    state: row.state as Account['state'], plan: opt<string>(row.plan), email: opt<string>(row.email),
    limits, coolingUntil: opt<number>(row.cooling_until),
    priority: Number(row.priority), enabled: bool(row.enabled), detected: bool(row.detected),
    deviceId: opt<string>(row.device_id), createdAt: Number(row.created_at), checkedAt: opt<number>(row.checked_at),
    ...(bool(row.credits) ? { credits: true } : {}), // B-083: holds a plan's monthly API credits
    // The person's "Plan credits" switch on a key is the whole word: it serves only once every plan is used up (paid-lock.ts).
    ...(bool(row.credits) && (row.auth === 'api_key' || row.auth === 'env') ? { prepaidOnly: true } : {}),
    ...(bool(row.extra_usage) ? { extraUsage: true } : {}), // 17.11.2026: the plan may go on past its limit on the provider's extra usage
    ...(row.reserve_percent ? { reservePercent: Number(row.reserve_percent) } : {}), // 29.12.2026: the share of its week kept for the person
    ...(bool(row.this_pc_only) ? { thisPcOnly: true } : {}), // 17.11.2026: stays on this PC (not synced)
    ...(row.only_for ? { onlyFor: wordOf(row.only_for) } : {}), // whose alone it is among several CEOs (only-me.ts)
    ...(row.hold ? { hold: json<Account['hold']>(row.hold, undefined) } : {}), // 06.12.2026: switched itself off (a payment problem)
    ...(row.check_message ? { checkMessage: String(row.check_message) } : {}), // 07.12.2026: why its check fails here
    ...(row.person_key ? { personKey: String(row.person_key) } : {}), // 22.12.2026: the key the person entered themselves
  };
  return accountCoolingUntil === account.coolingUntil ? account : withoutPoolHold(account);
}

export class AccountRepo {
  private readonly db: Db;
  private readonly log?: Logger;
  constructor(db: Db, log?: Logger) { this.db = db; this.log = log; }

  list(): Account[] {
    return this.db.all('SELECT * FROM accounts ORDER BY priority, created_at').map(toAccount);
  }

  get(id: string): Account | undefined {
    const row = this.db.get('SELECT * FROM accounts WHERE id = ?', [id]);
    return row ? toAccount(row) : undefined;
  }

  save(a: Account): Account {
    const added = !this.db.get('SELECT 1 FROM accounts WHERE id = ?', [a.id]);
    this.db.run(`INSERT INTO accounts (id, provider, label, auth, home, base_url, secret_id, env_var, state, plan, email, limits, cooling_until, priority, enabled, detected, device_id, created_at, checked_at, credits, extra_usage, this_pc_only, hold, check_message, person_key, only_for, reserve_percent)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET provider = excluded.provider, label = excluded.label, auth = excluded.auth, home = excluded.home,
        base_url = excluded.base_url, secret_id = excluded.secret_id, env_var = excluded.env_var, state = excluded.state, plan = excluded.plan,
        email = excluded.email, limits = excluded.limits, cooling_until = excluded.cooling_until, priority = excluded.priority,
        enabled = excluded.enabled, detected = excluded.detected, device_id = excluded.device_id,
        checked_at = excluded.checked_at, credits = excluded.credits, extra_usage = excluded.extra_usage, this_pc_only = excluded.this_pc_only, hold = excluded.hold, check_message = excluded.check_message, person_key = excluded.person_key, only_for = excluded.only_for, reserve_percent = excluded.reserve_percent,
        key_no = key_no + (secret_id IS NOT excluded.secret_id OR credits IS NOT excluded.credits OR person_key IS NOT excluded.person_key)`, [
      a.id, a.provider, a.label, a.auth, a.home ?? null, a.baseUrl ?? null, a.secretId ?? null, a.envVar ?? null, a.state, a.plan ?? null,
      a.email ?? null, storedLimits(a), a.coolingUntil ?? null, a.priority, int(a.enabled), int(a.detected),
      a.deviceId ?? null, a.createdAt, a.checkedAt ?? null, int(a.credits === true), int(a.extraUsage === true), int(a.thisPcOnly === true),
      a.hold ? toJson(a.hold) : null, a.checkMessage ?? null, a.personKey ?? null, a.onlyFor ? toJson(a.onlyFor) : null, a.reservePercent || null,
    ]);
    if (added) this.log?.info('account added', { account: a.id, provider: a.provider });
    return this.get(a.id)!; // effective flags after storage triggers; the DB also supplies defaults
  }

  /** The catalog entry `entry` holds another value: one more for each account on it, also where nothing was approved (migration 156). */
  countSwap(entry: string): void { this.db.run("UPDATE accounts SET key_no = key_no + 1 WHERE auth = 'api_key' AND replace(secret_id, 'secret://', '') = ?", [entry]); }


  remove(id: string): void {
    const provider = this.log && this.get(id)?.provider;
    this.db.run('DELETE FROM accounts WHERE id = ?', [id]);
    if (provider) this.log?.info('account removed', { account: id, provider });
  }
}
