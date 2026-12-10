// #504: the owner attests to the exact direct Anthropic API credential, on this PC only. The provider
// does not enforce this declaration. The durable DB proof is an HMAC, not a plaintext key or a magic switch.
// Owns: approval and credit hold lifecycle and the final preflight. Never: exports a key or its proof.

import { createHash, createHmac, randomUUID } from 'node:crypto';
import { isUsableState } from '../../shared/model/plan-roles.ts';
import type { Account } from '../../shared/model/providers.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Db } from '../db/database.ts';
import { vaultId } from './connect.ts';

const ANTHROPIC_BASE = 'https://api.anthropic.com/v1';
export const CREDIT_MESSAGES_URL = ANTHROPIC_BASE + '/messages';
export const CREDIT_HELD = 'Anthropic credits ran out. Check the balance in Anthropic Console, then confirm it in Settings › Models.';
const CHANGED = 'This Anthropic key changed or could not be verified. Confirm the current key in Settings › Models.';
const DIRECT = 'Only a stored API key using the built-in Anthropic endpoint can be approved for credit-only use.';
const EXPIRES_MS = 5 * 60_000;

type CreditAccount = Pick<Account, 'provider' | 'auth' | 'baseUrl' | 'secretId' | 'envVar' | 'credits'>;
type Approval = { proof: string; revision: string };
interface CreditOwnerDeps {
  db: Db;
  get(id: string): Account | undefined;
  readKey(id: string): Promise<string | undefined>;
  now(): number;
  env(): NodeJS.ProcessEnv;
  notify(id: string): void;
}
type Identity = { secret: string; cipher: string };
type Confirmation = Identity & { token: string; until: number };

export function directCreditAccount(account: CreditAccount): boolean {
  return account.provider === 'anthropic' && account.auth === 'api_key' && account.credits === true
    && (account.baseUrl === undefined || account.baseUrl === ANTHROPIC_BASE) && account.envVar === undefined && Boolean(account.secretId);
}

/** Be conservative: no approved use via an environment proxy or with unchecked TLS. */
function directTransport(env: NodeJS.ProcessEnv): boolean {
  return !Object.keys(env).some((name) => /^(?:https?_proxy|all_proxy)$/i.test(name) && env[name])
    && env.NODE_TLS_REJECT_UNAUTHORIZED !== '0';
}

export class CreditOwner {
  private readonly pending = new Map<string, Confirmation>();
  private readonly blocked = new Set<string>(); // even a failed hold write cannot permit further requests in this process

  private readonly deps: CreditOwnerDeps;
  constructor(deps: CreditOwnerDeps) { this.deps = deps; }

  private identity(account: Account | undefined): Identity | undefined {
    if (!account || !directCreditAccount(account) || !directTransport(this.deps.env())) return;
    const secret = vaultId(account.secretId!);
    const row = this.deps.db.get<{ cipher: Uint8Array | null }>("SELECT cipher FROM secrets WHERE id = ? AND kind = 'api_key'", [secret]);
    if (row?.cipher?.length) return { secret, cipher: createHash('sha256').update(row.cipher).digest('hex') };
  }

  private proof(key: string, identity: Identity): string {
    const row = this.deps.db.get<{ salt: Uint8Array }>('SELECT salt FROM account_credit_salt WHERE id = 1');
    if (!row) throw new WorkforceError('forbidden', CHANGED);
    return createHmac('sha256', row.salt).update(identity.secret).update('\0').update(identity.cipher).update('\0').update(key).digest('hex');
  }

  prepare(id: string): { confirmation: string } {
    const identity = this.identity(this.deps.get(id));
    if (!identity) throw new WorkforceError('bad_request', DIRECT);
    const token = randomUUID();
    for (const [other, pending] of this.pending) if (pending.until <= this.deps.now()) this.pending.delete(other);
    this.pending.set(id, { ...identity, token, until: this.deps.now() + EXPIRES_MS });
    return { confirmation: token };
  }

  async confirm(id: string, token: string): Promise<void> {
    const pending = this.pending.get(id);
    if (!pending || pending.token !== token || pending.until <= this.deps.now()) throw new WorkforceError('forbidden', CHANGED);
    const matches = () => {
      const current = this.identity(this.deps.get(id));
      return this.pending.get(id) === pending && current?.secret === pending.secret && current.cipher === pending.cipher;
    };
    try {
      if (!matches()) throw new WorkforceError('forbidden', CHANGED);
      const key = await this.deps.readKey(pending.secret).catch(() => undefined);
      this.deps.db.tx(() => {
        if (!key || pending.until <= this.deps.now() || !matches()) throw new WorkforceError('forbidden', CHANGED);
        this.deps.db.run('UPDATE account_credit_owner SET held = 0 WHERE secret_id = ?', [pending.secret]);
        this.deps.db.run(`INSERT INTO account_credit_owner (account_id, secret_id, proof, revision, held) VALUES (?, ?, ?, ?, 0)
          ON CONFLICT(account_id) DO UPDATE SET secret_id = excluded.secret_id, proof = excluded.proof, revision = excluded.revision, held = 0`,
        [id, pending.secret, this.proof(key, pending), randomUUID()]);
      });
      this.blocked.delete(id);
      this.deps.notify(id);
    } finally {
      if (this.pending.get(id) === pending) this.pending.delete(id);
    }
  }

  revoke(id: string): void {
    this.pending.delete(id);
    this.deps.db.run('UPDATE account_credit_owner SET proof = NULL WHERE account_id = ?', [id]);
    this.deps.notify(id);
  }

  /** Final synchronous check immediately before a request. Returned callback latches a provider credit refusal. */
  request(snapshot: Account, key: string | undefined, url: string): (() => void) | undefined {
    const current = this.deps.get(snapshot.id);
    if (snapshot.prepaidCreditHeld || current?.prepaidCreditHeld || this.blocked.has(snapshot.id)) throw new WorkforceError('forbidden', CREDIT_HELD);
    if (!snapshot.prepaidOnly && !current?.prepaidOnly) return;
    const identity = this.identity(current);
    const approved = this.deps.db.get<Approval>('SELECT proof, revision FROM account_credit_owner WHERE account_id = ?', [snapshot.id]);
    if (!snapshot.prepaidOnly || !directCreditAccount(snapshot) || !current?.prepaidOnly || !isUsableState(current) ||
        current.hold || (current.coolingUntil ?? 0) > this.deps.now() || !identity || vaultId(snapshot.secretId!) !== identity.secret || snapshot.baseUrl !== current.baseUrl ||
        !approved?.proof || !approved.revision || !key || this.proof(key, identity) !== approved.proof ||
        url !== CREDIT_MESSAGES_URL) throw new WorkforceError('forbidden', CHANGED);
    return () => {
      this.blocked.add(snapshot.id);
      // A late refusal cannot hold a replacement key, a revoked approval, or a more recent owner confirmation.
      const result = this.deps.db.run('UPDATE account_credit_owner SET held = 1 WHERE account_id = ? AND proof = ? AND revision = ?',
        [snapshot.id, approved.proof, approved.revision]);
      this.blocked.delete(snapshot.id);
      if (!result.changes) return;
      for (const [id, pending] of this.pending) if (pending.secret === identity.secret) this.pending.delete(id);
      this.deps.notify(snapshot.id);
    };
  }
}
