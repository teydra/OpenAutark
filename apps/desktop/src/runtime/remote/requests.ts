// The accepting side of a pairing request (identity-sync §3.4, P5 30.11.2026): a new device asks this device over POST
// /peer/pair (kinds remote1, remote2, remote3, remoteCancel, remoteName – shared/link/sas.ts has the exchange), directly
// or sealed through the meeting server. remote1 names the code typed: this device's Company ID (a device of a new or
// existing person) or a Personal ID it answers for (one of that person's devices) – anything else is refused; the answer
// carries this device's certificate, so the new device checks that the code is really this company's, and says `types`.
// After remote2 the request shows here and on every device that may accept (remote/shown.ts); Accept takes the code the new
// device shows, typed (typed-code.ts). One with eight digits collects nothing before it said that its last four were right; were they wrong, its row shows again (reopen).
// A phone names its account in remote2 itself, so nobody can accept before the name is here; `new` never becomes someone
// who is in the company already. A PC names its person after it (remoteName); until a Company ID join names someone (or
// its key is listed here already), Accept is refused – the device's own name never becomes a person (2.1.83). A phone's My
// ID join that says it can take the account (accountPhone in remote1) may be accepted for the account (profile-phone.ts).
// The new device is stored only when it collects the acceptance with its session key (remote3): one that gave up never
// leaves a one-sided entry; the accepted answer carries the grant (remote/accept.ts – the company key, its certificate and
// row, the lists), sealed under the session key. The meeting server passes frames of 16 KB at most, and an account with
// several companies needs more: a requester that says `parts` collects a long sealed grant piece by piece (MAC'd); one that
// does not gets its main company alone. An answer it could not take at all stores nothing (accept.ts): both sides hear why.
// Decline, cancel, 5 minutes or requests turned off end it. Limits (request-limits.ts): only while findable; 3 open per lane; per 10 minutes 5 per address, 12 not accepted from this network and 8 through the meeting server; one per device; remote2 ≤ 60 s, and the first remote3 ≤ 60 s after it. The first answer wins.
// A join code (2.1.87 – invites.ts, a person's Accept given ahead): remote1 names it by its public id, the answer says `invite`,
// and the request never shows. After remote2 the new device sends the code's secret sealed under the session key (remoteInvite);
// one that opens and is the code's accepts it at once. A seal made for another pairing opens nowhere else.
// A phone's wait also carries, sealed, what it says about itself (shared/company/about.ts: its companies, its device mark); it goes to `link`.
// Owns: the request lifecycle (in memory only), limits and waiters on this side.
// Never: stores a device without a person's Accept (here, on another device, or ahead as a join code), or keeps nonces/keys beyond the request.

import { randomBytes } from 'node:crypto';
import type { RemoteIncoming } from '../../shared/model/remote.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { maskedDigits, plainLabel, shownLabel } from '../../shared/text/device-label.ts';
import { openAbout, openInvite, roleText, sealGrant } from '../../shared/company/index.ts';
import { b64url, fingerprintOf, fromB64url } from '../devices/keys.ts';
import { fail, parseJoiner, type Reply } from '../devices/pair-proof.ts';
import { sas } from '../../shared/link/index.ts';
import { REQUEST_TTL_MS, COMMIT_TTL_MS, MAX_OPEN, WAIT_MAX_MS, GRANT_PART, PAIR_PROTOCOL, IDENTITY_FAILED, INVITE_INVALID, ADDRESS_WINDOW_MS, RequestHits, askAgainText, fitted, heldUntil, laneOf, roomOf, throughServer, unnamedText, type Way } from './request-limits.ts';
import { CODE_TRIES, WRONG_CODES, compareTyped, endedThere, foundWrong, noMoreWord, notFinished, thirdWrong, typedAnswer, typedFor } from './typed-code.ts';
import { clashOf, peopleCalled } from './request-people.ts';
import type { Naming, PairRequest as Request, Stage, TargetDeps } from './request-types.ts';

export * from './request-limits.ts';
export type { AccountLink, Naming, Meaning, Accepted, Timers, TargetDeps } from './request-types.ts';

const STOPPED = 'This device stopped accepting requests.';
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const isOpen = (request: Request) => request.stage === 'committed' || request.stage === 'proving' || request.stage === 'shown';
export { roleText };

export class TargetRequests {
  private readonly deps: TargetDeps;
  private readonly bySession = new Map<string, Request>();
  private readonly hits = new RequestHits();
  private openUntil = 0; // until then a phone that says `back` asks openly from the start: a goodbye was not taken a moment ago

  constructor(deps: TargetDeps) { this.deps = deps; }

  /** True when this side holds the request with this id. */
  holds(id: string): boolean { return [...this.bySession.values()].some((request) => request.id === id); }

  /** Shown requests waiting for a person. */
  incoming(): RemoteIncoming[] {
    this.sweep();
    return [...this.bySession.values()].filter((request) => request.stage === 'shown' && !request.quiet).map((request) => this.view(request));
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
          return await this.onWait(body, { parts: body.parts === true, relayed: throughServer(remote.address ?? '') });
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
    const request = [...this.bySession.values()].find((entry) => entry.id === id && entry.stage === 'shown' && !entry.quiet);
    if (!request) throw new WorkforceError('not_found', 'This request is no longer open: it was answered or has ended.');
    const personal = request.meaning.kind === 'personal';
    const user = this.userOf(request);
    const refusal = this.deps.mayAccept(decider, user ?? 'new', personal, accept && naming.byAgent === true); // a decline is never an agent's Accept
    if (refusal) throw new WorkforceError('forbidden', refusal);
    if (!accept) return this.end(request, 'declined', 'The other device declined.');
    const digits = typedFor(request, naming.code, plainLabel(request.mine.name) || 'that PC', decider !== undefined);
    if (!personal && user === undefined && !request.proposedName) throw new WorkforceError('conflict', unnamedText(request.label));
    const clash = personal ? undefined : this.clash(request.info.pub, request.proposedName, request.newAccount);
    if (clash) throw new WorkforceError('conflict', clash);
    if (naming.as !== undefined && naming.as !== this.shownAs(request)) {
      this.deps.changed(); // the row as it is now
      throw new WorkforceError('conflict', 'Who joins has changed. Check the name and accept again.');
    }
    // only a phone's grant carries more companies; a PC adds them itself once it is in (company-offers.ts)
    if (naming.accountLink && (!personal || !request.account || decider)) throw new WorkforceError('forbidden', 'Link a profile on its own PC with My ID.');
    compareTyped(request, digits, (left) => (left ? this.deps.changed() : this.endWrong(request)));
    const here = decider === undefined && !naming.byAgent && naming.byHand;
    request.accepted = { ...(here ? { byHand: true as const } : {}), ...(here && naming.localPhone ? { localPhone: true as const } : {}), ...(naming.accountLink ? { accountLink: naming.accountLink } : {}), ...(user !== undefined ? { user } : { newPerson: { name: request.proposedName! } }), ...(naming.replace ? { replace: true } : {}) };
    this.hold(request);
    this.end(request, 'accepted');
  }

  /** Whose device Accept makes it – for decide and for every screen that shows the request; undefined: a new person. */
  private userOf(request: Request): number | undefined {
    if (request.meaning.kind === 'personal') return request.meaning.user;
    return request.proposedName ? peopleCalled(this.deps, request.proposedName)[0]?.n : this.deps.listedUser(request.info.pub);
  }

  /** Who joins, as the row shows it; an Accept sends it back (Naming.as). */
  private shownAs(request: Request): string { return `${this.userOf(request) ?? 'new'}:${request.proposedName ?? ''}`; }

  private clash(pub: string, name: string | undefined, newAccount?: boolean): string | undefined { return clashOf(this.deps, pub, name, newAccount); }

  /** Requests were turned off: every open request ends, declined. */
  closeAll(reason = STOPPED): void {
    for (const request of [...this.bySession.values()]) if (isOpen(request)) this.end(request, 'declined', reason);
  }

  /** The company stops: no timer of an open request outlives its database, and nobody waits on. */
  stop(): void { for (const request of [...this.bySession.values()]) { this.drop(request); for (const wake of [...request.waiters]) wake(); } }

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
    const now = this.deps.now(), id = `rr_${randomBytes(8).toString('hex')}`;
    const lane = laneOf(address, invite !== undefined);
    const open = [...this.bySession.values()].filter(isOpen);
    if (open.some((request) => request.info.id === info.id || request.info.pub === info.pub)) return fail('conflict', 'A request from this device already waits for an answer.');
    if (open.filter((request) => laneOf(request.address, request.invite !== undefined) === lane).length >= MAX_OPEN) return fail('rate_limited', 'Other devices are already asking here. Try again in a few minutes.');
    const tooMany = this.hits.take(id, address, invite !== undefined, now); // last: one that gets no place is not counted
    if (tooMany) return fail('rate_limited', tooMany);
    const request: Request = {
      ...(info.kind === 'phone' && body.accountPhone === true && meaning.kind === 'personal' ? { account: true } : {}),
      ...(typeof invite === 'string' ? { invite } : {}),
      id, session: randomBytes(16).toString('base64url'), meaning, info,
      label: shownLabel(info.name) || (info.kind === 'pc' ? 'PC' : 'Phone'), mine: self,
      address: /^(127\.|::1$|$)/.test(address) ? '' : address, eph: eph.privateKey, ephA: eph.pub, ephB, na, commit,
      stage: 'committed', expiresAt: now + COMMIT_TTL_MS, waiters: new Set(),
    };
    this.bySession.set(request.session, request);
    this.endsIn(request, COMMIT_TTL_MS);
    const company = plainLabel(this.deps.company(), 80);
    const person = meaning.kind === 'personal' ? plainLabel(this.deps.person(meaning.user!), 80) : '';
    const people = meaning.kind === 'company' && !request.invite ? this.deps.people().map((entry) => plainLabel(entry.name, 80)).filter(Boolean).slice(0, 200) : [];
    return {
      ok: true, session: request.session, device: self, eph: b64url(eph.pub), commit, kind: meaning.kind, cert, ...(request.invite ? { invite: true } : { types: true }),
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
      this.endsIn(request, COMMIT_TTL_MS);
      return { ok: true, na: b64url(request.na), sig };
    }
    const proposedName = named ? plainLabel(body.name as string, 80) || undefined : undefined;
    if (body.digits === 8) request.digits = 8;
    request.back = body.back === true && !request.digits && request.info.kind === 'phone' && request.meaning.kind === 'company';
    const clash = this.clash(request.info.pub, proposedName, newAccount);
    request.quiet = request.back && (clash !== undefined || this.deps.now() >= this.openUntil); // a clash waits for letBack: a goodbye says whose it is
    if (clash && !request.quiet) {
      this.drop(request);
      return fail('conflict', clash);
    }
    Object.assign(request, { t, key, code, proposedName, newAccount: named && newAccount, stage: 'shown' as Stage, expiresAt: this.deps.now() + REQUEST_TTL_MS });
    this.endsIn(request, COMMIT_TTL_MS); // its first wait follows at once and keeps it until expiresAt (onWait)
    if (!request.quiet) this.tell(request);
    this.deps.log.info(request.quiet ? 'pairing request of a phone that was here' : 'pairing request shown', { id: request.id, kind: request.meaning.kind, device: request.info.kind });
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
    this.hold(request);
    this.end(request, 'accepted');
    this.deps.log.info('pairing request accepted by a join code', { id: request.id, device: request.info.kind, own: redeemed.own });
    return { ok: true, status: 'accepted' };
  }

  private tell(request: Request): void {
    try { this.deps.shown(this.view(request)); } catch { /* the request still shows on the Devices page */ }
    this.deps.changed();
  }

  /** A phone that deleted this company itself is in again as the person it was. Any other needs an Accept: a quiet request ends here, and the next one shows. */
  private async letBack(request: Request): Promise<void> {
    const { back, mark } = request.about ?? {};
    const user = back && await this.deps.back(back, request.info, mark).catch(() => undefined);
    if (request.stage !== 'shown' || !this.live(request)) return;
    if (user === undefined) {
      if (!request.quiet) return; // it stands on the screens already
      const clash = this.clash(request.info.pub, request.proposedName, request.newAccount);
      request.again = clash === undefined;
      this.openUntil = this.deps.now() + ADDRESS_WINDOW_MS; // the next one shows from the start
      return this.end(request, 'declined', clash ?? askAgainText(plainLabel(request.mine.name) || 'the PC'));
    }
    request.accepted = { user };
    this.hold(request);
    this.end(request, 'accepted');
  }

  /** The requester's long wait for the decision (≤ 25 s; 'pending' → it asks again). Only its session key may ask. */
  private async onWait(body: Record<string, unknown>, way: Way, maxMs = WAIT_MAX_MS): Promise<Reply> {
    const request = this.bySession.get(String(body.session ?? ''));
    if (!request || !request.key || !sas.macOk(await sas.mac(request.key, 'remote-wait', request.session), body.mac)) return { ok: true, status: 'expired' };
    if (!request.waits && this.live(request)) { request.waits = true; this.endsIn(request, request.expiresAt - this.deps.now()); }
    if (body.about !== undefined && !request.about && request.info.kind === 'phone') request.about = await openAbout(request.key, request.t!, body.about) ?? {};
    if (request.back) await (request.lettingBack ??= this.letBack(request));
    if (body.again !== undefined && await foundWrong(request, body.again)) this.reopen(request);
    if (request.stage === 'shown') {
      await new Promise<void>((resolve) => {
        const done = () => { request.waiters.delete(done); this.deps.timers.clear(timer); resolve(); };
        const timer = this.deps.timers.set(done, Math.max(0, Math.min(maxMs, request.expiresAt - this.deps.now())));
        request.waiters.add(done);
      });
    }
    switch (request.stage) {
      case 'accepted': return request.lastTyped && !(request.proved ||= body.proved === true) ? await typedAnswer(request) : await this.deliver(request, way);
      case 'declined': return { ok: true, status: 'declined', reason: request.reason, ...(request.again ? { again: true } : {}) };
      case 'shown': return { ok: true, status: 'pending', expiresAt: request.expiresAt };
      default: return { ok: true, status: 'expired' };
    }
  }

  /** The last four typed were wrong: the same row shows again, for a minute at least, and nothing of that Accept is left. The third wrong code ends it. */
  private reopen(request: Request): void {
    request.wrong = (request.wrong ?? 0) + 1;
    if (request.wrong >= CODE_TRIES) return this.endWrong(request);
    if (!this.deps.findable()) return this.end(request, 'declined', STOPPED); // turned off meanwhile
    Object.assign(request, { stage: 'shown' as Stage, accepted: undefined, lastTyped: undefined });
    this.hold(request);
    this.deps.changed();
  }

  /** The third wrong code. */
  private endWrong(request: Request): void { this.end(request, 'declined', WRONG_CODES); this.deps.notLinked(thirdWrong(request.label)); }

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

  /** Runs `link` once and seals its grant (once too: the seal's key and counter serve one text); a refusal declines the request, with one reason for both sides. */
  private async linkOnce(request: Request, way: Way): Promise<Reply | undefined> {
    this.hold(request); // linking may outlast what is left of the request
    try {
      const room = roomOf(way);
      const made = await this.deps.link({ info: request.info, kind: request.meaning.kind, ...request.accepted, ...(request.about ? { about: request.about } : {}), room, wanted: () => this.live(request) && request.stage === 'accepted' });
      this.hold(request); // linking the account's companies may have taken most of the time
      this.deps.log.info('pairing request linked', { id: request.id, kind: request.meaning.kind, device: request.info.kind });
      request.grant = await sealGrant(request.key!, request.t!, fitted(made, room, (leftOut) => this.deps.log.warn('pairing answer shortened to its main company', { id: request.id, companiesLeftOut: leftOut })));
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
    if (request.stage === 'accepted' && request.lastTyped && !request.proved) this.deps.notLinked(endedThere(request.label));
    if (request.stage === 'accepted' && request.delivered) { this.drop(request); this.deps.notLinked(notFinished(request.label)); } // a device that is in cancels no more
    if (isOpen(request) || (request.stage === 'accepted' && !request.delivered)) this.end(request, 'cancelled', 'Cancelled on the other device.');
    return { ok: true };
  }

  // ---------------------------------------------------------------- lifecycle

  /** Still held and not past its end, also when the timer that ends it is late. */
  private live(request: Request): boolean { return this.bySession.get(request.session) === request && this.deps.now() < request.expiresAt; }

  /** An accepted answer stays a while longer: at the Accept, once it is sealed and at each new piece, up to its upper limit. */
  private hold(request: Request): void {
    const now = this.deps.now();
    const until = heldUntil(request.expiresAt, request.acceptedAt ??= now, now);
    if (until === request.expiresAt || !this.live(request)) return;
    request.expiresAt = until;
    this.endsIn(request, until - now);
  }

  /** It ends after `ms`, whatever was set before. */
  private endsIn(request: Request, ms: number): void { this.deps.timers.clear(request.timer); request.timer = this.deps.timers.set(() => this.expire(request), ms); }

  /** A decided request stays until its expiry, so a requester that missed the answer gets it again. */
  private end(request: Request, stage: Stage, reason?: string): void {
    const shown = request.stage === 'shown';
    Object.assign(request, { stage, reason });
    if (stage === 'accepted') this.hits.accepted(request.id);
    for (const wake of [...request.waiters]) wake();
    if (shown) this.deps.changed();
    if (stage === 'cancelled') this.drop(request);
  }

  private expire(request: Request): void {
    const silent = request.stage === 'accepted' && request.lastTyped !== undefined && !request.proved;
    if (isOpen(request)) this.end(request, 'expired');
    this.drop(request);
    if (silent) this.deps.notLinked(noMoreWord(request.label));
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

  /** The name the device `id` asked with, as it is stored. The row shows it with dots where it looks like a code. */
  sentName(id: string): string { return plainLabel([...this.bySession.values()].find((request) => request.id === id)?.info.name); }

  private view(request: Request): RemoteIncoming {
    const user = this.userOf(request);
    return {
      id: request.id, kind: request.meaning.kind, deviceKind: request.info.kind, deviceId: request.info.id, name: request.label,
      fingerprint: fingerprintOf(fromB64url(request.info.pub)), types: true, ...(request.digits ? { digits: request.digits } : {}), ...(request.wrong ? { left: CODE_TRIES - request.wrong } : {}), ...(request.address ? { address: request.address } : {}),
      ...(request.account ? { account: true } : {}),
      expiresAt: request.expiresAt, ...(request.proposedName ? { proposedName: maskedDigits(request.proposedName) } : {}), as: this.shownAs(request),
      ...(user !== undefined ? { user: { n: user, name: plainLabel(this.deps.person(user), 80) || `Person ${user}` } } : {}),
    };
  }
}
