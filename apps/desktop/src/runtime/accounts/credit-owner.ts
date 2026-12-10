// #504: the owner – or in Trust AI mode a named agent that checked Anthropic Console (the RPC, accounts.credit_only) –
// attests to the exact direct Anthropic API credential. The provider does not enforce this declaration.
// One click counts on every PC of the company (credit-grant.ts travels); each PC makes its own durable proof, an HMAC
// over its own sealed bytes, only while its key is the one the owner approved. No plaintext key, no magic switch.
// Owns: approval and credit hold lifecycle, its security log line and the final preflight. Never: decides who may
// approve (its callers do), exports a key or its proof.

import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { isUsableState } from '../../shared/model/plan-roles.ts';
import type { Account } from '../../shared/model/providers.ts';
import type { SecurityActor } from '../../shared/model/security-log.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Bus } from '../bus.ts';
import type { Db } from '../db/database.ts';
import { noteSecurityChanges } from '../settings/security-log.ts';
import { KvRepo } from '../store/kv.ts';
import { vaultId } from './connect.ts';
import { fingerprintOf, grantIds, readGrant, writeGrant, type Approver } from './credit-grant.ts';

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

/** The log's actor where nobody asked for the removal itself. */
const ACCOUNT_CHANGE: SecurityActor = { kind: 'other', name: 'The account was removed or its plan credits switched off' };
/** The grant names the person or an agent; their phone is the person. */
const approverOf = (by: SecurityActor): Approver => ({ kind: by.kind === 'agent' ? 'agent' : 'person', name: by.name, ...(by.id ? { id: by.id } : {}) });
const actorFrom = (by: Approver | undefined): SecurityActor => by ?? { kind: 'other', name: 'A linked PC' };

export class CreditOwner {
  private readonly pending = new Map<string, Confirmation>();
  private readonly blocked = new Set<string>(); // even a failed hold write cannot permit further requests in this process
  private readonly mismatched = new Map<string, string>(); // a key already compared and found other: not unsealed again
  private readonly watchers = new Set<(id: string) => void>();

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

  /** Both steps in one, for a caller with no dialog between them (an agent's tool). */
  async approve(id: string, by: SecurityActor): Promise<void> {
    await this.confirm(id, this.prepare(id).confirmation, by);
  }

  async confirm(id: string, token: string, by: SecurityActor): Promise<void> {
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
        const revision = randomUUID();
        const salt = randomBytes(32).toString('hex');
        const at = this.deps.now();
        const was = this.approvedHere(id);
        this.approveHere(id, pending, key, revision);
        writeGrant(this.deps.db, id, { secretId: pending.secret, revision, salt, fingerprint: fingerprintOf(salt, pending.secret, key), by: approverOf(by), at });
        this.record(id, by, at, was, true);
      });
      this.blocked.delete(id);
      this.deps.notify(id);
      this.announce(id);
    } finally {
      if (this.pending.get(id) === pending) this.pending.delete(id);
    }
  }

  private approveHere(id: string, identity: Identity, key: string, revision: string): void {
    this.deps.db.run('UPDATE account_credit_owner SET held = 0 WHERE secret_id = ?', [identity.secret]);
    this.deps.db.run(`INSERT INTO account_credit_owner (account_id, secret_id, proof, revision, held) VALUES (?, ?, ?, ?, 0)
      ON CONFLICT(account_id) DO UPDATE SET secret_id = excluded.secret_id, proof = excluded.proof, revision = excluded.revision, held = 0`,
    [id, identity.secret, this.proof(key, identity), revision]);
  }

  /** The company's approval from a linked PC takes effect once its account and key are here. */
  watch(bus: Bus): void {
    bus.on('secrets.changed', () => void this.follow());
    bus.on('account.upserted', (account) => { if (account.provider === 'anthropic' && account.auth === 'api_key') void this.follow(account.id); });
    void this.follow();
  }

  /** `listener` hears each approval or removal made on this PC, for the linked PCs; returns the off switch. */
  observe(listener: (id: string) => void): () => void {
    this.watchers.add(listener);
    return () => { this.watchers.delete(listener); };
  }

  private announce(id: string): void { for (const listener of this.watchers) listener(id); }

  private approvedHere(id: string): boolean {
    return Boolean(this.deps.db.get('SELECT 1 FROM account_credit_owner WHERE account_id = ? AND proof IS NOT NULL', [id]));
  }

  /** One line in this PC's security log: who gave or removed which account's approval. */
  private record(id: string, by: SecurityActor, at: number, from: boolean, to: boolean): void {
    const label = this.deps.get(id)?.label ?? id;
    const value = (approved: boolean) => `${label}: ${approved ? 'approved for credit-only use' : 'not approved'}`;
    noteSecurityChanges(new KvRepo(this.deps.db), [{ at, field: 'accounts.creditOnly', by, from: value(from), to: value(to) }]);
  }

  /** Removes the approval on this PC and every linked one. */
  revoke(id: string, by: SecurityActor = ACCOUNT_CHANGE): void {
    this.pending.delete(id);
    const account = this.deps.get(id);
    const secretId = readGrant(this.deps.db, id)?.secretId ?? (account?.secretId ? vaultId(account.secretId) : undefined);
    this.deps.db.tx(() => {
      const was = this.approvedHere(id) || Boolean(readGrant(this.deps.db, id)?.fingerprint);
      const at = this.deps.now();
      this.deps.db.run('UPDATE account_credit_owner SET proof = NULL WHERE account_id = ?', [id]);
      const actor = by === ACCOUNT_CHANGE ? {} : { by: approverOf(by) };
      if (secretId) writeGrant(this.deps.db, id, { secretId, revision: randomUUID(), salt: null, fingerprint: null, ...actor, at });
      if (was) this.record(id, by, at, true, false);
    });
    this.deps.notify(id);
    if (secretId) this.announce(id);
  }

  /** The account goes or stops holding plan credits: an approval it still has is removed with it. */
  withdraw(id: string): void {
    if (readGrant(this.deps.db, id)?.fingerprint || this.deps.get(id)?.prepaidOnly) this.revoke(id);
  }

  /**
   * Brings this PC in line with the company's approval (of `only`, else of every account): a newer click replaces what
   * this PC held, and it approves only its own exact key. A click is taken once – when a changed key or connection ends
   * it here, only the owner's next click brings it back.
   */
  async follow(only?: string): Promise<void> {
    try {
      for (const id of only !== undefined ? [only] : grantIds(this.deps.db)) await this.take(id);
    } catch { /* a locked keychain or a closing database: the next change of an account or secret tries again */ }
  }

  private async take(id: string): Promise<void> {
    const grant = readGrant(this.deps.db, id);
    if (!grant) return;
    const local = () => this.deps.db.get<{ proof: string | null; revision: string | null }>('SELECT proof, revision FROM account_credit_owner WHERE account_id = ?', [id]);
    const before = local();
    if (before?.revision === grant.revision) return;
    if (before?.proof) {
      this.deps.db.run('UPDATE account_credit_owner SET proof = NULL WHERE account_id = ?', [id]);
      this.deps.notify(id);
    }
    if (!grant.salt || !grant.fingerprint) {
      this.pending.delete(id);
      if (before?.proof) this.record(id, actorFrom(grant.by), grant.at ?? this.deps.now(), true, false);
      return;
    }
    const identity = this.identity(this.deps.get(id));
    if (!identity || identity.secret !== grant.secretId) return;
    const compared = `${grant.revision}:${identity.cipher}`;
    if (this.mismatched.get(id) === compared) return;
    const key = await this.deps.readKey(identity.secret);
    if (!key) return;
    if (fingerprintOf(grant.salt, identity.secret, key) !== grant.fingerprint) { this.mismatched.set(id, compared); return; }
    const taken = this.deps.db.tx(() => {
      const current = this.identity(this.deps.get(id));
      if (readGrant(this.deps.db, id)?.revision !== grant.revision || local()?.revision === grant.revision
        || current?.secret !== identity.secret || current.cipher !== identity.cipher) return false;
      this.approveHere(id, identity, key, grant.revision);
      this.record(id, actorFrom(grant.by), grant.at ?? this.deps.now(), Boolean(before?.proof), true);
      return true;
    });
    if (!taken) return;
    this.blocked.delete(id);
    this.deps.notify(id);
  }

  /** Final synchronous check immediately before a request. Returned callback latches a provider credit refusal. */
  request(snapshot: Account, key: string | undefined, url: string): (() => void) | undefined {
    const current = this.deps.get(snapshot.id);
    if (snapshot.prepaidCreditHeld || current?.prepaidCreditHeld || this.blocked.has(snapshot.id)) throw new WorkforceError('forbidden', CREDIT_HELD);
    if (!snapshot.prepaidOnly && !current?.prepaidOnly) return;
    const identity = this.identity(current);
    const approved = this.deps.db.get<Approval>('SELECT proof, revision FROM account_credit_owner WHERE account_id = ?', [snapshot.id]);
    const grant = readGrant(this.deps.db, snapshot.id); // a removal or newer click from a linked PC ends this one at once
    if (!snapshot.prepaidOnly || !directCreditAccount(snapshot) || !current?.prepaidOnly || !isUsableState(current) ||
        current.hold || (current.coolingUntil ?? 0) > this.deps.now() || !identity || vaultId(snapshot.secretId!) !== identity.secret || snapshot.baseUrl !== current.baseUrl ||
        !approved?.proof || !approved.revision || (grant && (!grant.fingerprint || grant.revision !== approved.revision)) || !key || this.proof(key, identity) !== approved.proof ||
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
