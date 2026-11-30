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
import { b64url, exportPrivate, fingerprintOf, fromB64url, generateEd25519, rawPublic, signEd25519 } from '../devices/keys.ts';
import { remoteIdOf } from '../remote/id.ts';

const NS = 'company';
const KEY = 'key';

/** The company key as it travels inside a channel: the public key, the private half (pkcs8, base64), generation, made at. */
export interface KeyGrant { pub: string; pkcs8: string; gen: number; madeAt: number }
interface Stored { pub: string; cipher: string; gen: number; madeAt: number }
interface Loaded { pub: string; priv: KeyObject; pkcs8: string; gen: number; madeAt: number; id: string }

/** True when key `a` wins over key `b`: the higher generation, then the smaller fingerprint. */
export function wins(a: { pub: string; gen: number }, b: { pub: string; gen: number }): boolean {
  if (a.gen !== b.gen) return a.gen > b.gen;
  return fingerprintOf(fromB64url(a.pub)) < fingerprintOf(fromB64url(b.pub));
}

/** The Company ID of a company key: the Remote ID of its fingerprint (shared/company/codes.ts companyIdOf, synchronous). */
export const companyIdOfKey = (pub: string): string => remoteIdOf(fingerprintOf(fromB64url(pub)));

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

export class CompanyKeys {
  private readonly deps: { db: Db; host: Pick<Host, 'encrypt' | 'decrypt'>; clock: Clock; log: Logger };
  private key?: Loaded;
  private readonly listeners = new Set<() => void>();

  constructor(deps: CompanyKeys['deps']) { this.deps = deps; }

  /** Reads the stored key (a key the keychain no longer opens is logged and left: the next grant replaces it). */
  async load(): Promise<void> {
    const stored = new KvRepo(this.deps.db).get<Stored>(NS, KEY);
    if (!stored?.cipher) return;
    try {
      const pkcs8 = await this.deps.host.decrypt(Buffer.from(stored.cipher, 'base64'));
      const opened = publicOf(pkcs8);
      if (!opened || opened.pub !== stored.pub) throw new Error('the stored company key does not match its public key');
      this.key = { ...opened, pkcs8, gen: stored.gen ?? 0, madeAt: stored.madeAt ?? 0, id: companyIdOfKey(opened.pub) };
    } catch (error) {
      this.deps.log.warn('company key not readable here – the next linked device hands it over again', { error: String((error as Error)?.message ?? error) });
    }
  }

  pub(): string | undefined { return this.key?.pub; }
  /** The Company ID (9 digits), once this device holds the key. */
  companyId(): string | undefined { return this.key?.id; }
  gen(): number { return this.key?.gen ?? -1; }
  has(): boolean { return Boolean(this.key); }

  /** The company key's signature (base64url) over `text`; throws while this device holds no key. */
  sign(text: string): string {
    if (!this.key) throw new Error('This device holds no company key yet.');
    return b64url(signEd25519(this.key.priv, Buffer.from(text, 'utf8')));
  }

  /** The key to hand over inside a channel (state.ts, the pairing grant). */
  grant(): KeyGrant | undefined {
    return this.key ? { pub: this.key.pub, pkcs8: this.key.pkcs8, gen: this.key.gen, madeAt: this.key.madeAt } : undefined;
  }

  /** A new company key: generation 0 for a company that has none, one more than now for a new Company ID. */
  async make(gen = this.key ? this.key.gen + 1 : 0): Promise<KeyGrant> {
    const { privateKey } = generateEd25519();
    const grant: KeyGrant = { pub: b64url(rawPublic(createPublicKey(privateKey))), pkcs8: exportPrivate(privateKey), gen, madeAt: this.deps.clock.now() };
    await this.keep(grant);
    return grant;
  }

  /**
   * A key another device of the company handed over: kept when this device has none or it wins (`wins`); `force` takes it
   * whatever it is (a device that joined a company takes that company's key). True when the key changed here.
   */
  async take(value: unknown, force = false): Promise<boolean> {
    const grant = value as Partial<KeyGrant> | null;
    if (!grant || typeof grant.pkcs8 !== 'string' || grant.pkcs8.length > 400 || typeof grant.pub !== 'string') return false;
    const opened = publicOf(grant.pkcs8);
    if (!opened || opened.pub !== grant.pub) return false;
    const gen = Number.isSafeInteger(grant.gen) && (grant.gen as number) >= 0 ? grant.gen as number : 0;
    if (this.key?.pub === grant.pub) return false;
    if (this.key && !force && !wins({ pub: grant.pub, gen }, this.key)) return false;
    await this.keep({ pub: grant.pub, pkcs8: grant.pkcs8, gen, madeAt: Number.isSafeInteger(grant.madeAt) ? grant.madeAt as number : this.deps.clock.now() });
    return true;
  }

  /** Called whenever the key changes (certificates, the Company ID and the meeting server registration follow). */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private async keep(grant: KeyGrant): Promise<void> {
    const opened = publicOf(grant.pkcs8);
    if (!opened) throw new Error('not an Ed25519 key');
    const cipher = Buffer.from(await this.deps.host.encrypt(grant.pkcs8)).toString('base64');
    new KvRepo(this.deps.db).set(NS, KEY, { pub: grant.pub, cipher, gen: grant.gen, madeAt: grant.madeAt } satisfies Stored, this.deps.clock.now());
    this.key = { ...opened, pkcs8: grant.pkcs8, gen: grant.gen, madeAt: grant.madeAt, id: companyIdOfKey(grant.pub) };
    this.deps.log.info('company key kept', { companyId: this.key.id, gen: grant.gen });
    for (const listener of [...this.listeners]) { try { listener(); } catch { /* a listener's failure stays its own */ } }
  }
}
