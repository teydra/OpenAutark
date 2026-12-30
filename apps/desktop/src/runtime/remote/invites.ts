// Join codes this device made (2.1.87, 21.12.2026; shared/company/invite.ts has the code): a person's Accept given ahead,
// for one device, within 30 minutes. A request that proves the code (requests.ts remoteInvite, after both keys are proven)
// is accepted with no screen, as the device the code was made for:
// - 'worker' (the default, made on a CEO's device only): a device of its own person, a member called like the code's name
//   ("Cloud PC") – a new person unless one member, no CEO, has that name. The CEO's agents run their work there (an
//   employee's PC runs its employer's calls, devices/mesh-methods.ts); it gets no secrets and none of the CEO's chats.
// - 'own': one of the maker's own devices, with everything their devices share (secrets too, for a CEO).
// Stored here only (kv `remote.invites`, never synced): a hash of the secret, and until the code runs out its last part sealed
// by this PC's keychain, because the device that comes without the server is met under it (typed-doors.ts). The code's text is
// shown once. One use: the first device key that proves it owns it; the same key again (its answer got lost) gets the same.
// Owns: making, listing, revoking and redeeming join codes. Never: the handshake (requests.ts), storing devices (accept.ts).

import { randomBytes } from 'node:crypto';
import { WorkforceError } from '../../shared/errors.ts';
import type { InviteRole, InviteStatus, InviteView, NewPerson } from '../../shared/model/remote.ts';
import { plainLabel } from '../../shared/text/device-label.ts';
import { INVITE_TTL_MS, bindOf, inviteIdOf, inviteText, inviteVerifierOf } from '../../shared/company/index.ts';
import type { Db } from '../db/database.ts';
import type { Numbers } from '../numbers/types.ts';
import { KvRepo } from '../store/kv.ts';

const NS = 'remote.invites';
/** A used, expired or revoked code stays listed this long. */
const KEEP_MS = 24 * 60 * 60_000;
/** The most codes open at one time. */
export const INVITES_OPEN_MAX = 5;
const ID = /^ai_[A-Za-z0-9_-]{22}$/;

export type { InviteRole, InviteStatus, InviteView };

interface Stored {
  verifier: string; role: InviteRole; name: string; createdAt: number; expiresAt: number;
  /** The user who made it (this device's user then). */
  by: number;
  usedAt?: number; usedBy?: string; revokedAt?: number; failures?: number;
  /** The code's last part, sealed (base64). */
  sealed?: string;
}

/** A code that can still be met: its last 43 characters. */
export interface OpenCode { id: string; last: string; until: number }

/** What a proven code makes the device: whose it is (absent: a new person), and whether only that user's devices could accept it. */
export interface Redeemed { user?: number; newPerson?: NewPerson; own: boolean }
export type Refusal = { code: 'not_found' | 'conflict' | 'forbidden'; message: string };

export interface InviteDeps {
  db: Db;
  now(): number;
  numbers(): Numbers | undefined;
  /** The company key (base64url) and Company ID, absent until this device holds them. */
  companyPub(): string | undefined;
  companyId(): string | undefined;
  /** This device's own key (base64url): a code binds it, so only this device is ever asked to answer it. */
  devicePub(): string;
  /** The user whose device the key `pub` already is here, else undefined. */
  listedUser(pub: string): number | undefined;
  /** This PC's keychain. Absent: a code is met only until this process ends. */
  seal?: { encrypt(plain: string): Promise<Uint8Array>; decrypt(cipher: Uint8Array): Promise<string> };
}

const TEXT = {
  notFound: 'This join code is not known on this device.',
  expired: 'This join code has expired. Make a new one with devices.invite.',
  used: 'This join code was used already. Make a new one with devices.invite.',
  revoked: 'This join code was revoked. Make a new one with devices.invite.',
  wrong: 'This join code is not valid.',
};
const sameName = (name: string) => plainLabel(name, 80).toLowerCase();

export class Invites {
  private readonly deps: InviteDeps;
  private readonly kv: KvRepo;
  private readonly last = new Map<string, string>();

  constructor(deps: InviteDeps) { this.deps = deps; this.kv = new KvRepo(deps.db); }

  /** A new join code: its text (shown once) and its row. */
  async create(input: { name?: string; role?: InviteRole } = {}): Promise<{ code: string; invite: InviteView }> {
    const role: InviteRole = input.role ?? 'worker';
    if (role !== 'worker' && role !== 'own') throw new WorkforceError('bad_request', "role is 'worker' or 'own'.");
    const name = plainLabel(input.name ?? '', 60) || 'Cloud PC';
    const numbers = this.deps.numbers();
    const mine = numbers?.self();
    const pub = this.deps.companyPub();
    const companyId = this.deps.companyId();
    if (!numbers || !mine || !pub || !companyId) throw new WorkforceError('unavailable', 'This device is not in a company yet (or its key is not open): it cannot make a join code.');
    const me = numbers.user(mine.user);
    if (role === 'worker' && me?.role !== 'ceo') throw new WorkforceError('forbidden', "A worker device is a CEO's: make the code on a CEO's device, or use role 'own' for a device of your own.");
    if (role === 'worker') this.personFor(name, numbers); // a name two people share, or a CEO's, is refused now, not when the device comes
    const now = this.deps.now();
    const open = this.list().filter((invite) => invite.status === 'open');
    if (open.length >= INVITES_OPEN_MAX) throw new WorkforceError('rate_limited', `${INVITES_OPEN_MAX} join codes are open already. Revoke one (devices.invite {revoke}) or let them expire.`);
    const secret = new Uint8Array(randomBytes(16));
    const id = await inviteIdOf(secret);
    const stored: Stored = { verifier: await inviteVerifierOf(secret), role, name, createdAt: now, expiresAt: now + INVITE_TTL_MS, by: mine.user };
    const code = inviteText(companyId, await bindOf(pub, this.deps.devicePub()), secret), last = code.slice(-43);
    const sealed = await this.deps.seal?.encrypt(last).catch(() => undefined); // no keychain now: it is met until this process ends
    if (!this.kv.insert(NS, id, { ...stored, ...(sealed ? { sealed: Buffer.from(sealed).toString('base64') } : {}) }, now)) throw new WorkforceError('conflict', 'Try again.');
    this.last.set(id, last);
    return { code, invite: this.view(id, stored, now) };
  }

  /** The codes a device may still come with, also the one that used it: its answer may have got lost. */
  async open(): Promise<OpenCode[]> {
    const now = this.deps.now(), open: OpenCode[] = [];
    for (const { key: id, value } of this.kv.list<Stored>(NS)) {
      if (value.revokedAt !== undefined || now >= value.expiresAt) {
        this.last.delete(id);
        if (value.sealed) { const { sealed: _gone, ...rest } = value; this.kv.set(NS, id, rest, now); }
        continue;
      }
      const last = this.last.get(id) ?? (value.sealed ? await this.deps.seal?.decrypt(Buffer.from(value.sealed, 'base64')).catch(() => undefined) : undefined);
      if (last) { this.last.set(id, last); open.push({ id, last, until: value.expiresAt }); }
    }
    return open;
  }

  /** The codes made here, newest first (used, expired and revoked ones for a day). */
  list(): InviteView[] {
    const now = this.deps.now();
    const rows: InviteView[] = [];
    for (const { key, value } of this.kv.list<Stored>(NS)) {
      if (now > Math.max(value.expiresAt, value.usedAt ?? 0, value.revokedAt ?? 0) + KEEP_MS) { this.kv.delete(NS, key); continue; }
      rows.push(this.view(key, value, now));
    }
    return rows.sort((a, b) => b.createdAt - a.createdAt);
  }

  /** Revokes one open code, or 'all' open ones; how many. */
  revoke(id: string): number {
    const now = this.deps.now();
    let count = 0;
    for (const { key, value } of this.kv.list<Stored>(NS)) {
      if ((id !== 'all' && key !== id) || this.status(value, now) !== 'open') continue;
      this.kv.set(NS, key, { ...value, revokedAt: now }, now);
      count += 1;
    }
    if (!count && id !== 'all' && !this.kv.has(NS, id)) throw new WorkforceError('not_found', 'No join code with this id here.');
    return count;
  }

  /** remote1 names a code: may the device with key `pub` go on proving it? Undefined: yes. */
  known(id: unknown, pub: string): Refusal | undefined {
    if (typeof id !== 'string' || !ID.test(id)) return { code: 'not_found', message: TEXT.notFound };
    const stored = this.kv.get<Stored>(NS, id);
    if (!stored) return { code: 'not_found', message: TEXT.notFound };
    return this.closed(stored, pub);
  }

  /**
   * The code's secret, proven by the device with key `pub` (after both keys were proven): it is used up now, and says
   * whose device the new one is. A wrong secret counts (devices.list shows it) and never revokes the code – that would let
   * whoever sees its id end it.
   */
  async redeem(id: string, secret: Uint8Array, pub: string): Promise<Redeemed | Refusal> {
    const [named, verifier] = await Promise.all([inviteIdOf(secret), inviteVerifierOf(secret)]);
    // from here one synchronous stretch: two requests with the code cannot both take it
    const stored = this.kv.get<Stored>(NS, id);
    if (!stored) return { code: 'not_found', message: TEXT.notFound };
    const now = this.deps.now();
    if (named !== id || !timingSafe(verifier, stored.verifier)) { // a guess at the secret of a code whose id it knows
      this.kv.set(NS, id, { ...stored, failures: (stored.failures ?? 0) + 1 }, now);
      return { code: 'forbidden', message: TEXT.wrong };
    }
    const closed = this.closed(stored, pub);
    if (closed) return closed;
    const numbers = this.deps.numbers();
    if (!numbers) return { code: 'conflict', message: 'This device has no numbers yet.' };
    let made: Redeemed;
    try { made = this.whom(stored, pub, numbers); } catch (error) { return { code: 'conflict', message: (error as Error).message }; }
    if (stored.usedBy !== pub) this.kv.set(NS, id, { ...stored, usedAt: now, usedBy: pub }, now);
    return made;
  }

  private whom(stored: Stored, pub: string, numbers: Numbers): Redeemed {
    const listed = this.deps.listedUser(pub);
    if (stored.role === 'own') {
      const maker = numbers.user(stored.by);
      if (!maker || maker.status === 'removed') throw new Error('The person who made this join code is no longer in the company.');
      if (listed !== undefined && listed !== stored.by) throw new Error('This device already belongs to someone else here.');
      return { user: stored.by, own: true };
    }
    const maker = numbers.user(stored.by);
    if (maker?.role !== 'ceo' || maker.status === 'removed') throw new Error('The person who made this join code is no longer a CEO here.');
    const user = this.personFor(stored.name, numbers);
    if (listed !== undefined && listed !== user) throw new Error('This device already belongs to someone else here.');
    return user !== undefined ? { user, own: false } : { newPerson: { name: stored.name }, own: false };
  }

  /** The member a worker code's name names (undefined: a new person). Throws for a name two share, or a CEO's. */
  private personFor(name: string, numbers: Numbers): number | undefined {
    const called = numbers.users().filter((user) => user.kind === 'human' && user.status !== 'removed' && sameName(user.name) === sameName(name));
    if (called.length > 1) throw new WorkforceError('conflict', `More than one person here is called ${name}. Give the device another name.`);
    if (called[0]?.role === 'ceo') throw new WorkforceError('conflict', `${name} is a CEO here: a worker device needs a name of its own (or use role 'own').`);
    return called[0]?.n;
  }

  private closed(stored: Stored, pub: string): Refusal | undefined {
    const status = this.status(stored, this.deps.now());
    if (status === 'used' && stored.usedBy === pub) return undefined; // its answer got lost: the same device again
    if (status === 'open') return undefined;
    return { code: 'conflict', message: TEXT[status] };
  }

  private status(stored: Stored, now: number): InviteStatus {
    if (stored.usedAt !== undefined) return 'used';
    if (stored.revokedAt !== undefined) return 'revoked';
    return now >= stored.expiresAt ? 'expired' : 'open';
  }

  private view(id: string, stored: Stored, now: number): InviteView {
    return {
      id, name: stored.name, role: stored.role, status: this.status(stored, now), createdAt: stored.createdAt, expiresAt: stored.expiresAt,
      ...(stored.usedAt !== undefined ? { usedAt: stored.usedAt } : {}), ...(stored.revokedAt !== undefined ? { revokedAt: stored.revokedAt } : {}),
      ...(stored.failures ? { wrongTries: stored.failures } : {}),
    };
  }
}

function timingSafe(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
