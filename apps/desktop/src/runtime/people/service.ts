// PeopleService (F-52): the people of the organisation next to its agents. The owner of this PC is
// the first person ('human', the admin; their name is the profile name); everyone else is created
// by the owner (Team › People) and joins with a device through the one pairing flow (runtime/remote: a code, accepted
// on a device, which hands the phone a person-scoped device token – people/tokens.ts): ClientScope kind 'person', never the
// owner's scope. Revoking cuts every token at once (the RPC server drops live connections on
// `person.upserted`), ends their chats and returns their open work (people/offboard.ts); every
// change of access is audited (people_audit). A person may manage agents and people, and an agent
// or a person may manage a person (managerId: one org chart).
// F13: Accept of a device in Settings › Devices may make the person (remote.decide newPerson → save) when that device
// links; a device of theirs that is accepted, PC or phone, marks its person joined (joinedWith, from remote/accept.ts); the
// first one also wakes the personal manager to welcome them (org/member-welcome.ts).
// F14: a person who never joined is removed for good (remove: offboarded like a revocation, then `forget` – row, audit
// lines, tokens – and person.removed, which my other PCs apply the same way, devices/sync/tables.ts); 2.1.83: one who
// joined, once their access ended, too.
// F13: `role` 'ceo' – a CEO beside the owner: every space, chats and tasks for agents always (CEO_SCOPES), at the top of
// the org unless a manager is named, and their devices' scope carries the role (authenticate).
// Owns: people rows, revocation and removal, authentication of person tokens, audit, events.
// Never: grants owner rights, treats a person's or agent's message as the owner's consent, or keeps
// plain tokens.

import type { ClientScope } from '../../shared/api/protocol.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID, newId } from '../../shared/ids.ts';
import type { Avatar } from '../../shared/model/org.ts';
import type { Message } from '../../shared/model/chat.ts';
import { CEO_SCOPES, hasJoined, isPersonId, NEW_PERSON_SCOPES, OWNER_ALIAS, type Person, type PersonAudit, type PersonRole, type PersonScopes } from '../../shared/model/people.ts';
import type { Bus } from '../bus.ts';
import type { Clock, Logger, RuntimeServices, SettingsService } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { defaultAvatar } from '../org/avatar.ts';
import { holdsDevice } from '../company/rules.ts';
import { canWelcome, welcomeMember } from '../org/member-welcome.ts';
import { keepRights, memberRights } from '../devices/sync/kinds/assigned.ts';
import { cleanAvatar, cleanName, cleanText } from '../org/validate.ts';
import { companyPeople } from './company-people.ts';
import { checkPersonManager } from './manager.ts';
import { offboard } from './offboard.ts';
import { PeopleRepo, activePerson, cleanScopes } from './repo.ts';
import { PersonTokens } from './tokens.ts';
import { settleAllQuotes } from '../chat/kept-quotes.ts';
import { giveUser } from '../numbers/index.ts';
import { OWNER_REF, userByNumber } from '../numbers/store.ts';

export interface PeopleDeps {
  db: Db;
  clock: Clock;
  bus: Bus;
  log: Logger;
  settings: SettingsService;
  /** The runtime's services (chats, tasks, org; the owner's decision to-dos), handed over lazily. */
  services(): Pick<RuntimeServices, 'db' | 'chats' | 'tasks' | 'org'> & Partial<Pick<RuntimeServices, 'notifications' | 'numbers'>> | undefined;
}

export interface SaveInput { id?: string; name?: string; title?: string; avatar?: Avatar; managerId?: string | null; scopes?: PersonScopes; role?: PersonRole }

export class PeopleService {
  readonly repo: PeopleRepo;
  readonly tokens: PersonTokens;
  private readonly deps: PeopleDeps;

  constructor(deps: PeopleDeps) {
    this.deps = deps;
    this.repo = new PeopleRepo(deps.db);
    this.tokens = new PersonTokens(deps.db, deps.clock);
  }

  /** The owner's row exists (title 'CEO' at first); called once at start. */
  ensureOwner(): Person {
    const found = this.repo.get(HUMAN_ID);
    if (found) return this.withName(found);
    const now = this.deps.clock.now();
    const owner: Person = {
      id: HUMAN_ID, name: '', title: 'CEO', avatar: { kind: 'initials', value: '' }, status: 'active', owner: true,
      scopes: { spaces: 'all', startChats: true, assignAgents: true }, createdAt: now, updatedAt: now, joinedAt: now,
    };
    this.repo.save(owner);
    giveUser(this.deps.db, HUMAN_ID, 'human', now); // the CEO is user 1 of a company made here (runtime/numbers)
    return this.withName(owner);
  }

  // ------------------------------------------------------------------ reads

  /** Everyone, the owner first, with devices (the owner's view). */
  list(): Person[] {
    if (!this.repo.get(HUMAN_ID)) this.ensureOwner();
    const own = this.repo.list().map((person) => this.full(person));
    const known = new Set(own.map((person) => person.id));
    return [...own, ...this.colleagues().filter((person) => !known.has(person.id))]; // an employee's PC: the company's people too
  }

  /** On a linked PC the company's people (company-people.ts); elsewhere none. */
  private colleagues(): Person[] {
    try { return companyPeople(this.deps.db); } catch { return []; }
  }

  get(id: string): Person | undefined {
    const person = this.repo.get(id);
    return person ? this.full(person) : undefined;
  }

  /** `get`, and on a linked PC also the company's people, who have no row here (read only). */
  known(id: string): Person | undefined {
    return this.get(id) ?? this.colleagues().find((person) => person.id === id);
  }

  /** A linked PC hears of a change to a colleague by the users list alone: the open app is told about that person. */
  userListed(n: number): void {
    const ref = userByNumber(this.deps.db, n)?.ref;
    const id = ref === OWNER_REF ? OWNER_ALIAS : ref;
    const person = id && !this.repo.get(id) ? this.colleagues().find((one) => one.id === id) : undefined;
    if (person) this.deps.bus.emit('person.upserted', person);
  }

  require(id: string): Person {
    return this.get(id) ?? (() => { throw new WorkforceError('not_found', 'Person not found.', { details: { personId: id } }); })();
  }

  /** A person's display name (the owner: the profile name, else "CEO"); undefined for unknown ids. */
  nameOf(id: string): string | undefined {
    if (id === HUMAN_ID) return this.ownerName();
    if (!isPersonId(id) && id !== OWNER_ALIAS) return undefined;
    return this.repo.get(id)?.name ?? this.colleagues().find((person) => person.id === id)?.name;
  }

  audit(id: string, limit?: number): PersonAudit[] { this.require(id); return this.repo.auditOf(id, limit); }

  // ------------------------------------------------------------------ owner changes

  /** A new person (status invited) or an edit; `by` – who changes people: the owner, or (F13) a CEO person. `audit: false`:
   *  an edit that is a part of a larger step, whose one line the caller writes (company/give.ts). */
  save(input: SaveInput, by: string = HUMAN_ID, options: { audit?: false } = {}): Person {
    const now = this.deps.clock.now();
    const current = input.id ? this.repo.get(input.id) : undefined;
    if (input.id && !current) throw new WorkforceError('not_found', 'Person not found.', { details: { personId: input.id } });
    if (current?.status === 'revoked' && input.scopes) throw new WorkforceError('conflict', 'Invite this person again first.');
    const id = current?.id ?? newId('per', now);
    const name = input.name !== undefined ? cleanName(input.name) : current?.name;
    if (!name && id !== HUMAN_ID) throw new WorkforceError('bad_request', 'Enter a name.', { details: { field: 'name' } });
    const next: Person = current ? { ...current } : {
      id, name: name ?? '', title: '', avatar: defaultAvatar(id, name ?? ''), status: 'invited', owner: false, role: 'member',
      scopes: { ...NEW_PERSON_SCOPES }, createdAt: now, updatedAt: now,
    };
    if (id !== HUMAN_ID && name) {
      if (current?.avatar.kind === 'initials' && input.avatar === undefined && name !== current.name) next.avatar = defaultAvatar(id, name);
      next.name = name;
    }
    if (input.title !== undefined) next.title = cleanText(input.title, 'title', 80).trim();
    if (input.avatar !== undefined) next.avatar = cleanAvatar(input.avatar);
    if (input.scopes !== undefined && id !== HUMAN_ID) next.scopes = this.checkScopes(input.scopes);
    if (input.role !== undefined && id !== HUMAN_ID) {
      const role: PersonRole = input.role === 'ceo' ? 'ceo' : 'member';
      if (role === 'ceo' && current?.role !== 'ceo' && input.managerId === undefined) next.managerId = undefined; // a new CEO sits at the top
      next.role = role;
    }
    if (next.role === 'ceo' && id !== HUMAN_ID) next.scopes = { ...CEO_SCOPES };
    else if (current?.role === 'ceo' && id !== HUMAN_ID) this.memberAgain(next, input);
    if (input.managerId !== undefined) next.managerId = checkPersonManager(this.repo, this.deps.services()?.org, id, input.managerId ?? undefined);
    next.updatedAt = now;
    this.deps.db.tx(() => {
      if (next.role === 'ceo' && id !== HUMAN_ID) keepRights(this.deps.db, id, now);
      this.repo.save(next);
      if (next.role === 'ceo' && current?.role !== 'ceo' && id !== HUMAN_ID) settleAllQuotes(this.deps);
      if (!current) giveUser(this.deps.db, id, 'human', now); // identity-sync P4: a person added is a user with the next free number
      const changed = Object.keys(input).filter((key) => key !== 'id');
      if (!current || options.audit !== false) this.repo.audit(id, now, by, current ? 'updated' : 'created', { fields: changed });
    });
    const saved = this.emit(id);
    if (id !== HUMAN_ID && (next.role === 'ceo') !== (current?.role === 'ceo')) this.deps.bus.emit('person.role', { id, role: next.role ?? 'member' });
    return saved;
  }

  /**
   * One company (02.12.2026): a member's device that accepts a new member makes the person there (remote/accept.ts
   * createPerson, people.save) – but a people row never travels from a member's device (devices/sync/access.ts mayHave:
   * people are the CEO's). The users list does (§3.2 Authority: a new user only as a member). So a CEO user's device takes
   * each listed human member it has no row of as a person here, named as the list says, joined by that Accept; from here
   * the row reaches every device like any person's. Returns whether it made one.
   */
  adopt(user: { ref: string; name: string; title?: string; addedAt?: number }): boolean {
    if (!isPersonId(user.ref) || this.repo.get(user.ref) || !user.name.trim()) return false;
    const now = this.deps.clock.now();
    const name = cleanName(user.name);
    const person: Person = {
      id: user.ref, name, title: (user.title ?? '').slice(0, 80), avatar: defaultAvatar(user.ref, name), status: 'active', owner: false, role: 'member',
      scopes: { ...NEW_PERSON_SCOPES }, createdAt: user.addedAt || now, updatedAt: now, joinedAt: user.addedAt || now,
    };
    this.deps.db.tx(() => {
      this.repo.save(person);
      this.repo.audit(person.id, now, 'system', 'joined', { from: 'the users list – accepted on a member\'s device' });
    });
    this.emit(person.id);
    return true;
  }
  /** Ends a person's access at once: tokens, chats, open work. */
  revoke(id: string, by: string = HUMAN_ID): Person {
    const person = this.require(id);
    if (person.owner) throw new WorkforceError('bad_request', 'The owner cannot be removed.');
    const now = this.deps.clock.now();
    const reports = this.repo.reports(id).map((entry) => entry.id);
    this.tokens.revokeAll(id);
    this.repo.save({ ...this.repo.get(id)!, status: 'revoked', revokedAt: now, updatedAt: now });
    this.emit(id); // the RPC server closes the person's live connections now
    const s = this.deps.services();
    const result = s ? offboard(s, this.repo, this.deps.log, id, now) : { chats: 0, tasks: 0, reports: 0 };
    this.record(id, by, 'revoked', { ...result });
    for (const report of reports) this.emit(report);
    return this.emit(id);
  }

  /**
   * F14: a person who never joined leaves the organisation for good – their reports move up, they leave their chats and
   * their open work goes back (offboard), then the row goes with its tokens and audit lines. Someone who joined goes so
   * once their access ended (revoke) – 2.1.83: an empty or a second person of the same PC is not kept for ever; the lines
   * they wrote stay, by a former colleague. `devicesGo`: the caller takes a revoked person's devices that are still in the
   * company's devices list out of it first (rpc/handlers/people.ts). Someone a device was given to on another PC whose row
   * has not come yet stays: a removal would take the person from under their device.
   */
  remove(id: string, devicesGo?: () => void): void {
    const person = this.require(id);
    if (person.owner) throw new WorkforceError('bad_request', 'The owner cannot be removed.');
    if (hasJoined(person) && person.status !== 'revoked') throw new WorkforceError('conflict', `${person.name} has joined: remove their access first.`);
    if (person.status === 'revoked') devicesGo?.();
    if (holdsDevice(this.deps.services()?.numbers, id)) {
      throw new WorkforceError('conflict', person.status === 'revoked'
        ? `${person.name}'s devices are still in the company's devices list: a CEO's PC removes them (Settings › Devices), then ${person.name} can go.`
        : `${person.name} has a device in the company already: remove their access instead.`);
    }
    const now = this.deps.clock.now();
    const reports = this.repo.reports(id).map((entry) => entry.id);
    this.tokens.revokeAll(id);
    const s = this.deps.services();
    const result = s ? offboard(s, this.repo, this.deps.log, id, now) : { chats: 0, tasks: 0, reports: 0 };
    for (const report of reports) this.emit(report);
    this.forget(id);
    this.deps.log.info('person removed', { personId: id, ...result });
  }

  /** F14: the row of a removed person goes here – tokens, audit lines – then person.removed. */
  forget(id: string): void {
    this.tokens.removeAll(id);
    this.repo.remove(id);
    try { this.deps.bus.emit('person.removed', { id }); } catch (error) { this.deps.log.warn('person event not sent', { error: String((error as Error)?.message ?? error) }); }
  }

  /** A device of this person was accepted (remote/accept.ts): the person is in now – active, one 'joined' line; welcomed when it is their first. */
  joinedWith(id: string, device: { id: string; name: string }): Person {
    const person = this.repo.get(id);
    if (!person || person.owner || person.status === 'revoked') throw new WorkforceError('forbidden', 'This person no longer has access.');
    const now = this.deps.clock.now();
    this.repo.save({ ...person, status: 'active', joinedAt: person.joinedAt ?? now, updatedAt: now });
    this.record(id, HUMAN_ID, 'joined', { deviceId: device.id, device: device.name });
    this.welcome(person);
    return this.emit(id);
  }

  /** B-078: `person` as they were before this device – on their first one the personal manager gets its one wake about them. */
  private welcome(person: Person): void {
    const s = this.deps.services();
    if (person.joinedAt === undefined && canWelcome(s)) welcomeMember(s, { id: person.id, label: this.label(person) });
  }

  /** An invited person is in (active, joined now), or only invited again: a part of a gift of devices, which writes the one audit line (company/give.ts). */
  setJoined(id: string, joined: boolean): Person {
    const person = this.repo.get(id);
    if (!person || person.owner || person.status !== (joined ? 'invited' : 'active')) throw new WorkforceError('conflict', 'This person\'s access was changed meanwhile.');
    const now = this.deps.clock.now();
    this.repo.save({ ...person, status: joined ? 'active' : 'invited', joinedAt: joined ? person.joinedAt ?? now : undefined, updatedAt: now });
    if (joined) this.welcome(person);
    return this.emit(id);
  }

  /** Removes one device of a person (its token ends; the connection closes). 2.1.83: `elsewhere` – a PC that joined for
   *  them: whether the caller took it out of the company's devices list. Both always run: one device can be both. */
  removeDevice(id: string, deviceId: string, by: string = HUMAN_ID, elsewhere?: () => boolean): Person {
    this.require(id);
    const revoked = this.tokens.revokeDevice(id, deviceId) > 0;
    const left = elsewhere?.() ?? false;
    if (!revoked && !left) throw new WorkforceError('not_found', 'Device not found.', { details: { deviceId } });
    this.record(id, by, 'device_removed', { deviceId });
    return this.emit(id);
  }

  /**
   * A chat's member line about a person (added / removed) becomes an audit line of that person; the
   * owner joining the people's own chat (a take-over) one of every person who is or was in it.
   */
  recordChatChange(message: Message): void {
    const status = message.kind === 'status' ? message.meta?.status : undefined;
    if (!status || (status.type !== 'member_added' && status.type !== 'member_removed')) return;
    const personId = status.details?.memberId;
    const by = typeof status.details?.by === 'string' ? status.details.by : 'system';
    if (personId === HUMAN_ID && status.type === 'member_added' && status.details?.takeover === true) {
      for (const row of this.deps.db.all<{ member_id: string }>('SELECT member_id FROM members WHERE conversation_id = ?', [message.conversationId])) {
        if (isPersonId(row.member_id)) this.record(String(row.member_id), by, 'owner_joined_chat', { conversationId: message.conversationId });
      }
    }
    if (typeof personId !== 'string' || !isPersonId(personId)) return;
    this.record(personId, by, status.type === 'member_added' ? 'chat_added' : 'chat_removed', { conversationId: message.conversationId });
  }

  // ------------------------------------------------------------------ authentication

  /** A person token → its scope (the transport adds `secure`); undefined = not a live person token. */
  authenticate(token: string): ClientScope | undefined {
    const found = this.tokens.authenticate(token);
    if (!found) return undefined;
    const person = this.repo.get(found.personId);
    if (!person || person.status === 'revoked' || person.owner) return undefined;
    return { kind: 'person', personId: found.personId, deviceId: found.deviceId, tokenId: found.tokenId, role: person.role === 'ceo' ? 'ceo' : 'member' };
  }

  /** A refused token of a removed person/device (closed with 4403, the page shows "removed"). */
  revoked(token: string): boolean { return this.tokens.isRevoked(token); }

  /** The scope's token – or, on a phone's link (P8, no token), its device row – and person still hold (checked on every call and after every person change). */
  isLive(scope: ClientScope): boolean {
    if (scope.kind !== 'person') return false;
    if (scope.tokenId ? !this.tokens.live(scope.tokenId) : !this.tokens.deviceLive(scope.deviceId)) return false;
    return activePerson(this.deps.db, scope.personId);
  }

  /** The person of a live scope; throws 'forbidden' when access ended meanwhile. */
  caller(scope: ClientScope): Person {
    if (scope.kind !== 'person' || !this.isLive(scope)) throw new WorkforceError('forbidden', 'This access was removed.', { details: { reason: 'removed' } });
    return this.require(scope.personId);
  }

  /** "Anna Berg · Designer". */
  label(person: Pick<Person, 'name' | 'title'>): string { return person.title ? `${person.name} · ${person.title}` : person.name; }

  // ------------------------------------------------------------------ internals

  /** A CEO becomes a member: what is not said in the same step is as they had it as one (the manager named meanwhile stays).
   *  A space or manager that is gone since is left out, never widened. */
  private memberAgain(next: Person, input: SaveInput): void {
    const { rights, manager } = memberRights(this.deps.db, next.id)!;
    const org = this.deps.services()?.org;
    if (input.scopes === undefined) {
      const known = new Set(org?.spaces().map((space) => space.id) ?? []);
      next.scopes = { ...rights, spaces: rights.spaces === 'all' ? 'all' : rights.spaces.filter((space) => known.has(space)) };
    }
    if (input.managerId !== undefined || next.managerId !== undefined || manager === null) return;
    try { next.managerId = checkPersonManager(this.repo, org, next.id, manager); } catch (error) {
      if (!(error instanceof WorkforceError)) throw error;
    }
  }

  private checkScopes(scopes: PersonScopes): PersonScopes {
    const clean = cleanScopes(scopes);
    if (clean.spaces !== 'all') {
      // An archived space a person already names stays valid: their other settings can still be saved.
      const known = new Set(this.deps.services()?.org.spaces(true).map((space) => space.id) ?? []);
      const unknown = clean.spaces.find((id) => !known.has(id));
      if (unknown) throw new WorkforceError('not_found', 'This space no longer exists.', { details: { spaceId: unknown } });
    }
    return clean;
  }

  private record(id: string, actor: string, action: PersonAudit['action'], details: Record<string, unknown>): void {
    try { this.repo.audit(id, this.deps.clock.now(), actor, action, details); } catch (error) {
      this.deps.log.warn('person audit not written', { personId: id, action, error: String((error as Error)?.message ?? error) });
    }
  }

  private ownerName(): string {
    try { return this.deps.settings.get().profile.name?.trim() || 'CEO'; } catch { return 'CEO'; }
  }

  private withName(person: Person): Person {
    return person.owner ? { ...person, name: this.ownerName() } : person;
  }

  private full(person: Person): Person {
    const view = this.withName(person);
    if (view.owner) return view;
    return { ...view, devices: this.tokens.devices(view.id) };
  }

  private emit(id: string): Person {
    const person = this.require(id);
    try { this.deps.bus.emit('person.upserted', person); } catch (error) { this.deps.log.warn('person event not sent', { error: String((error as Error)?.message ?? error) }); }
    return person;
  }
}
