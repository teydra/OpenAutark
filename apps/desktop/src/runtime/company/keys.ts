// The company key (identity-sync §3.2, P5 30.11.2026): one Ed25519 key per company, made with the company on a CEO
// user's device (runtime/company/index.ts: the first run done, or the one-time switch of an installation from before);
// its private half travels to every connected device inside the channel (owner 30.11.2026, answer 1: every device holds
// it – any device can accept, sign its own certificate and answer for the codes). Stored like the device key: the private
// half encrypted with the host keychain in kv ('company'/'key'). Two keys of one company meet only while the switch runs on
// two CEO devices at once, or after a manual "new Company ID": the higher generation wins (a new Company ID counts up),
// then the smaller fingerprint – the same answer on every device, so they converge without a round.
// Owns: making, loading, taking, handing over and signing with the company key; the Company ID it gives. Never: logs or
// writes the private half unencrypted, or hands it over itself (state.ts and the pairing grant do, inside a channel).

import { createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto';
import type { Clock, Logger } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { Host } from '../host.ts';
import { KvRepo } from '../store/kv.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { b64url, exportPrivate, fingerprintOf, fromB64url, generateEd25519, rawPublic, signEd25519 } from '../devices/keys.ts';
import { removedHere } from '../devices/removed-here.ts';
import type { CompanyAsk, NumberReply } from '../devices/rendezvous/relay-shapes.ts';
import { newCompanyIdOfFingerprint, remoteIdOf } from '../remote/id.ts';

const NS = 'company';
const KEY = 'key';

/** Only a new company's Start sets this, never the one-time setup of a company from before keys.
 * Survives a restart before the keychain finishes. Once a key exists its own marker wins. */
export function markNewCompany(db: Db): void {
  new KvRepo(db).insert('company.state', 'new-number', true, Date.now());
}

/** The format travels with the key. Confirmation belongs to this device, not to the grant. */
interface PublicKeyRow { pub: string; gen: number; madeAt: number; shifted?: true }
export interface KeyGrant extends PublicKeyRow { pkcs8: string }
interface Stored extends PublicKeyRow { cipher: string; confirmed?: true }
interface Loaded extends KeyGrant { priv: KeyObject; confirmed?: true }

/** True when key `a` wins over key `b`: the higher generation, then the smaller fingerprint. */
export function wins(a: { pub: string; gen: number }, b: { pub: string; gen: number }): boolean {
  if (a.gen !== b.gen) return a.gen > b.gen;
  return fingerprintOf(fromB64url(a.pub)) < fingerprintOf(fromB64url(b.pub));
}

/** The Company ID of a company key: the Remote ID of its fingerprint (shared/company/codes.ts companyIdOf, synchronous). */
export const companyIdOfKey = (pub: string, shifted = false): string => (shifted ? newCompanyIdOfFingerprint : remoteIdOf)(fingerprintOf(fromB64url(pub)));

/** The public half a stored key row names, whatever its private half is worth: which company a folder holds (heldPub, remote/company-keys.ts). */
export function pubIn(row: unknown): string | undefined {
  const pub = (row as { pub?: unknown } | null | undefined)?.pub;
  return typeof pub === 'string' && pub ? pub : undefined;
}

/** The displayed code, also for readers of another folder that cannot open its keychain. */
export function companyIdIn(row: unknown): string | undefined {
  const pub = pubIn(row);
  if (!pub) return undefined;
  const { shifted, confirmed } = row as Stored;
  if (shifted === undefined) return companyIdOfKey(pub);
  return shifted === true && confirmed === true ? companyIdOfKey(pub, true) : undefined;
}

/** The raw public key (base64url) of a pkcs8 Ed25519 private key; undefined for anything else. */
function publicOf(pkcs8: string): { priv: KeyObject; pub: string } | undefined {
  try {
    const priv = createPrivateKey({ key: Buffer.from(pkcs8, 'base64'), format: 'der', type: 'pkcs8' });
    if (priv.asymmetricKeyType !== 'ed25519') return undefined;
    return { priv, pub: b64url(rawPublic(createPublicKey(priv))) };
  } catch {
    return undefined;
  }
}

/**
 * The deadlines of the asks after a first decrypt of the stored key timed out (5.1.7, 04.12.2026: under memory pressure the
 * keychain answered after the default 15 s, and the old load counted that as "not readable").
 */
export const LOAD_RETRY_MS = [60_000, 180_000] as const;

export class CompanyKeys {
  private readonly deps: { db: Db; host: Pick<Host, 'encrypt' | 'decrypt'>; clock: Clock; log: Logger; reserved?(): boolean };
  private key?: Loaded;
  private loading?: Promise<boolean>;
  private readonly listeners = new Set<() => void>();

  constructor(deps: CompanyKeys['deps']) { this.deps = deps; }

  /**
   * Reads the stored key (a key the keychain no longer opens is logged and left: the next grant replaces it). 5.1.7
   * (04.12.2026): a keychain that does not answer in time is no unreadable key – the load goes on in the background with
   * the longer deadlines of LOAD_RETRY_MS (the first ask keeps the start quick); listeners hear when the key is here.
   */
  async load(): Promise<void> {
    const stored = this.storedRow();
    if (!stored) return;
    if (await this.open(stored) === 'timeout') void this.ready();
  }

  /**
   * True once this device holds the key. While a stored key is not loaded, loads it (again) – one load at a time, each
   * timeout retried with a longer deadline (LOAD_RETRY_MS) – so `remote.qr`, pairing and a new Company ID never act as if
   * this device had no key when only the keychain was slow.
   */
  ready(): Promise<boolean> {
    if (this.key) return Promise.resolve(true);
    if (!this.storedRow()) return Promise.resolve(false);
    this.loading ??= (async () => {
      try {
        for (const deadlineMs of LOAD_RETRY_MS) {
          const stored = this.storedRow();
          if (this.key || !stored || await this.open(stored, deadlineMs) !== 'timeout') break;
        }
      } finally { this.loading = undefined; }
      return Boolean(this.key);
    })();
    return this.loading;
  }

  pub(): string | undefined { return this.key?.pub; }
  /**
   * The key of the company this folder counts as holding, for "a company once per PC": its public half also while the keychain
   * has not opened the stored key, as the other folders here read it (remote/company-keys.ts heldKey); none once this device
   * was removed from the company, so it can be added again.
   */
  heldPub(): string | undefined { return removedHere(this.deps.db) ? undefined : this.key?.pub ?? pubIn(new KvRepo(this.deps.db).get(NS, KEY)); }
  /** The Company ID (9 digits), once this device holds the key. */
  companyId(): string | undefined { return companyIdIn(this.key); }
  shifted(): boolean { return this.key?.shifted === true; }
  /** The Company ID of the key stored here, read from its public half – also while the keychain has not opened it (yet). */
  storedCompanyId(): string | undefined { return companyIdIn(this.storedRow()); }
  gen(): number { return this.key?.gen ?? -1; }
  has(): boolean { return Boolean(this.key); }
  /** For automatic creation the row itself counts, even when its value is unusable. */
  hasStoredRow(): boolean { return new KvRepo(this.deps.db).has(NS, KEY); }
  /** True while a company key with a readable envelope is stored here, loaded or not. */
  stored(): boolean { return Boolean(this.storedRow()); }

  /** The company key's signature (base64url) over `text`; throws while this device holds no key. */
  sign(text: string): string {
    if (!this.key) throw new Error('This device holds no company key yet.');
    return b64url(signEd25519(this.key.priv, Buffer.from(text, 'utf8')));
  }

  /** On each registered connection, before enabling discovery. A refusal or a lost answer
   * never replaces a key. The server sees only a public claim; have binds this socket. */
  async reserve(ask: CompanyAsk): Promise<NumberReply> {
    const key = this.key;
    if (!key?.shifted) return { yes: false };
    const current = () => this.key === key && !removedHere(this.deps.db) && this.storedRow()?.pub === key.pub;
    if (!current()) return { yes: false };
    const company = key.pub;
    const number = companyIdOfKey(company, true);
    if (!key.confirmed) {
      const sig = this.sign(`wf-company-number-v2|${company}|${number}`);
      const taken = await ask('take', { company, number, sig });
      if (!current()) return { yes: false };
      if (taken.yes !== true) return taken;
    }
    const result = await ask('have', { company, number });
    if (!current()) return { yes: false };
    if (typeof result.yes === 'boolean' && result.yes !== Boolean(key.confirmed)) {
      // Only a definitive no invalidates a previous confirmation. Busy/offline keeps the
      // known ID for local use, while this connection still cannot advertise it.
      const row = this.storedRow()!;
      if (result.yes) row.confirmed = true;
      else delete row.confirmed;
      new KvRepo(this.deps.db).set(NS, KEY, row, this.deps.clock.now());
      key.confirmed = row.confirmed;
      this.changed();
    }
    return result;
  }

  /** The key to hand over inside a channel (state.ts, the pairing grant). */
  grant(): KeyGrant | undefined {
    return this.key ? { pub: this.key.pub, pkcs8: this.key.pkcs8, gen: this.key.gen, madeAt: this.key.madeAt, ...(this.key.shifted && { shifted: true }) } : undefined;
  }

  /** A new company key: generation 0 for a company that has none, one more than now for a new Company ID. */
  async make(gen = this.key ? this.key.gen + 1 : (this.storedRow()?.gen ?? -1) + 1): Promise<KeyGrant> {
    if (this.deps.reserved?.()) throw new Error('This folder is waiting for its company.');
    const grant = this.generate(gen);
    await this.keep(grant);
    return grant;
  }

  /** Automatic first-run creation; the insert also guards against a grant arriving during encryption. */
  async makeInitial(): Promise<boolean> {
    if (this.has() || this.hasStoredRow() || this.deps.reserved?.()) return false;
    return this.keep(this.generate(0), true);
  }

  private generate(gen: number): KeyGrant {
    const { privateKey } = generateEd25519();
    const old = this.key ?? this.storedRow();
    const shifted = old ? old.shifted === true : new KvRepo(this.deps.db).get('company.state', 'new-number') === true;
    return { pub: b64url(rawPublic(createPublicKey(privateKey))), pkcs8: exportPrivate(privateKey), gen, madeAt: this.deps.clock.now(), ...(shifted && { shifted: true }) };
  }

  /**
   * A key another device of the company handed over: kept when this device has none or it wins (`wins`); `force` takes it
   * whatever it is (a device that joined a company takes that company's key). True when the key changed here.
   */
  async take(value: unknown, force = false): Promise<boolean> {
    // Only the grant may supply the first key in a folder made for an add. prepare is called directly there.
    if (!this.hasStoredRow() && this.deps.reserved?.()) return false;
    const apply = await this.prepare(value, force);
    apply?.();
    return apply !== undefined;
  }

  /** Open and encrypt before the join. The returned step writes with the lists; nothing in memory changes on rollback.
   * Db.afterCommit runs before join() returns to numbers/index.ts, so listeners already see the right key. */
  async prepare(value: unknown, force: boolean): Promise<(() => void) | undefined> {
    const grant = value as Partial<KeyGrant> | null;
    if (!grant || typeof grant.pkcs8 !== 'string' || grant.pkcs8.length > 400 || typeof grant.pub !== 'string') return undefined;
    if (grant.shifted !== undefined && grant.shifted !== true) return undefined;
    const opened = publicOf(grant.pkcs8);
    if (!opened || opened.pub !== grant.pub) return undefined;
    const gen = Number.isSafeInteger(grant.gen) && (grant.gen as number) >= 0 ? grant.gen as number : 0;
    if (this.key?.pub === grant.pub) return undefined;
    const pkcs8 = grant.pkcs8;
    if (this.key && !force && !wins({ pub: grant.pub, gen }, this.key)) return undefined;
    const stored = this.key ? undefined : this.storedRow();
    if (stored && stored.pub === grant.pub) { // 5.1.7: my own stored key came back while the keychain was slow – held, nothing written
      return () => this.deps.db.afterCommit(() => this.hold(opened, pkcs8, stored, 'company key loaded'));
    }
    if (stored && !force && !wins({ pub: grant.pub, gen }, { pub: stored.pub, gen: stored.gen ?? 0 })) return undefined; // the stored key counts, loaded or not
    const madeAt = Number.isSafeInteger(grant.madeAt) ? grant.madeAt as number : this.deps.clock.now();
    const row = await this.encrypted({ pub: grant.pub, pkcs8, gen, madeAt, ...(grant.shifted && { shifted: true }) });
    return () => {
      new KvRepo(this.deps.db).set(NS, KEY, row, this.deps.clock.now());
      this.deps.db.afterCommit(() => this.hold(opened, pkcs8, row, 'company key kept'));
    };
  }

  /** Called whenever the key changes (certificates, the Company ID and the meeting server registration follow). */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private async encrypted(grant: KeyGrant): Promise<Stored> {
    const cipher = Buffer.from(await this.deps.host.encrypt(grant.pkcs8)).toString('base64');
    return { pub: grant.pub, cipher, gen: grant.gen, madeAt: grant.madeAt, ...(grant.shifted && { shifted: true }) };
  }

  private async keep(grant: KeyGrant, onlyIfMissing = false): Promise<boolean> {
    const opened = publicOf(grant.pkcs8);
    if (!opened) throw new Error('not an Ed25519 key');
    const row = await this.encrypted(grant);
    const kv = new KvRepo(this.deps.db);
    const at = this.deps.clock.now();
    if (onlyIfMissing) {
      if (!kv.insert(NS, KEY, row, at)) return false;
    } else {
      kv.set(NS, KEY, row, at);
    }
    this.hold(opened, grant.pkcs8, row, 'company key kept');
    return true;
  }

  /** The stored key row, when one holds a cipher. */
  private storedRow(): Stored | undefined {
    const stored = new KvRepo(this.deps.db).get<Stored>(NS, KEY);
    return stored?.cipher && typeof stored.pub === 'string' ? stored : undefined;
  }

  /**
   * One ask to the keychain for the stored key: 'timeout' when it did not answer in time (5.1.7: asked again with a longer
   * deadline), 'unreadable' when it answered but the key does not open here (another PC's keychain, a changed profile).
   */
  private async open(stored: Stored, deadlineMs?: number): Promise<'ok' | 'timeout' | 'unreadable'> {
    try {
      const pkcs8 = await this.deps.host.decrypt(Buffer.from(stored.cipher, 'base64'), deadlineMs ? { deadlineMs } : undefined);
      const opened = publicOf(pkcs8);
      if (!opened || opened.pub !== stored.pub) throw new Error('the stored company key does not match its public key');
      if (!this.key && this.storedRow()?.pub === stored.pub) this.hold(opened, pkcs8, stored, 'company key loaded');
      return 'ok';
    } catch (error) {
      if (error instanceof WorkforceError && error.code === 'timeout') {
        const next = LOAD_RETRY_MS.find((ms) => ms > (deadlineMs ?? 0));
        this.deps.log.warn(next ? 'company key load timed out – asking the keychain again with a longer deadline' : 'company key load timed out – loaded again when it is needed', {
          companyId: companyIdIn(stored), ...(deadlineMs ? { deadlineMs } : {}), ...(next ? { nextMs: next } : {}),
        });
        return 'timeout';
      }
      this.deps.log.warn('company key not readable here – the next linked device hands it over again', { error: String((error as Error)?.message ?? error) });
      return 'unreadable';
    }
  }

  /** Holds the key in memory and tells the listeners. */
  private hold(opened: { priv: KeyObject; pub: string }, pkcs8: string, row: Stored, what: string): void {
    this.key = { ...opened, pkcs8, gen: row.gen ?? 0, madeAt: row.madeAt ?? 0, shifted: row.shifted, confirmed: row.confirmed };
    this.deps.log.info(what, { companyId: this.companyId(), gen: this.key.gen });
    this.changed();
  }

  private changed(): void {
    for (const listener of [...this.listeners]) { try { listener(); } catch { /* a listener's failure stays its own */ } }
  }
}
