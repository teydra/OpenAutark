// The accepting side of a pairing request (identity-sync §3.4, P5 30.11.2026): a new device asks this device over POST
// /peer/pair (kinds remote1, remote2, remote3, remoteCancel, remoteName – shared/link/sas.ts has the exchange), directly
// or sealed through the meeting server. remote1 names the code typed: this device's Company ID (a device of a new or
// existing person) or a Personal ID it answers for (one of that person's devices) – anything else is refused; the answer
// carries this device's certificate, so the new device checks that the code is really this company's. After remote2 the
// request shows here and on every device that may accept (remote/shown.ts) with the 4-digit code the new device shows too.
// A phone names its account in remote2 itself, so nobody can accept before the name is here; `new` never becomes someone
// who is in the company already. A PC names its person after it (remoteName); until a Company ID join names someone (or
// its key is listed here already), Accept is refused – the device's own name never becomes a person (2.1.83).
// The new device is stored only when it collects the acceptance with its session key (remote3): one that gave up never
// leaves a one-sided entry; the accepted answer carries the grant (remote/accept.ts – the company key, its certificate and
// row, the lists), sealed under the session key. The meeting server passes frames of 16 KB at most, and an account with
// several companies needs more: a requester that says `parts` collects a long sealed grant piece by piece (MAC'd); one that
// does not gets its main company alone. An answer it could not take at all stores nothing (accept.ts measures first): both
// sides hear why. Decline, cancel, 5 minutes or requests turned off end it. Limits: only
// while findable; 3 open; 5 per address per 10 minutes; one per device; remote2 ≤ 60 s. The first answer wins.
// A join code (2.1.87, 21.12.2026 – invites.ts, a person's Accept given ahead): remote1 names it by its public id, the
// answer says `invite`, and the request never shows. After remote2 – both keys proven over the transcript – the new device
// sends the code's secret sealed under the session key (remoteInvite); a secret that opens and is the code's accepts it
// at once, under the same limits as any request. A seal made for another pairing opens nowhere else.
// Owns: the request lifecycle (in memory only), limits and waiters on this side.
// Never: stores a device without a person's Accept (here, on another device, or ahead as a join code), or keeps nonces/keys beyond the request.

import { randomBytes } from 'node:crypto';
import type { JoinKind, NewPerson, RemoteIncoming } from '../../shared/model/remote.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { plainLabel } from '../../shared/text/device-label.ts';
import { openInvite, roleText, sealGrant, sealedLength, type Cert } from '../../shared/company/index.ts';
import type { Redeemed, Refusal } from './invites.ts';
import { b64url, fingerprintOf, fromB64url } from '../devices/keys.ts';
import { fail, parseJoiner, type JoinerInfo, type Reply } from '../devices/pair-proof.ts';
import { sas, type Key } from '../../shared/link/index.ts';
import { REQUEST_TTL_MS, COMMIT_TTL_MS, MAX_OPEN, WAIT_MAX_MS, GRANT_PART, PAIR_PROTOCOL, IDENTITY_FAILED, AddressHits, heldUntil, roomOf, type Way } from './request-limits.ts';

export * from './request-limits.ts';

/** 'proving': a join code's request after remote2, until its sealed secret comes (it never shows). */
type Stage = 'committed' | 'proving' | 'shown' | 'accepted' | 'declined' | 'expired' | 'cancelled';

/** Accept's options (remote.decide). The company side only accepts or declines: the joining side names its person. */
export type AccountLink = (info: JoinerInfo, wanted?: () => boolean) => Promise<unknown[]>;
export interface Naming {
  accountLink?: AccountLink;
  /** The Accept covers the person's account on this PC, except these companies (profile-phone.ts keepScope). */
  except?: string[];
  /** A phone of the account was accepted for this company only. */
  alone?: boolean;
  /** A phone that pairs again: end its older rows (main 9b75c069). */
  replace?: boolean;
  /** The row's `as` the person saw when they accepted: another name since then is refused. Absent from a device before 0.3.67. */
  as?: string;
}
/** What the code typed means here. */
export interface Meaning { kind: JoinKind; user?: number }
/**
 * What `link` gets: the new device, what the code meant and the person's answer. `room`: the longest sealed grant the
 * device takes (absent: GRANT_MAX) – `link` refuses a longer one before it stores anything. `wanted`: false once the
 * request ended (cancelled, expired) – asked after every wait, right before something is stored.
 */
export interface Accepted { room?: number; wanted?: () => boolean; accountLink?: AccountLink; alone?: boolean; except?: string[]; info: JoinerInfo; kind: JoinKind; user?: number; newPerson?: NewPerson; replace?: boolean }

interface Request {
  id: string; session: string; meaning: Meaning; info: JoinerInfo; address: string; label: string;
  /** This device's info as sent in the answer to remote1 (the transcript covers exactly that). */
  mine: JoinerInfo;
  eph: Key; ephA: Uint8Array; ephB: Uint8Array; na: Uint8Array; commit: string; t?: Uint8Array; key?: Uint8Array; code?: string;
  stage: Stage; expiresAt: number; timer?: unknown; reason?: string; accepted?: Omit<Accepted, 'info' | 'kind'>; delivered?: boolean;
  /** The sealed grant, repeated to a requester that asks again. */
  grant?: string;
  acceptedAt?: number;
  /** The pieces of it collected so far: only a new one keeps the answer longer. */
  collected?: Set<number>;
  accountPhone?: boolean;
  proposedName?: string;
  /** The joining phone made a new account: it never joins as someone who is here. */
  newAccount?: boolean;
  linking?: Promise<Reply | undefined>;
  /** The join code's public id this request proves (invites.ts). */
  invite?: string;
  waiters: Set<() => void>;
}

export interface Timers { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void } // one-shot; tests pass fakes

export interface TargetDeps {
  now(): number;
  timers: Timers;
  /** Is this device accepting requests now (settings.devices.findable, the company exists, the key is here)? */
  findable(): boolean;
  self(): JoinerInfo;
  signer: { sign(data: Uint8Array): Uint8Array };
  /** What `code` means on this device (its Company ID, a Personal ID it answers for), else undefined. */
  meaning(code: string): Promise<Meaning | undefined>;
  /** This device's certificate (the requester checks it proves the code). */
  cert(): Cert | undefined;
  /** The company's name and – a My ID join – that person's name, told in the answer to remote1. */
  company(): string;
  person(user: number): string;
  /** The company's people (humans) a Company ID join may join as; their names go to the joining side in the answer to remote1. */
  people(): Array<{ n: number; name: string }>;
  /** The user whose device the key `pub` already is here (a join whose answer got lost), else undefined. */
  listedUser(pub: string): number | undefined;
  /** May the device with key `decider` (undefined: this one) accept for `forUser`? `own`: only that user's devices (My ID). A refusal text, else undefined. */
  mayAccept(decider: string | undefined, forUser: number | 'new', own?: boolean): string | undefined;
  /** Stores the accepted device, makes the numbers and returns the grant to hand over (remote/accept.ts). Throws to refuse. */
  link(accepted: Accepted): Promise<unknown>;
  /** An accepted device could not be added: tell the person here once, with the reason the device gets. */
  notLinked(note: { title: string; body: string }): void;
  /** A request is shown: tell the person once (a notification). */
  shown(view: RemoteIncoming): void;
  changed(): void;
  log: { info(message: string, data?: Record<string, unknown>): void; warn(message: string, data?: Record<string, unknown>): void };
  /** The join codes made here (invites.ts); absent: a request that names one is refused. */
  invites?: {
    known(id: unknown, pub: string): Refusal | undefined;
    redeem(id: string, secret: Uint8Array, pub: string): Promise<Redeemed | Refusal>;
  };
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const isOpen = (request: Request) => request.stage === 'committed' || request.stage === 'proving' || request.stage === 'shown';
const INVITE_INVALID = 'This join code is not valid.';
/** A Company ID join that names nobody (2.1.83: each such Accept made one more nameless person called like the PC). */
export const unnamedText = (device: string): string => `${device} has not said who joins yet. On ${device}, pick a person under Join as or type a new name, then accept here.`;
export { roleText };

export class TargetRequests {
  private readonly deps: TargetDeps;
  private readonly bySession = new Map<string, Request>();
  private readonly hits = new AddressHits();

  constructor(deps: TargetDeps) { this.deps = deps; }

  /** True when this side holds the request with this id. */
  holds(id: string): boolean { return [...this.bySession.values()].some((request) => request.id === id); }

  /** Shown requests waiting for a person. */
  incoming(): RemoteIncoming[] {
    this.sweep();
    return [...this.bySession.values()].filter((request) => request.stage === 'shown').map((request) => this.view(request));
  }

  /** POST /peer/pair with a pairing kind. Never throws. */
  async handle(body: Record<string, unknown>, remote: { address?: string }): Promise<Reply> {
    try {
      this.sweep();
      switch (body.kind) {
        case 'remote1': return await this.onAsk(body, remote.address ?? '');
        case 'remote2': return await this.onReveal(body);
        case 'remote3':
          if (body.part !== undefined) return await this.onPart(body);
          return await this.onWait(body, { parts: body.parts === true, relayed: remote.address?.startsWith('relay:') === true });
        case 'remoteCancel': return await this.onCancel(body);
        case 'remoteName': return await this.onName(body);
        case 'remoteInvite': return await this.onInvite(body);
        default: return fail('bad_request', 'Unknown request.');
      }
    } catch (error) {
      this.deps.log.warn('pairing request failed', { error: errorText(error) });
      return fail('bad_request', error instanceof WorkforceError ? error.message : 'The request failed.');
    }
  }

  /**
   * A person's answer (remote.decide, here or from another device – `decider` its key): accept or decline, nothing more. A
   * My ID join is that user's device and only their devices confirm it; a Company ID join is the person the joining side
   * named – an existing one by that name, else a new person with it. A device that names nobody is that person's again
   * when its key is listed here; else its Accept is refused until it names someone (2.1.83: every unnamed Accept made one
   * more nameless person called like the PC). The device's own name never picks a person – two people's phones of one model share it ("iPhone").
   */
  decide(id: string, accept: boolean, naming: Naming = {}, decider?: string): void {
    this.sweep();
    const request = [...this.bySession.values()].find((entry) => entry.id === id && entry.stage === 'shown');
    if (!request) throw new WorkforceError('not_found', 'This request is no longer open: it was answered or has ended.');
    const personal = request.meaning.kind === 'personal';
    const user = this.userOf(request);
    const refusal = this.deps.mayAccept(decider, user ?? 'new', personal);
    if (refusal) throw new WorkforceError('forbidden', refusal);
    if (!accept) return this.end(request, 'declined', 'The other device declined.');
    if (!personal && user === undefined && !request.proposedName) throw new WorkforceError('conflict', unnamedText(request.label));
    const clash = personal ? undefined : this.clash(request.info.pub, request.proposedName, request.newAccount);
    if (clash) throw new WorkforceError('conflict', clash);
    if (naming.as !== undefined && naming.as !== this.shownAs(request)) {
      this.deps.changed(); // the row as it is now
      throw new WorkforceError('conflict', 'Who joins has changed. Check the name and accept again.');
    }
    if (naming.accountLink && (!personal || !request.accountPhone || decider)) throw new WorkforceError('forbidden', 'Link a profile on its own PC with My ID.');
    request.accepted = { ...(naming.accountLink ? { accountLink: naming.accountLink } : {}), ...(naming.alone && request.accountPhone ? { alone: true } : {}), ...(naming.except && request.accountPhone && !decider ? { except: naming.except } : {}), ...(user !== undefined ? { user } : { newPerson: { name: request.proposedName ?? request.label } }), ...(naming.replace ? { replace: true } : {}) };
    request.acceptedAt = this.deps.now();
    this.hold(request);
    this.end(request, 'accepted');
  }

  /** Whose device Accept makes it – for decide and for every screen that shows the request; undefined: a new person. */
  private userOf(request: Request): number | undefined {
    if (request.meaning.kind === 'personal') return request.meaning.user;
    return request.proposedName ? this.peopleCalled(request.proposedName)[0]?.n : this.deps.listedUser(request.info.pub);
  }

  /** Who joins, as the row shows it; an Accept sends it back (Naming.as). */
  private shownAs(request: Request): string { return `${this.userOf(request) ?? 'new'}:${request.proposedName ?? ''}`; }

  private peopleCalled(name: string): Array<{ n: number; name: string }> {
    const same = (value: string) => plainLabel(value, 80).toLowerCase(); // as the joining side saw it
    const wanted = same(name);
    return this.deps.people().filter((person) => same(person.name) === wanted);
  }

  /**
   * Why this device cannot join under this name, else undefined: it is someone else's device here already, a new account
   * with a name that is taken, or a name two people share.
   */
  private clash(pub: string, name: string | undefined, newAccount?: boolean): string | undefined {
    const listed = name ? this.deps.listedUser(pub) : undefined;
    if (listed !== undefined) {
      const called = this.peopleCalled(name!);
      if (!newAccount && called.length === 1 && called[0].n === listed) return undefined;
      const owner = plainLabel(this.deps.person(listed), 80);
      return this.peopleCalled(owner).length === 1 ? `This device already belongs to ${owner} here. Join as ${owner}.` : 'This device already belongs to someone here. Join with My ID instead.';
    }
    const same = name ? this.peopleCalled(name).length : 0;
    if (newAccount && same) return `Someone called ${name} is already in this company. Use another name – or My ID, if that is you.`;
    return same > 1 ? `More than one person here is called ${name}. Join with My ID instead.` : undefined;
  }

  /** Requests were turned off: every open request ends, declined. */
  closeAll(reason = 'This device stopped accepting requests.'): void {
    for (const request of [...this.bySession.values()]) if (isOpen(request)) this.end(request, 'declined', reason);
  }

  // ---------------------------------------------------------------- protocol steps

  private async onAsk(body: Record<string, unknown>, address: string): Promise<Reply> {
    if (!this.deps.findable()) return fail('forbidden', 'This device does not accept requests to join (settings.devices.findable).');
    const info = parseJoiner(body.device);
    const ephB = sas.bytesOf(body.eph);
    if (!info || !ephB || body.v !== PAIR_PROTOCOL) return fail('bad_request', 'Update Autark on the device that asks.');
    const typed = typeof body.code === 'string' && /^\d{9}$/.test(body.code) ? body.code : '';
    const meaning = typed ? await this.deps.meaning(typed) : undefined;
    const cert = this.deps.cert();
    if (!meaning || !cert) return fail('not_found', 'This is not a device of the company that code names.');
    const invite = body.invite;
    if (invite !== undefined) { // a join code: only a Company ID names it, and only the device that made it knows it
      if (!this.deps.invites || meaning.kind !== 'company') return fail('not_found', 'This join code is not known on this device.');
      const refused = this.deps.invites.known(invite, info.pub);
      if (refused) return fail(refused.code, refused.message);
    }
    // the asynchronous part first: every check and the new request below run in one synchronous stretch
    const eph = await sas.newEphemeral();
    const na = sas.newNonce();
    const commit = await sas.commitment(eph.pub, ephB, na);
    const self = this.deps.self();
    if (info.id === self.id || info.pub === self.pub) return fail('bad_request', 'A device cannot join itself.');
    const now = this.deps.now();
    if (!this.hits.take(address || 'unknown', now)) return fail('rate_limited', 'Too many requests from this address. Try again in a few minutes.');
    const open = [...this.bySession.values()].filter(isOpen);
    if (open.some((request) => request.info.id === info.id || request.info.pub === info.pub)) return fail('conflict', 'A request from this device already waits for an answer.');
    if (open.length >= MAX_OPEN) return fail('rate_limited', 'Other devices are already asking here. Try again in a few minutes.');
    const request: Request = {
      ...(info.kind === 'phone' && body.accountPhone === true && meaning.kind === 'personal' ? { accountPhone: true } : {}),
      ...(typeof invite === 'string' ? { invite } : {}),
      id: `rr_${randomBytes(8).toString('hex')}`, session: randomBytes(16).toString('base64url'), meaning, info,
      label: plainLabel(info.name) || (info.kind === 'pc' ? 'PC' : 'Phone'), mine: self,
      address: /^(127\.|::1$|$)/.test(address) ? '' : address, eph: eph.privateKey, ephA: eph.pub, ephB, na, commit,
      stage: 'committed', expiresAt: now + COMMIT_TTL_MS, waiters: new Set(),
    };
    this.bySession.set(request.session, request);
    request.timer = this.deps.timers.set(() => this.expire(request), COMMIT_TTL_MS);
    const company = plainLabel(this.deps.company(), 80);
    const person = meaning.kind === 'personal' ? plainLabel(this.deps.person(meaning.user!), 80) : '';
    const people = meaning.kind === 'company' && !request.invite ? this.deps.people().map((entry) => plainLabel(entry.name, 80)).filter(Boolean).slice(0, 200) : [];
    return {
      ok: true, session: request.session, device: self, eph: b64url(eph.pub), commit, kind: meaning.kind, cert, ...(request.invite ? { invite: true } : {}),
      ...(meaning.user !== undefined ? { user: meaning.user } : {}), ...(company ? { company } : {}), ...(person ? { person } : {}), ...(people.length ? { people } : {}),
    };
  }

  /** The new person's proposed name (a Company ID join), MAC'd with the session key; a later one replaces it, an empty one clears it. */
  private async onName(body: Record<string, unknown>): Promise<Reply> {
    const request = this.bySession.get(String(body.session ?? ''));
    if (!request?.key || request.stage !== 'shown') return fail('not_found', 'This request is no longer open.');
    if (typeof body.name !== 'string' || body.name.length > 200 || !sas.macOk(await sas.mac(request.key, 'remote-name', request.session, body.name), body.mac)) return fail('forbidden', 'Not your request.');
    const name = plainLabel(body.name, 80);
    if ((request.stage as Stage) !== 'shown') return fail('not_found', 'This request is no longer open.'); // answered during the check, under the name before
    if (request.meaning.kind !== 'company' || name === (request.proposedName ?? '')) return { ok: true };
    const clash = this.clash(request.info.pub, name, request.newAccount);
    if (clash) {
      // a phone before 0.3.67 gives up here without a cancel: its request must not stay on the screens
      if (request.info.kind === 'phone' && !request.proposedName) this.end(request, 'declined', clash);
      return fail('conflict', clash);
    }
    request.proposedName = name || undefined;
    this.deps.changed();
    return { ok: true };
  }

  private async onReveal(body: Record<string, unknown>): Promise<Reply> {
    const request = this.bySession.get(String(body.session ?? ''));
    const nb = sas.bytesOf(body.nb, 16);
    if (!request || request.stage !== 'committed') return fail('not_found', 'This request is no longer open.');
    const t = await sas.transcript(request.mine, request.info, request.ephA, request.ephB, request.commit, roleText(request.meaning));
    if (!nb || !(await sas.verifySide(request.info.pub, 'B', t, body.sig))) {
      this.drop(request);
      return fail('forbidden', IDENTITY_FAILED);
    }
    const key = await sas.sessionKey(request.eph, request.ephB, t);
    const code = await sas.matchCode(t, request.na, nb);
    const named = request.meaning.kind === 'company' && !request.invite && body.name !== undefined;
    const newAccount = body.new === true;
    if (named && (typeof body.name !== 'string' || body.name.length > 200 || !sas.macOk(await sas.mac(key, 'remote-name', request.session, body.name, newAccount), body.mac))) {
      this.drop(request);
      return fail('forbidden', 'Not your request.');
    }
    if (request.stage !== 'committed' || this.bySession.get(request.session) !== request) return fail('not_found', 'This request is no longer open.');
    const sig = b64url(this.deps.signer.sign(sas.signedBytes('A', t)));
    if (request.invite) { // shown nowhere: the sealed secret comes next (onInvite), or the request ends soon
      Object.assign(request, { t, key, code, stage: 'proving' as Stage, expiresAt: this.deps.now() + COMMIT_TTL_MS });
      this.deps.timers.clear(request.timer);
      request.timer = this.deps.timers.set(() => this.expire(request), COMMIT_TTL_MS);
      return { ok: true, na: b64url(request.na), sig };
    }
    const proposedName = named ? plainLabel(body.name as string, 80) || undefined : undefined;
    const clash = this.clash(request.info.pub, proposedName, newAccount);
    if (clash) {
      this.drop(request);
      return fail('conflict', clash);
    }
    Object.assign(request, { t, key, code, proposedName, newAccount: named && newAccount, stage: 'shown' as Stage, expiresAt: this.deps.now() + REQUEST_TTL_MS });
    this.deps.timers.clear(request.timer);
    request.timer = this.deps.timers.set(() => this.expire(request), REQUEST_TTL_MS);
    const view = this.view(request);
    try { this.deps.shown(view); } catch { /* the request still shows on the Devices page */ }
    this.deps.log.info('pairing request shown', { id: request.id, kind: request.meaning.kind, device: request.info.kind });
    this.deps.changed();
    return { ok: true, na: b64url(request.na), sig, ...(named ? { named: true } : {}) };
  }

  /**
   * A join code's secret, sealed under this pairing's session key (only after remote2: both keys are proven by then, so
   * nobody between the two devices could have put their own key in). It opens, is the code's and is not used up: the
   * request is accepted as the device the code was made for, with no screen. Anything else ends the request.
   */
  private async onInvite(body: Record<string, unknown>): Promise<Reply> {
    const request = this.bySession.get(String(body.session ?? ''));
    if (!request?.key || !request.t || !request.invite || request.stage !== 'proving' || !this.deps.invites) return fail('not_found', 'This request is no longer open.');
    const secret = await openInvite(request.key, request.t, body.sealed);
    if (!secret) { // not sealed under this session's key: another pairing's, or changed on the way – the code stays open
      this.drop(request);
      return fail('forbidden', INVITE_INVALID);
    }
    const redeemed = await this.deps.invites.redeem(request.invite, secret, request.info.pub);
    if (!('own' in redeemed)) {
      this.drop(request);
      return fail(redeemed.code, redeemed.message);
    }
    if ((request.stage as Stage) !== 'proving' || !this.live(request)) return fail('not_found', 'This request is no longer open.');
    const forUser = redeemed.user ?? 'new';
    const refusal = this.deps.mayAccept(undefined, forUser, redeemed.own) ?? (redeemed.own ? undefined : this.clash(request.info.pub, redeemed.newPerson?.name ?? this.deps.person(redeemed.user!), false));
    if (refusal) {
      this.drop(request);
      return fail('conflict', refusal);
    }
    request.accepted = redeemed.user !== undefined ? { user: redeemed.user } : { newPerson: redeemed.newPerson! };
    request.acceptedAt = this.deps.now();
    this.hold(request);
    this.end(request, 'accepted');
    this.deps.log.info('pairing request accepted by a join code', { id: request.id, device: request.info.kind, own: redeemed.own });
    return { ok: true, status: 'accepted' };
  }

  /** The requester's long wait for the decision (≤ 55 s; 'pending' → it asks again). Only its session key may ask. */
  private async onWait(body: Record<string, unknown>, way: Way, maxMs = WAIT_MAX_MS): Promise<Reply> {
    const request = this.bySession.get(String(body.session ?? ''));
    if (!request || !request.key || !sas.macOk(await sas.mac(request.key, 'remote-wait', request.session), body.mac)) return { ok: true, status: 'expired' };
    if (request.stage === 'shown') {
      await new Promise<void>((resolve) => {
        const done = () => { request.waiters.delete(done); this.deps.timers.clear(timer); resolve(); };
        const timer = this.deps.timers.set(done, Math.max(0, Math.min(maxMs, request.expiresAt - this.deps.now())));
        request.waiters.add(done);
      });
    }
    switch (request.stage) {
      case 'accepted': return await this.deliver(request, way);
      case 'declined': return { ok: true, status: 'declined', reason: request.reason };
      case 'shown': return { ok: true, status: 'pending', expiresAt: request.expiresAt };
      default: return { ok: true, status: 'expired' };
    }
  }

  /** The requester collects the acceptance: now the device is stored and the grant made (once; a repeated wait gets the same). */
  private async deliver(request: Request, way: Way): Promise<Reply> {
    if (!request.delivered) {
      const refused = await (request.linking ??= this.linkOnce(request, way));
      if (refused) return refused;
    }
    const sealed = request.grant!;
    const mac = await sas.mac(request.key!, 'remote-accept', request.mine, b64url(request.t!));
    const long = way.parts && sealed.length > GRANT_PART;
    return { ok: true, status: 'accepted', device: request.mine, mac, ...(long ? { parts: Math.ceil(sealed.length / GRANT_PART) } : { grant: sealed }) };
  }

  /** One piece of a long grant, for the session key only; the pieces open together or not at all. */
  private async onPart(body: Record<string, unknown>): Promise<Reply> {
    const request = this.bySession.get(String(body.session ?? ''));
    const part = Number.isSafeInteger(body.part) ? body.part as number : -1;
    if (!request?.key || part < 0 || !sas.macOk(await sas.mac(request.key, 'remote-part', request.session, part), body.mac)) return { ok: true, status: 'expired' };
    const grant = request.delivered ? request.grant!.slice(part * GRANT_PART, (part + 1) * GRANT_PART) : '';
    if (!grant) return { ok: true, status: 'expired' };
    const collected = request.collected ??= new Set();
    if (!collected.has(part)) { collected.add(part); this.hold(request); }
    return { ok: true, status: 'part', part, grant };
  }

  /**
   * The grant as this requester can take it: an account longer than `room` goes as its main company alone, which `link`
   * measured before it stored the device (a phone since 0.3.67 asks for the others over its link).
   */
  private fitted(request: Request, grant: unknown, room: number): unknown {
    const { companies, ...main } = grant as { companies?: unknown[] };
    if (!companies?.length || sealedLength(grant) <= room) return grant;
    this.deps.log.warn('pairing answer shortened to its main company', { id: request.id, companiesLeftOut: companies.length });
    return main;
  }

  /** Runs `link` once and seals its grant (once too: the seal's key and counter serve one text); a refusal declines the request, with one reason for both sides. */
  private async linkOnce(request: Request, way: Way): Promise<Reply | undefined> {
    this.hold(request); // linking may outlast what is left of the request
    try {
      const room = roomOf(way);
      const made = await this.deps.link({ info: request.info, kind: request.meaning.kind, ...request.accepted, room, wanted: () => this.live(request) && request.stage === 'accepted' });
      this.hold(request); // linking the account's companies may have taken most of the time
      this.deps.log.info('pairing request linked', { id: request.id, kind: request.meaning.kind, device: request.info.kind });
      request.grant = await sealGrant(request.key!, request.t!, this.fitted(request, made, room));
      request.delivered = true;
      this.hold(request);
      return undefined;
    } catch (error) {
      if (request.stage === 'cancelled') return { ok: true, status: 'expired' }; // whoever cancelled it knows
      request.stage = 'declined';
      const reason = request.reason = error instanceof WorkforceError ? error.message : `${request.label} could not be added to the company.`;
      this.deps.log.warn('pairing request not linked', { id: request.id, error: errorText(error) });
      try { this.deps.notLinked({ title: `${request.label} was not added`, body: reason }); } catch { /* the device still hears it */ }
      return { ok: true, status: 'declined', reason };
    }
  }

  private async onCancel(body: Record<string, unknown>): Promise<Reply> {
    const request = this.bySession.get(String(body.session ?? ''));
    if (!request) return { ok: true };
    if (request.key && !sas.macOk(await sas.mac(request.key, 'remote-cancel', request.session), body.mac)) return fail('forbidden', 'Not your request.');
    if (isOpen(request) || (request.stage === 'accepted' && !request.delivered)) this.end(request, 'cancelled', 'Cancelled on the other device.');
    return { ok: true };
  }

  // ---------------------------------------------------------------- lifecycle

  /** Still held and not past its end, also when the timer that ends it is late. */
  private live(request: Request): boolean { return this.bySession.get(request.session) === request && this.deps.now() < request.expiresAt; }

  /** An accepted answer stays a while longer: at the Accept, once it is sealed and at each new piece, up to its upper limit. */
  private hold(request: Request): void {
    const now = this.deps.now();
    const until = heldUntil(request.expiresAt, request.acceptedAt ?? now, now);
    if (until === request.expiresAt || !this.live(request)) return;
    request.expiresAt = until;
    this.deps.timers.clear(request.timer);
    request.timer = this.deps.timers.set(() => this.expire(request), until - now);
  }

  /** A decided request stays until its expiry, so a requester that missed the answer gets it again. */
  private end(request: Request, stage: Stage, reason?: string): void {
    const shown = request.stage === 'shown';
    request.stage = stage;
    request.reason = reason;
    for (const wake of [...request.waiters]) wake();
    if (shown) this.deps.changed();
    if (stage === 'cancelled') this.drop(request);
  }

  private expire(request: Request): void {
    if (isOpen(request)) this.end(request, 'expired');
    this.drop(request);
  }

  /** Lazy expiry (a missed timer, or tests on a manual clock). */
  private sweep(): void {
    const now = this.deps.now();
    for (const request of [...this.bySession.values()]) if (now >= request.expiresAt) this.expire(request);
  }

  private drop(request: Request): void {
    this.deps.timers.clear(request.timer);
    this.bySession.delete(request.session);
  }

  private view(request: Request): RemoteIncoming {
    const user = this.userOf(request);
    return {
      id: request.id, kind: request.meaning.kind, deviceKind: request.info.kind, deviceId: request.info.id, name: request.label,
      fingerprint: fingerprintOf(fromB64url(request.info.pub)), code: request.code ?? '', ...(request.address ? { address: request.address } : {}),
      ...(request.accountPhone ? { accountPhone: true } : {}),
      expiresAt: request.expiresAt, ...(request.proposedName ? { proposedName: request.proposedName } : {}), as: this.shownAs(request),
      ...(user !== undefined ? { user: { n: user, name: plainLabel(this.deps.person(user), 80) || `Person ${user}` } } : {}),
    };
  }
}
