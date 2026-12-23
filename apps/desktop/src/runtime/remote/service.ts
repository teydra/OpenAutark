// Pairing devices to a company – one flow, two codes (identity-sync §3.4, P5 30.11.2026), the wiring: this device as the
// Devices page shows it (its Company ID and My ID from runtime/company, its numbers, whether it accepts requests –
// settings.devices.findable and the company key here), the requests other devices make here (requests.ts, decided by a
// person here or on another device that may accept – shown.ts), this device's own request (join.ts, find.ts) and what
// Accept and an accepted answer do (accept.ts, grant.ts). While findable and the peer listener is open, LAN hello probes are
// answered with this device's key, certificate and the users it answers for (devices/discovery.ts). 11.12.2026: a device
// with nothing linked keeps both closed (no Windows Firewall question on a fresh install) – requests reach it through the
// meeting server – until the person looks at its codes (codesShown: a short linking window, http/peer-server.ts holdFor).
// Turning requests off ends every open request. stop() ends the LAN answers for good (shutdown). 21.12.2026 (2.1.87): the
// join codes made here (invites.ts) – an Accept given ahead, for a device with nobody at it (a cloud PC).
// What it needs from the runtime (RemoteDeps): service-deps.ts.
// Owns: wiring of these parts, the state the Devices page shows and `remote.updated`.
// Never: stores a device without a person's Accept (or their join code), or answers probes while not findable.

import type { RemoteIncoming, RemoteOutgoing, RemoteState } from '../../shared/model/remote.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { personalIdOf, type About } from '../../shared/company/index.ts';
import type { Candidate } from '../devices/discovery.ts';
import type { JoinerInfo, Reply } from '../devices/pair-proof.ts';
import { DevicesRepo } from '../devices/repo.ts';
import type { DeviceEntry } from '../numbers/types.ts';
import { isCeo, mayAccept, mayShow } from '../company/index.ts';
import { acceptDevice, grantFor } from './accept.ts';
import { keepScope, type Later } from './profile-phone.ts';
import { forgetWord } from './plan-offers.ts';
import { keepPcScope, type PcApproval, type PcGrant } from './profile-pc.ts';
import { applyGrant, joinRefusal } from './grant.ts';
import { findCode, refuseHeld } from './find.ts';
import { RemoteJoiner, type ConnectInput } from './join.ts';
import { ShownRequests, type Decision } from './shown.ts';
import { TargetRequests, type Accepted, type Meaning, type Naming, type Timers } from './requests.ts';
import { secureHolderText } from './request-limits.ts';
import { Invites, type InviteRole, type InviteView } from './invites.ts';
import type { RemoteDeps } from './service-deps.ts';

export type { RemoteDeps } from './service-deps.ts';

const realTimers: Timers = {
  set: (fn, ms) => { const timer = setTimeout(fn, ms); timer.unref?.(); return timer; },
  clear: (handle) => { if (handle) clearTimeout(handle as ReturnType<typeof setTimeout>); },
};

/** Request kinds of POST /peer/pair. */
export const REMOTE_KINDS: ReadonlySet<string> = new Set(['remote1', 'remote2', 'remote3', 'remoteCancel', 'remoteName', 'remoteInvite']);
const errorText = (error: unknown) => String((error as Error)?.message ?? error);
const sameName = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');

export class RemoteService {
  private readonly deps: RemoteDeps;
  private readonly target: TargetRequests;
  private readonly joiner: RemoteJoiner;
  private readonly invitesHere: Invites;
  private readonly shown?: ShownRequests;
  private answers?: { of: string; map: Map<string, number> };
  private lastFindable?: boolean;
  private stopped = false;
  private readonly offCompany: () => void;

  constructor(deps: RemoteDeps) {
    this.deps = deps;
    const timers = deps.timers ?? realTimers;
    const now = () => deps.clock.now();
    const numbers = () => deps.numbers();
    const listedUser = (pub: string) => { const listed = numbers()?.deviceByKey(pub); return listed?.removedAt === undefined ? listed?.user : undefined; };
    this.invitesHere = new Invites({
      db: deps.db, now, numbers, listedUser,
      companyPub: () => deps.company.keys.pub(),
      companyId: () => deps.company.ids().companyId,
      devicePub: () => deps.mesh.selfInfo().pub,
    });
    this.target = new TargetRequests({
      now, timers, log: deps.log, signer: deps.identity,
      findable: () => this.findable(),
      self: () => this.self(),
      meaning: (code) => this.meaning(code),
      cert: () => deps.company.cert(),
      company: () => deps.companyName(),
      person: (user) => numbers()?.user(user)?.name ?? '',
      people: () => (numbers()?.users() ?? []).filter((user) => user.kind === 'human' && user.status !== 'removed'),
      listedUser,
      invites: this.invitesHere,
      mayAccept: (decider, forUser, own, agent) => { const n = numbers(); return agent && deps.trustAi?.() !== true ? secureHolderText(this.self().name || 'This PC') : n ? mayAccept(n, decider ?? deps.company.selfKey, forUser, own) : 'This device has no numbers yet.'; }, // agent: an agent's Accept, only in Trust AI mode (2.1.82)
      link: async (accepted) => {
        const grant = await this.link(accepted);
        if (accepted.info.kind === 'phone') { keepScope(deps.db, accepted.info.pub, accepted.except, now()); deps.mark?.(accepted.info.pub, accepted.about?.mark); }
        else { // a PC of this company's own person: the account's companies follow it, and it keeps that too (profile-pc.ts)
          const account = accepted.except && !accepted.alone && accepted.user !== undefined && accepted.user === numbers()?.self()?.user;
          keepPcScope(deps.db, accepted.info.pub, account ? accepted.except : undefined, now());
          forgetWord(deps.db, accepted.info.pub);
          if (account) return { ...grant, account: true };
        }
        if (!accepted.accountLink) return accepted.alone ? { ...grant, alone: true } : grant;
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
    });
    this.joiner = new RemoteJoiner({
      now, timers, log: deps.log, signer: deps.identity,
      self: () => this.self(),
      refusal: () => joinRefusal(deps.db, deps.company),
      alreadyHere: (company) => deps.alreadyHere?.(company),
      holdListener: () => deps.holdListener?.() ?? Promise.resolve(undefined),
      post: deps.post,
      find: (code, at) => this.search(code, at),
      joined: (grant, holder, name, kind) => this.joined(grant, holder, { ...(name ? { name } : {}), mine: kind === 'personal', typed: true }),
      changed: () => this.changed(),
    });
    const { register, call } = deps.mesh;
    if (register && call) {
      this.shown = new ShownRequests({
        mesh: { register: register.bind(deps.mesh), call: call.bind(deps.mesh), list: () => deps.mesh.list() },
        bus: deps.bus, now, timers, log: deps.log,
        own: () => this.incomingHere(),
        mayShow: (deviceId, row) => this.mayShow(deviceId, row),
        decide: (decision, from) => this.decideFor(decision, new DevicesRepo(deps.db).get(from)?.publicKey ?? ''),
        changed: () => this.emitState(),
      });
    }
    this.offCompany = deps.company.onChange(() => { this.answers = undefined; this.refresh(); this.emitState(); });
  }

  state(): RemoteState {
    const self = this.deps.mesh.selfInfo();
    const outgoing = this.joiner.outgoing();
    const numbers = this.deps.numbers();
    const mine = this.deps.company.self();
    const ceo = mine && numbers ? isCeo(numbers.user(mine.user)) : false;
    const enter = this.deps.handed?.code();
    return {
      self: {
        deviceId: self.id, name: self.name, fingerprint: this.deps.identity.fingerprint, findable: this.findable(), ...this.deps.company.ids(),
        ...(mine ? { user: mine.user, device: mine.device } : {}), ...(ceo ? { ceo: true as const } : {}),
      },
      incoming: [...this.incomingHere(), ...(this.shown?.rows() ?? [])],
      ...(outgoing ? { outgoing } : {}), ...(enter ? { enter } : {}),
    };
  }

  /** Answers LAN probes while findable and the listener is open, ends open requests when not findable; call again when settings or the listener change. */
  refresh(): void {
    if (this.stopped) return;
    const findable = this.findable();
    let lan = true;
    try { lan = this.deps.lanOpen?.() ?? true; } catch { lan = false; }
    this.deps.responder?.answer(findable && lan ? () => this.hello() : undefined);
    if (!findable) this.target.closeAll();
    if (this.lastFindable !== undefined && this.lastFindable !== findable) this.changed();
    this.lastFindable = findable;
  }

  stop(): void {
    this.stopped = true;
    this.offCompany();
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
    return this.invitesHere.create(input);
  }
  /** The join codes made here (open, and used, expired or revoked ones for a day). */
  invites(): InviteView[] { return this.invitesHere.list(); }
  /** Revokes a join code by its id, or 'all' open ones: how many. */
  revokeInvite(id: string): number { return this.invitesHere.revoke(id); }

  /** "Enter a code": this device asks to join the company the code names. */
  async connect(input: ConnectInput): Promise<RemoteOutgoing> {
    const out = await this.joiner.connect(input);
    this.deps.handed?.drop();
    return out;
  }
  /**
   * Is a device of the company `code` (nine digits) names reachable? None: not_found. Nobody is asked to accept. A company
   * another folder here holds already – a stopped copy too – is refused here, before "+" › Connect makes a new folder for it.
   */
  async find(code: string): Promise<void> { refuseHeld(await this.search(code), (company) => this.deps.alreadyHere?.(company)); }
  private search(code: string, at?: string) {
    const lan = this.deps.lan;
    return findCode({ self: this.deps.identity.deviceId, ...(lan ? { lan: () => lan(at ? [at] : undefined) } : {}), meeting: this.deps.meeting }, code);
  }
  /** The person's yes to an agent's request. */
  confirm(): Promise<RemoteOutgoing> { return this.joiner.confirm(); }
  cancel(): void { this.joiner.cancel(); }

  /** Whom this device joins as (a Company ID request): one of the company's people, or a new person's name. */
  joinAs(name: string): Promise<RemoteOutgoing> { return this.joiner.joinAs(name); }

  /** The requests waiting here; a phone's with this company's older rows of the same phone that Accept could end (main 9b75c069). */
  private incomingHere(): RemoteIncoming[] {
    return this.target.incoming().map((row) => {
      if (row.account && row.user?.n !== this.deps.numbers()?.self()?.user) delete row.account;
      const twins = row.deviceKind === 'phone' ? this.deps.twins?.(row.name) ?? [] : [];
      // a My ID join names its person already: only that person's older rows (the owner's carry no person)
      const ref = row.user ? this.deps.numbers()?.user(row.user.n)?.ref : undefined;
      const replaces = row.user ? twins.filter((twin) => (twin.personId ?? HUMAN_ID) === ref) : twins;
      return replaces.length ? { ...row, replaces } : row;
    });
  }

  private link(accepted: Accepted) {
    const deps = this.deps;
    return acceptDevice({
      db: deps.db, log: deps.log, company: deps.company, numbers: () => deps.numbers(),
      addPc: (info, row) => { deps.mesh.add(info, { side: 'inviter', ...row }); },
      ...(deps.addPhone ? { addPhone: deps.addPhone } : {}), ...(deps.endPhones ? { endPhones: deps.endPhones } : {}), ...(deps.createPerson ? { createPerson: deps.createPerson } : {}), ...(deps.joinedPc ? { joinedPc: deps.joinedPc } : {}),
      companyName: () => deps.companyName(), ...(deps.linked ? { linked: deps.linked } : {}), terms: (ref) => deps.terms?.of(ref), timezone: () => deps.timezone?.(),
    }, accepted);
  }

  /**
   * A phone of this PC's account that a sibling company vouches for (profile-phone.ts): this company's own admission, for
   * its own person only. `later`: the phone asked itself, with no fresh Accept – then the two companies' person must
   * also carry one name (a shared profile binding alone mixed up two people once), and a phone removed here stays out.
   * `about`: what the phone said at its pairing – one that holds this company already gets no second row and no grant (undefined).
   * `here`: the phone this company lives on, heard over its app's own pipe (own-company.ts). Whether other devices may ask
   * (devices.findable) does not lock it out: there is no other way in.
   */
  async linkPhone(info: JoinerInfo, later?: Later, except?: string[], about?: About & { here?: boolean }) {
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
      const name = sameName(numbers.user(user)?.name ?? '');
      if (!own || later.have.includes(own) || !name || name !== sameName(later.person)) return refuse();
      const gone = (device: DeviceEntry) => device.removedAt !== undefined && device.user === user && device.kind === 'phone' && sameName(device.name) === sameName(info.name) && !deps.mergedAway?.(device.key);
      if (listed?.removedAt !== undefined || numbers.devices({ withRemoved: true }).some(gone)) return refuse(); // a key that went gets no grant, also where another entry took its place
      if (listed?.ref) { // its last answer got lost: the same place again, no second row and no second notice
        keepScope(deps.db, info.pub, except, deps.clock.now());
        return { ...grantFor({ db: deps.db, company: deps.company, numbers: deps.numbers, companyName: deps.companyName }, info.pub, listed.ref), phone: { deviceId: listed.ref } };
      }
    }
    const grant = await this.link({ kind: 'personal', user, info: listed?.ref ? { ...info, id: listed.ref } : info, ...(about ? { about } : {}) });
    keepScope(deps.db, info.pub, except, deps.clock.now());
    deps.mark?.(info.pub, about?.mark);
    return grant;
  }

  /**
   * A new company folder on the person's other PC, for a company of the account there that this PC's sibling vouches
   * for (profile-pc.ts grantForPc): this company's own admission, for its own person only, whose name the other side carries
   * too – never a device of someone else's or one removed here.
   */
  async linkPc({ pc, person, except }: PcApproval): Promise<PcGrant> {
    const { deps } = this;
    const refuse = (): never => { throw new WorkforceError('forbidden', 'This company cannot link the PC.'); };
    const user = this.mayLinkPc(person);
    const numbers = deps.numbers();
    if (!user || !numbers || pc.kind !== 'pc') return refuse();
    const listed = numbers.deviceByKey(pc.pub);
    if (listed && (listed.user !== user || listed.removedAt !== undefined || listed.kind !== 'pc')) return refuse();
    await deps.company.keys.ready();
    const grant = listed?.ref // its last answer got lost: the same place again, no second row
      ? grantFor({ db: deps.db, company: deps.company, numbers: deps.numbers, companyName: deps.companyName, terms: (ref) => deps.terms?.of(ref), timezone: () => deps.timezone?.() }, pc.pub, listed.ref)
      : await this.link({ kind: 'personal', user, info: pc });
    keepPcScope(deps.db, pc.pub, except, deps.clock.now());
    return { grant: { ...grant, account: true }, holder: this.self() };
  }

  /**
   * Would this company admit a new PC folder of `person` now (linkPc's own rules but the PC's key, which a folder not
   * made yet has none of)? Asked before its key is offered to the other PC (profile-pc.ts offered), so a refusal never
   * leaves an empty company there. The user number, else undefined.
   */
  mayLinkPc(person: string): number | undefined {
    const numbers = this.deps.numbers();
    const user = numbers?.self()?.user;
    if (!numbers || !user || !this.findable() || mayAccept(numbers, this.deps.company.selfKey, user)) return undefined;
    const name = sameName(numbers.user(user)?.name ?? '');
    return name && name === sameName(person) ? user : undefined;
  }

  /** This company's key (its public part), once this device holds it. */
  companyKey(): string | undefined { return this.deps.company.keys.pub(); }

  /** This new folder's company followed from the person's other PC (profile-pc.ts followHere): its grant, applied as an accepted answer. */
  async followed(take: (self: JoinerInfo) => Promise<PcGrant>): Promise<{ ok: true }> {
    const refusal = joinRefusal(this.deps.db, this.deps.company);
    if (refusal) throw new WorkforceError('conflict', refusal);
    const { grant, holder } = await take(this.self());
    await this.joined(grant, holder, { mine: true });
    return { ok: true };
  }

  /**
   * A person's answer here, or an agent's (`naming.byAgent`, devices.decide): a request this device holds is decided at once
   * (throws); one held elsewhere is decided there – an agent's Accept says so, and that device takes it only in Trust AI mode.
   */
  decide(id: string, accept: boolean, naming: Naming = {}): void | Promise<void> {
    if (naming.accountLink) {
      const row = this.target.incoming().find((request) => request.id === id);
      if (!row?.account || !row.user || row.user.n !== this.deps.numbers()?.self()?.user) throw new WorkforceError('forbidden', 'Use your own My ID on this PC.');
    }
    if (!this.target.holds(id) && this.shown?.holderOf(id)) return this.shown.decide({ id, accept, ...(naming.replace ? { replace: true } : {}), ...(naming.as !== undefined ? { as: naming.as } : {}), ...(accept && naming.byAgent ? { byAgent: true } : {}) });
    this.target.decide(id, accept, naming);
  }

  /** A new Company ID (a CEO's device; runtime/company): the old key's certificates stop proving anything. */
  newCompanyId(): Promise<string> { return this.deps.company.newCompanyId(); }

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

  /** What `code` means here: this company's ID, or the Personal ID of a user this device answers for. */
  private async meaning(code: string): Promise<Meaning | undefined> {
    if (!this.deps.company.keys.has()) await this.deps.company.keys.ready(); // 5.1.7: the stored key, loaded again
    if (code === this.deps.company.ids().companyId) return { kind: 'company' };
    const pub = this.deps.company.keys.pub();
    const users = this.deps.company.relay().users;
    if (!pub) return undefined;
    const of = `${pub}|${users.join(',')}`;
    if (this.answers?.of !== of) {
      const map = new Map<string, number>();
      for (const n of users) map.set(await personalIdOf(pub, n), n);
      this.answers = { of, map };
    }
    const user = this.answers.map.get(code);
    return user !== undefined ? { kind: 'personal', user } : undefined;
  }

  private mayShow(deviceId: string, row: RemoteIncoming): boolean {
    const numbers = this.deps.numbers();
    const key = new DevicesRepo(this.deps.db).get(deviceId)?.publicKey;
    if (!numbers || !key) return false;
    return mayShow(numbers, key, row.kind === 'company' || !row.user ? { kind: 'company' } : { kind: 'personal', user: row.user.n });
  }

  private decideFor(decision: Decision, key: string): void {
    const { id, accept, ...naming } = decision;
    this.target.decide(id, accept, naming, key);
  }

  /**
   * My request was accepted: the grant is applied here and the company's devices are dialed. `mine`: I joined by my own
   * My ID, or followed from my other PC; `typed`: by a code the person entered here.
   */
  private async joined(grant: unknown, holder: JoinerInfo, how: { name?: string; mine?: boolean; typed?: boolean } = {}): Promise<void> {
    // a PC accepted for the account (profile-pc.ts) is covered here too – only once the grant checked out (applyGrant dials
    // last, after every check) and only for my own My ID: the grant's `account` alone never covers a PC
    let covered = !(how.mine && (grant as { account?: unknown } | null)?.account === true);
    const cover = () => { if (!covered) keepPcScope(this.deps.db, holder.pub, [], this.deps.clock.now()); covered = true; };
    await applyGrant({
      db: this.deps.db, log: this.deps.log, company: this.deps.company, numbers: () => this.deps.numbers(), selfId: this.deps.identity.deviceId,
      named: (company, person, zone) => { try { this.deps.joinedCompany?.(company, person, zone); } catch (error) { this.deps.log.warn('first run not finished', { error: errorText(error) }); } },
      dial: (deviceId) => { cover(); this.deps.mesh.linked(deviceId, 'joiner'); }, // before the dial, so the accepting PC's first ask finds it
      alreadyHere: (company) => this.deps.alreadyHere?.(company), terms: (ref, record) => this.deps.terms?.take(ref, record),
    }, grant, holder, how.name);
    cover();
    const key = how.typed ? this.deps.company.keys.pub() : undefined;
    if (key) { try { this.deps.rejoined?.(key); } catch (error) { this.deps.log.warn('a removed company stays kept out', { error: errorText(error) }); } }
    const company = this.deps.companyName() || 'the company'; // 03.12.2026: a company without a name of its own
    this.deps.linked?.({ title: `This device is now in ${company}`, body: `It joined through ${holder.name}. Its devices are in Settings › Devices.` });
    this.refresh();
  }

  /** A LAN hello probe gets this device's public identity, certificate, the users it answers for and its company's name. */
  private hello(): Candidate | undefined {
    const cert = this.deps.company.cert();
    if (!cert && this.findable()) void this.deps.company.keys.ready(); // 5.1.7: a probe loads the stored key again; the next one finds it
    if (!this.findable() || !cert) return undefined;
    const self = this.deps.mesh.selfInfo();
    let company = '';
    try { company = this.deps.companyName().trim().slice(0, 80); } catch { /* the answer goes without it */ }
    return { deviceId: self.id, name: self.name, fingerprint: this.deps.identity.fingerprint, pub: self.pub, addresses: self.addresses, cert, users: this.deps.company.relay().users, ...(company ? { company } : {}) };
  }

  /** This device's own requests changed: the state goes to the window and phones, the list to the devices that may show it. */
  private changed(): void {
    this.emitState();
    this.shown?.send();
  }

  private emitState(): void {
    try { this.deps.bus.emit('remote.updated', this.state()); } catch (error) { this.deps.log.warn('remote state not sent', { error: errorText(error) }); }
  }
}
