// Pairing devices to a company – one flow, two codes (identity-sync §3.4, P5 30.11.2026), the wiring: this device as the
// Devices page shows it (its Company ID and My ID from runtime/company, its numbers, whether it accepts requests –
// settings.devices.findable and the company key here), the requests other devices make here (requests.ts, decided by a
// person here or on another device that may accept – shown.ts), this device's own request (join.ts, find.ts) and what
// Accept and an accepted answer do (accept.ts, grant.ts). While findable and the peer listener is open, LAN hello probes are
// answered with this device's key, certificate and the users it answers for. On a fresh install LAN stays closed
// until the codes are shown (http/peer-server.ts holdFor); a remote introduction opens a direct connection.
// Turning requests off ends every open request. stop() ends the LAN answers for good (shutdown). 21.12.2026 (2.1.87): the
// join codes made here (invites.ts) – an Accept given ahead, for a device with nobody at it (a cloud PC).
// What it needs from the runtime (RemoteDeps): service-deps.ts.
// Owns: wiring of these parts, the state the Devices page shows and `remote.updated`.
// Never: stores a device without a person's Accept (or their join code), or answers probes while not findable.

import type { RemoteIncoming, RemoteOutgoing, RemoteState } from '../../shared/model/remote.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { backOk, type About, type Back } from '../../shared/company/index.ts';
import type { JoinerInfo, Reply } from '../devices/pair-proof.ts';
import { b64url } from '../devices/keys.ts';
import { DevicesRepo } from '../devices/repo.ts';
import { isCeo, mayAccept, mayDecline, mayShow } from '../company/index.ts';
import { acceptDevice, grantFor } from './accept.ts';
import { giveLoad, type AtHome } from './give-load.ts';
import type { Later } from './profile-phone.ts';
import type { PcApproval, PcGrant } from './profile-pc.ts';
import type { Asking, Standing } from './company-offers.ts';
import { forgetWord } from './plan-offers.ts';
import { followGate } from './followed.ts';
import { applyGrant, finishGrant, joinRefusal, type GrantDeps, type LocalFollow } from './grant.ts';
import { companiesOf, findCode, placesNear, refuseHeld, seenSoon, type FindBy, type HeldLook } from './find.ts';
import type { ConnectInput } from './join.ts';
import { JoinLanes } from './join-lanes.ts';
import { ShownRequests, type Decision } from './shown.ts';
import { OwnCodes } from './own-codes.ts';
import { secureHolderText, TargetRequests, type Accepted, type Decided, type Naming, type Timers } from './requests.ts';
import { Invites, type InviteRole, type InviteView } from './invites.ts';
import type { RemoteDeps } from './service-deps.ts';
import { standingOf, type Speaks } from './standing.ts';
import { TypedRequests, type TypedDeps } from './typed-requests.ts';

export type { RemoteDeps } from './service-deps.ts';

const realTimers: Timers = {
  set: (fn, ms) => { const timer = setTimeout(fn, ms); timer.unref?.(); return timer; },
  clear: (handle) => { if (handle) clearTimeout(handle as ReturnType<typeof setTimeout>); },
};

/** Request kinds of POST /peer/pair. */
export const REMOTE_KINDS: ReadonlySet<string> = new Set(['remote1', 'remote2', 'remote3', 'remoteCancel', 'remoteName', 'remoteInvite']);
const errorText = (error: unknown) => String((error as Error)?.message ?? error);

export class RemoteService {
  private readonly deps: RemoteDeps;
  private readonly target: TargetRequests;
  /** Requests that need no server; absent in a test without relays. */
  private readonly typed?: TypedRequests;
  private readonly codes: OwnCodes;
  private readonly joiner: JoinLanes;
  private readonly invitesHere: Invites;
  private readonly shown?: ShownRequests;
  private lastFindable?: boolean; private stopped = false;
  private readonly offCompany: () => void;

  constructor(deps: RemoteDeps) {
    this.deps = deps;
    const timers = deps.timers ?? realTimers;
    const now = () => deps.clock.now(), numbers = () => deps.numbers();
    const listedUser = (pub: string) => { const listed = numbers()?.deviceByKey(pub); return listed?.removedAt === undefined ? listed?.user : undefined; };
    this.codes = new OwnCodes(deps);
    this.invitesHere = new Invites({
      ...(deps.seal ? { seal: deps.seal } : {}), db: deps.db, now, numbers, listedUser,
      companyPub: () => deps.company.keys.pub(),
      companyId: () => deps.company.ids().companyId,
      devicePub: () => deps.mesh.selfInfo().pub,
    });
    const both: Omit<TypedDeps, 'pairing' | 'sign' | 'at' | 'invites'> = {
      now, timers, log: deps.log, self: () => this.self(),
      person: (user) => numbers()?.user(user)?.name ?? '',
      people: () => (numbers()?.users() ?? []).filter((user) => user.kind === 'human' && user.status !== 'removed'),
      listedUser,
      mayDecline: (decider, forUser, own) => { const n = numbers(); return n ? mayDecline(n, decider ?? deps.company.selfKey, forUser, own) : 'This device has no numbers yet.'; },
      mayAccept: (decider, forUser, own, agent) => { const n = numbers(); return agent && deps.trustAi?.() !== true ? secureHolderText(this.self().name || 'This PC') : n ? mayAccept(n, decider ?? deps.company.selfKey, forUser, own) : 'This device has no numbers yet.'; }, // agent: an agent's Accept, only in Trust AI mode (2.1.82)
      link: async (accepted) => {
        const grant = await this.link(accepted);
        if (accepted.info.kind === 'phone') deps.mark?.(accepted.info.pub, accepted.about?.mark);
        else forgetWord(deps.db, accepted.info.pub);
        if (!accepted.accountLink) return grant;
        try {
          return { ...grant, companies: await accepted.accountLink(accepted.info, accepted.wanted, accepted.about) };
        } catch (error) { // the phone is stored here by now: it gets this company
          deps.log.warn('the other companies of the account were not linked', { error: errorText(error) });
          return grant;
        }
      },
      notLinked: (note) => deps.linked?.(note),
      shown: (view) => deps.notify?.(view),
      changed: () => this.changed(),
    };
    this.target = new TargetRequests({
      ...both, signer: deps.identity, invites: this.invitesHere,
      findable: () => this.findable(),
      meaning: (code) => this.codes.meaning(code),
      cert: () => deps.company.cert(),
      company: () => deps.companyName(),
      back: (back, info, mark) => this.back(back, info, mark),
      twin: (request) => this.typed?.twin(request) ?? 'shown',
    });
    const sign = (text: string) => b64url(deps.identity.sign(new TextEncoder().encode(text)));
    if (deps.pairing) this.typed = new TypedRequests({
      ...both, pairing: deps.pairing, invites: this.invitesHere, at: () => (this.findable() ? this.codes.at() : undefined), sign,
    });
    this.joiner = new JoinLanes({
      ...(deps.pairing ? { pairing: deps.pairing } : {}), sign,
      places: (code, by, at) => (deps.lan ? placesNear(() => deps.lan!(at ? [at] : undefined), code, deps.identity.deviceId, by) : Promise.resolve([])),
      now, timers, log: deps.log, signer: deps.identity,
      self: () => this.self(),
      refusal: () => joinRefusal(deps.db, deps.company) ?? deps.byHand?.(),
      alreadyHere: (company) => deps.alreadyHere?.(company),
      holdListener: () => deps.holdListener?.() ?? Promise.resolve(undefined),
      post: deps.post,
      find: (code, by, at) => this.search(code, by, at),
      joined: (grant, holder, name, company) => this.joined(grant, holder, name, company),
      changed: () => this.changed(),
    });
    const { register, call } = deps.mesh;
    if (register && call) {
      this.shown = new ShownRequests({
        mesh: { register: register.bind(deps.mesh), call: call.bind(deps.mesh), list: () => deps.mesh.list() },
        bus: deps.bus, now, timers, log: deps.log,
        own: () => this.incomingHere(),
        mayShow: (deviceId, row) => this.mayShow(deviceId, row),
        decide: async (decision, from) => this.decideFor(decision, new DevicesRepo(deps.db).get(from)?.publicKey ?? ''),
        changed: () => this.emitState(),
      });
    }
    this.offCompany = deps.company.onChange(() => { this.codes.forget(); this.refresh(); this.emitState(); });
  }

  state(): RemoteState {
    const self = this.deps.mesh.selfInfo();
    const outgoing = this.joiner.outgoing();
    const numbers = this.deps.numbers();
    const mine = this.deps.company.self();
    const ceo = mine && numbers ? isCeo(numbers.user(mine.user)) : false;
    const enter = this.deps.handed?.code(), removed = this.deps.removed?.();
    const elsewhere = this.shown?.rows() ?? [];
    return {
      self: {
        deviceId: self.id, name: self.name, fingerprint: this.deps.identity.fingerprint, findable: this.findable(), ...this.deps.company.ids(),
        ...(mine ? { user: mine.user, device: mine.device } : {}), ...(ceo ? { ceo: true as const } : {}),
      },
      incoming: [...this.incomingHere(), ...(this.typed?.waiting(elsewhere) ?? []), ...elsewhere],
      ...(outgoing ? { outgoing } : {}), ...(this.joiner.looking() ? { starting: true as const } : {}), ...(enter ? { enter } : {}), ...(this.deps.adding?.() ? { adding: true as const } : {}), ...(removed ? { removed } : {}),
    };
  }

  /** Answers LAN probes while findable and the listener is open, ends open requests when not findable; call again when settings or the listener change. */
  refresh(): void {
    if (this.stopped) return;
    const findable = this.findable();
    let lan = true;
    try { lan = this.deps.lanOpen?.() ?? true; } catch { lan = false; }
    this.deps.responder?.answer(findable && lan ? () => this.codes.hello(this.findable()) : undefined);
    if (!findable) this.target.closeAll();
    void this.typed?.sync();
    if (this.lastFindable !== undefined && this.lastFindable !== findable) this.changed();
    this.lastFindable = findable;
  }

  stop(): void {
    this.stopped = true;
    this.offCompany();
    this.target.stop();
    this.typed?.stop();
    this.joiner.stop();
    this.shown?.stop();
    this.deps.responder?.answer(undefined);
  }

  /**
   * Settings › Devices shows this device's codes (remote.state): a device on this network may soon ask here, so while
   * findable the linking window opens – the peer listener and the LAN hello for a while (a request through the meeting
   * server needs neither).
   */
  codesShown(): void {
    if (!this.stopped && this.findable()) this.deps.linkingWindow?.();
  }

  /** The Company ID and My ID (devices.list names them; absent until this device holds the company key and its numbers). */
  ids(): { companyId?: string; myId?: string } { return this.deps.company.ids(); }

  /** 5.1.7: a stored company key the keychain was slow to open is loaded again (remote.qr); true once it is here. */
  keyReady(): Promise<boolean> { return this.deps.company.keys.ready(); }

  /**
   * A join code (devices.invite, remote.invite): a device that proves it within 30 minutes joins with no Accept – a
   * person's yes given now. Its text is returned once; this device keeps only a hash, and must accept requests then.
   */
  async invite(input: { name?: string; role?: InviteRole } = {}): Promise<{ code: string; invite: InviteView }> {
    await this.deps.company.keys.ready();
    if (!this.findable()) throw new WorkforceError('unavailable', 'This device does not accept requests to join now (Settings › Devices, or it holds no company key yet): a join code could not be used here.');
    const made = await this.invitesHere.create(input);
    await this.typed?.sync();
    return made;
  }
  /** The join codes made here (open, and used, expired or revoked ones for a day). */
  invites(): InviteView[] { return this.invitesHere.list(); }
  /** Revokes a join code by its id, or 'all' open ones: how many. */
  revokeInvite(id: string): number {
    const revoked = this.invitesHere.revoke(id);
    void this.typed?.sync();
    return revoked;
  }
  /** The text of the company's QR code (typed-doors.ts): for one device, half an hour from now. Undefined while no request is taken here. */
  qrText(): Promise<string | undefined> { return this.typed?.qr() ?? Promise.resolve(undefined); }

  /** "Enter a code": this device asks to join the company the code names. */
  async connect(input: ConnectInput): Promise<RemoteOutgoing> {
    const out = await this.joiner.connect(input);
    this.deps.handed?.drop();
    return out;
  }
  /**
   * Is the company `code` (nine digits; `by`: its key, when known) names not here yet? Nobody found: not_found, or no answer (find.ts seenSoon). Nobody is asked to accept.
   * A company this folder or another one here (`held`) holds already – a stopped copy too – is refused here, before "+" › Connect makes a new folder:
   * one whose key is known at once, so also when none of its devices answers.
   */
  async find(code: string, by: FindBy = {}, held?: HeldLook['by']): Promise<void> {
    const refuse = (companies: readonly string[]) => refuseHeld(companies, (company) => this.deps.alreadyHere?.(company), { by: held, own: this.deps.company.keys.heldPub() });
    if (by.company) refuse([by.company]);
    refuse(companiesOf(await seenSoon(this.search(code, by), this.deps.pairing !== undefined)));
  }
  deviceKey(): string { return this.self().pub; }
  private search(code: string, by: FindBy, at?: string) {
    const lan = this.deps.lan;
    return findCode({ self: this.deps.identity.deviceId, ...(lan ? { lan: () => lan(at ? [at] : undefined) } : {}), meeting: this.deps.meeting }, code, by);
  }
  /** The person's yes to an agent's request. */
  confirm(): Promise<RemoteOutgoing> { return this.joiner.confirm(); }
  /** The 4 digits the other device shows, typed by the person here. */
  check(code: string): RemoteOutgoing { return this.joiner.check(code); }
  cancel(): void { this.joiner.cancel(); }
  joining(): boolean { return this.joiner.joining(); }
  /** Whom this device joins as (a Company ID request): one of the company's people, or a new person's name. */
  joinAs(name: string): Promise<RemoteOutgoing> { return this.joiner.joinAs(name); }

  /** The requests waiting here; a phone's with this company's older rows of the same phone that Accept could end (main 9b75c069). */
  private incomingHere(): RemoteIncoming[] {
    return [...this.target.incoming(), ...(this.typed?.proven() ?? [])].map((row) => {
      if (row.account && row.user?.n !== this.deps.numbers()?.self()?.user) delete row.account;
      const twins = row.deviceKind === 'phone' ? this.deps.twins?.(this.typed?.sentName(row.id) || this.target.sentName(row.id) || row.name) ?? [] : [];
      // a My ID join names its person already: only that person's older rows (the owner's carry no person)
      const ref = row.user ? this.deps.numbers()?.user(row.user.n)?.ref : undefined;
      const replaces = row.user ? twins.filter((twin) => (twin.personId ?? HUMAN_ID) === ref) : twins;
      return replaces.length ? { ...row, replaces } : row;
    });
  }

  /** A ticket redeemed by this company, not a request made by typing a code. */
  handOver(home: AtHome) {
    if (this.stopped) return Promise.resolve({ reason: 'gone' as const }); // nothing is written: the device may ask another one
    return giveLoad(this.deps, home, this.self(), (accepted) => this.link(accepted));
  }

  private link(accepted: Accepted) {
    const deps = this.deps;
    return acceptDevice({
      db: deps.db, log: deps.log, company: deps.company, numbers: () => deps.numbers(),
      addPc: (info, row) => { deps.mesh.add(info, { side: 'inviter', ...row }); },
      ...(deps.addPhone ? { addPhone: deps.addPhone } : {}), ...(deps.endPhones ? { endPhones: deps.endPhones } : {}), ...(deps.createPerson ? { createPerson: deps.createPerson } : {}), ...(deps.joinedWith ? { joinedWith: deps.joinedWith } : {}),
      companyName: () => deps.companyName(), ...(deps.linked ? { linked: deps.linked } : {}), terms: (ref) => deps.terms?.of(ref), timezone: () => deps.timezone?.(),
    }, accepted);
  }

  /**
   * How a device of this company's own person stands with this one (standing.ts): offered nothing, in by their tap, or in after
   * an Accept. By itself this is the strict answer: only a device that went by itself comes in by the tap. Where a linked
   * company of the same person speaks for it, the caller says so (`vouched`); then one its own person took out does too.
   */
  standing(person: string, device: Asking, speaks: Speaks = {}): Standing | undefined {
    return this.findable() ? standingOf(this.deps, person, device, speaks) : undefined;
  }

  /**
   * A phone that deleted its only company asks again (About.back): the user it is in as with no Accept – this device's own
   * person, when the phone's goodbye is signed over to the new key and it stands so (standing) –, else undefined. The entry it
   * names must have gone by that goodbye, or still be live: one its person took out waits for the code, whatever a later entry
   * of the phone says. Nobody but the phone speaks for it here, so this asks for the strict answer: each entry that may be this
   * phone is in or went by itself. A phone whose goodbye never got here goes with it now.
   */
  private async back(back: Back, info: JoinerInfo, mark?: string): Promise<number | undefined> {
    const { company, mergedAway } = this.deps;
    const gone = await backOk(back, info.pub);
    if (!gone) return undefined;
    await company.takeGone([gone]);
    const numbers = this.deps.numbers();
    const row = numbers?.deviceByRef(gone.ref);
    const user = numbers?.self()?.user;
    if (!row || row.key !== gone.key || row.kind !== 'phone' || row.user !== user || mergedAway?.(row.key)) return undefined;
    if (row.removedAt !== undefined && !company.wentItself(row)) return undefined;
    return this.standing(numbers!.user(user)?.name ?? '', { kind: 'phone', name: row.name, key: row.key, mark })?.as === 'tap' ? user : undefined;
  }

  /**
   * A phone of this PC's account that a sibling company vouches for (profile-phone.ts): this company's own admission, for
   * its own person only. `later`: the person tapped it on the linked phone, with no Accept – then it must stand so (standing).
   * `about`: what the phone said about itself – one that holds this company already gets no second row and no grant (undefined).
   * `here`: the phone this company lives on, heard over its app's own pipe (own-company.ts). Whether other devices may ask
   * (devices.findable) does not lock it out: there is no other way in.
   */
  async linkPhone(info: JoinerInfo, later?: Later, about?: About & { here?: boolean }) {
    const { deps } = this;
    const numbers = deps.numbers();
    const user = numbers?.self()?.user;
    const refuse = (): never => { throw new WorkforceError('forbidden', 'This company cannot link the phone.'); };
    if (!numbers || !user || info.kind !== 'phone' || !(about?.here ? this.holdsKey() : this.findable()) || mayAccept(numbers, deps.company.selfKey, user)) return refuse();
    const listed = numbers.deviceByKey(info.pub);
    if (listed && listed.user !== user) return refuse();
    await deps.company.keys.ready();
    const own = deps.company.keys.pub();
    if (own && !listed && about?.have?.includes(own)) return undefined;
    if (later) {
      if (!own || listed?.removedAt !== undefined || (listed && numbers.held?.(listed)) || this.standing(later.person, { kind: 'phone', name: info.name, ...(later.key ? { key: later.key } : {}), ...(about?.mark ? { mark: about.mark } : {}) }, { vouched: true })?.as !== 'tap') return refuse();
      if (listed?.ref) // its last answer got lost: the same place again, no second row and no second notice
        return { ...grantFor({ db: deps.db, company: deps.company, numbers: deps.numbers, companyName: deps.companyName }, info.pub, listed.ref), phone: { deviceId: listed.ref } };
    }
    const grant = await this.link({ kind: 'personal', user, info: listed?.ref ? { ...info, id: listed.ref } : info, byHand: true, ...(about ? { about } : {}) });
    deps.mark?.(info.pub, about?.mark);
    return grant;
  }

  /**
   * A new company folder on the person's other PC, where they tapped this company, and this PC's sibling vouches for it
   * (profile-pc.ts grantForPc): this company's own admission, for its own person's PC only, and only as it stands (standing).
   * Its mark is not kept here, as a phone's is: before its first link this entry could lose against a PC copied from the same disk (twins.ts).
   */
  async linkPc({ pc, person, mark, repeat }: PcApproval): Promise<PcGrant> {
    const { deps } = this;
    const refuse = (): never => { throw new WorkforceError('forbidden', 'This company cannot link the PC.'); };
    await deps.company.keys.ready();
    const numbers = deps.numbers();
    const user = numbers?.self()?.user;
    if (!user || !numbers || pc.kind !== 'pc' || this.standing(person, { kind: 'pc', name: pc.name, key: pc.pub, ...(mark ? { mark } : {}) }, { vouched: true })?.as !== 'tap') return refuse();
    const listed = numbers.deviceByKey(pc.pub);
    if (listed && (listed.user !== user || listed.removedAt !== undefined || listed.kind !== 'pc')) return refuse();
    // A previous version already imported this company's key. Never give it another place.
    if (repeat && (!listed?.ref || listed.ref !== pc.id)) return refuse();
    const grant = listed?.ref // its last answer got lost: the same place again, no second row
      ? grantFor({ db: deps.db, company: deps.company, numbers: deps.numbers, companyName: deps.companyName, terms: (ref) => deps.terms?.of(ref), timezone: () => deps.timezone?.() }, pc.pub, listed.ref)
      : await this.link({ kind: 'personal', user, info: pc, byHand: true });
    return { grant, holder: this.self() };
  }

  /** This new folder's company followed from the person's other PC (profile-pc.ts followHere): its grant, applied as an accepted answer – never over a company this folder holds by then. */
  async followed(take: (self: JoinerInfo) => Promise<PcGrant>, dir?: string): Promise<{ ok: true }> {
    const gate = followGate(this.deps.db, this.deps.company, dir);
    gate.free();
    const { grant, holder } = await take(this.self());
    gate.free(); // the other PC may have taken minutes
    await this.joined(grant, holder, undefined, undefined, gate.follow(grant, holder));
    return { ok: true };
  }

  /**
   * A person's answer here, or an agent's (`naming.byAgent`, devices.decide): a request this device holds is decided at once
   * (throws; 'accept': its digits were right, Accept is still to come); one held elsewhere is decided there – an agent's Accept says so, and that device takes it only in Trust AI mode.
   */
  decide(id: string, accept: boolean, naming: Naming = {}): Decided {
    if (naming.accountLink) {
      const row = this.target.incoming().find((request) => request.id === id);
      if (!row?.account || !row.user || row.user.n !== this.deps.numbers()?.self()?.user) throw new WorkforceError('forbidden', 'Use your own My ID on this PC.');
    }
    if (this.typed?.holds(id)) return this.typed.decide(id, accept, naming);
    if (this.target.holds(id) || !this.shown?.holderOf(id)) return this.target.decide(id, accept, naming);
    return this.shown.decide({ id, accept, ...(naming.name ? { name: naming.name } : {}), ...(accept && naming.code !== undefined ? { code: naming.code } : {}), ...(naming.replace ? { replace: true } : {}), ...(naming.as !== undefined ? { as: naming.as } : {}), ...(accept && naming.byAgent ? { byAgent: true } : {}) });
  }

  /** A new Company ID (a CEO's device; runtime/company): the old key's certificates stop proving anything. */
  newCompanyId(): Promise<string | undefined> { return this.deps.company.newCompanyId(); }

  /** POST /peer/pair with a pairing kind. */
  handle(body: Record<string, unknown>, remote: { address?: string }): Promise<Reply> { return this.target.handle(body, remote); }
  /** What /.well-known/workforce answers and the meeting server's 'wellKnown' op: the public identity, `findable` while requests are accepted. */
  wellKnown(): { app: 'workforce'; protocol: 2; deviceId: string; name: string; fingerprint: string; peerPort?: number; findable?: true } {
    const self = this.deps.mesh.selfInfo();
    const peerPort = this.deps.peerPort?.();
    return { app: 'workforce', protocol: 2, deviceId: self.id, name: self.name, fingerprint: this.deps.identity.fingerprint, ...(peerPort ? { peerPort } : {}), ...(this.findable() ? { findable: true as const } : {}) };
  }

  /** Accepting requests: settings, the listener and the company – and this device holds the company key and its certificate. */
  private findable(): boolean {
    try { return this.deps.findable() && this.holdsKey(); } catch { return false; }
  }

  private holdsKey(): boolean {
    // 5.1.7: a stored key the keychain has not opened yet counts – a request loads it again (meaning, acceptDevice)
    try { return Boolean(this.deps.company.cert()) || this.deps.company.keys.stored(); } catch { return false; }
  }

  private self(): JoinerInfo {
    const info = this.deps.mesh.selfInfo();
    return { id: info.id, name: info.name, kind: 'pc', pub: info.pub, addresses: info.addresses };
  }

  private mayShow(deviceId: string, row: RemoteIncoming): boolean {
    const numbers = this.deps.numbers();
    const key = new DevicesRepo(this.deps.db).get(deviceId)?.publicKey;
    if (!numbers || !key) return false;
    return mayShow(numbers, key, row.kind === 'company' || !row.user ? { kind: 'company' } : { kind: 'personal', user: row.user.n });
  }

  private decideFor(decision: Decision, key: string): unknown {
    const { id, accept, ...naming } = decision;
    return this.typed?.holds(id) ? this.typed.decide(id, accept, naming, key) : this.target.decide(id, accept, naming, key);
  }

  /** Before the first link, if the last start ended between the join and the end of the first run. */
  finishJoin(): Promise<void> { return finishGrant(this.grantDeps()); }

  private grantDeps(): GrantDeps {
    const { deps } = this;
    return {
      db: deps.db, clock: deps.clock, log: deps.log, company: deps.company, numbers: () => deps.numbers(), selfId: deps.identity.deviceId,
      named: (company, person, zone) => deps.joinedCompany?.(company, person, zone),
      rejoined: (key) => deps.rejoined?.(key),
      dial: (deviceId) => deps.mesh.linked(deviceId, 'joiner'),
      alreadyHere: (company) => deps.alreadyHere?.(company), terms: (ref, record) => deps.terms?.take(ref, record),
    };
  }

  /** My request was accepted, or I added the company from my other PC: the grant is applied here and the company's devices are dialed. `name`: my person's own, proposed; `asked`: the company my request went to. */
  private async joined(grant: unknown, holder: JoinerInfo, name?: string, asked?: string, follow?: LocalFollow): Promise<void> {
    await applyGrant(this.grantDeps(), grant, holder, name, asked, follow);
    const company = this.deps.companyName() || 'the company'; // 03.12.2026: a company without a name of its own
    this.deps.linked?.({ title: `This device is now in ${company}`, body: `It joined through ${holder.name}. Its devices are in Settings › Devices.` });
    this.refresh();
  }

  /** This device's own requests changed: the state goes to the window and phones, the list to the devices that may show it. */
  private changed(): void {
    this.target.twins();
    this.emitState();
    this.shown?.send();
  }

  private emitState(): void {
    try { this.deps.bus.emit('remote.updated', this.state()); } catch (error) { this.deps.log.warn('remote state not sent', { error: errorText(error) }); }
  }
}
