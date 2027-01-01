// The company's name, logo and note for everyone on a member's own PC (24.12.2026). That PC keeps settings of its own – the
// settings sync runs between a CEO's PCs only –, so it kept the name it joined with and never had the logo or the note. Now
// a PC of the company serves its card to members' PCs ('company.card': the name, the logo's id, the note, and the logo's
// bytes piece by piece) and tells them when it changed ('company.card.changed'); a member's PC asks at every link-up and
// when it is told, and writes what differs. The member reads the note and does not change it (security/pc-security.ts).
// Only a PC that is nothing but the person's seat takes it (sync/seat.ts): a company of their own keeps its own card.
// Whether it is one is read from the devices list, which may arrive after the first link: what was not taken yet is asked
// again when the list moves, and what failed – a link that was just replaced, a PC that has the logo's name before its
// bytes – after a while (PACE.work, TRIES times; then the next link-up).
// A company with several PCs has one that was off for a while: until those PCs synced it still holds the older note, or none
// yet. So the note goes out with the version its line in the change list has (sync/feed.ts), and a member's PC leaves one
// that is older than what another PC of the company gave it (outdated). Once that PC is out of the company, what it did not
// sync is no longer the company's: the others are asked again (askAll).
// New meeting entry (calls.roomDefaults) and profile.agentPortraits (1.1.113) travel each with its own version, like the note. Older cards omit them.
// The CEO's name and picture go the same way (5.1.58), from the first CEO's own PC only – another CEO's PC would name
// that one. A member's PC keeps them for its people list (people/company-people.ts), never in its person's profile.
// So does everyone else's picture (5.1.59): every PC of the company names each person with the avatar of their row, and
// gives a picture's bytes only where the card names that picture. A member's PC keeps each as it keeps the CEO's: with the
// PC and version that said it, the one before while the new bytes are not here, and it drops one that a card names no more
// only when that same PC had said it, or the one that had is out of the company.
// Owns: the two methods, and on a seat the company's name, logo, note, entry defaults, the CEO as the company names them
// and the colleagues' pictures. Never: the member's own name, picture, zone or note, a CEO's PC (their settings sync), or
// bytes that are no picture or not the ones the card names.

import { lstat } from 'node:fs/promises';
import type { RuntimeServices } from '../contracts.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { explicitCompanyName } from '../../shared/model/companies.ts';
import { againIn, PACE } from '../../shared/flow/again.ts';
import type { Device } from '../../shared/model/devices.ts';
import type { Avatar } from '../../shared/model/org.ts';
import { isPersonId, OWNER_ALIAS } from '../../shared/model/people.ts';
import { COMPANY_NOTE_MAX } from '../../shared/model/settings-scope.ts';
import { roomDefaults, validRoomDefaults, type RoomDefaults } from '../../shared/model/room-defaults.ts';
import type { Profile } from '../../shared/model/system.ts';
import type { Db } from '../db/database.ts';
import { realTimers, type Timers } from '../flow/timers.ts';
import { detectMime } from '../files/mime.ts';
import { OWNER_REF, selfNumbers, userByNumber } from '../numbers/store.ts';
import { cleanAvatar } from '../org/validate.ts';
import { companyPeople, keepCeo, keepPerson, keptCeo, keptPeople, type CompanyCeo, type KeptCeo, type KeptPerson } from '../people/company-people.ts';
import { PeopleRepo } from '../people/repo.ts';
import { KvRepo } from '../store/kv.ts';
import { errorText } from './basics.ts';
import { pullBytes } from './files/index.ts';
import type { DeviceMesh } from './mesh.ts';
import { blobPiece } from './sync/blobs.ts';
import { Feed } from './sync/feed.ts';
import { isSeat, linkOf, links } from './sync/home.ts';
import { joinedAt } from './sync/own-room.ts';
import { underCompany } from './sync/seat.ts';
import { DevicesRepo } from './repo.ts';

const CARD = 'company.card';
const CHANGED = 'company.card.changed';
/** kv: which PC gave each company setting, its version there, and the joining it belongs to (joinedAt). */
const TAKEN = 'company.card';
const NOTE = 'note';
interface Card { company: string; logo: string | null; note?: string; roomDefaults?: RoomDefaults; portraits?: boolean; ceo?: CompanyCeo; people?: CardPerson[] }
/** A person other than the first CEO, by the company's id, and how their row draws them. */
interface CardPerson { id: string; avatar: Avatar | null }
/** A picture that still has to come: whose, what is to be kept once it is here, and its file. */
type Wanted = [person: string, next: Omit<KeptPerson, 'joined'>, sha: string];
/** The most people one card names: about 300 kB, far below what one message may weigh. */
const PEOPLE_MAX = 2000;
/** When a value was last changed, as the change list counts it: its logical time and the clock's; 0 and 0 – never. */
const ANSWER_MS = 20_000;
/** How often a card that could not be taken is asked for again while the link stays: about an hour. */
const TRIES = 6;
const FILE_ID = /^[0-9a-f]{64}$/;

export interface CardDeps {
  s: Pick<RuntimeServices, 'db' | 'bus' | 'log' | 'settings' | 'files'>;
  mesh: Pick<DeviceMesh, 'register' | 'call' | 'online'>;
  timers?: Timers; // tests: fired by hand
}

/**
 * What a company's PC says of itself: '' without a name of its own, null without a logo, '' without a note for the whole
 * company. A PC from before the note says nothing of it (undefined): the one here stays. So does the CEO where the card
 * says none: another CEO's PC, or an app before 5.1.58. And so do the colleagues' pictures without `people`: before 5.1.59.
 */
const [ENTRY, PORTRAITS] = ['roomDefaults', 'portraits'];
/** The largest logo or picture that travels, and how long one answer may take. */
const PICTURE_MAX = 25 * 1024 * 1024;
interface NoteAt { l: number; at: number }

/** An avatar that can be drawn here – a picture only by its file's id –, else null: the name's initials. */
function drawable(value: unknown): Avatar | null {
  try {
    const avatar = cleanAvatar(value);
    return avatar.kind !== 'image' || FILE_ID.test(avatar.value) ? avatar : null;
  } catch { return null; }
}

/** The file of a picture; null for initials, an emoji or none. */
const pictureOf = (avatar: Avatar | null | undefined): string | null => (avatar?.kind === 'image' ? avatar.value : null);

/** When the CEO's name or picture last changed: by the profile's line or by their row's. */
function ceoChanged(db: Db): NoteAt {
  const feed = new Feed(db, () => 0);
  const lines = [feed.get('settings', 'profile'), feed.get('people', HUMAN_ID)];
  return { l: Math.max(...lines.map((line) => line?.l ?? 0)), at: Math.max(...lines.map((line) => line?.at ?? 0)) };
}

const ofCompany = (db: RuntimeServices['db'], id: string): boolean => linkOf(new DevicesRepo(db).get(id))?.kind === 'employer';

/** Settings asks about any PC of the company, even while offline. A card has to come from one such PC in particular. */
export function takesCompanyCard(db: RuntimeServices['db'], from?: string): boolean {
  return (from === undefined ? isSeat(db) : ofCompany(db, from)) && underCompany(db);
}

export class CompanyCard {
  private readonly deps: CardDeps;
  private readonly offs: Array<() => void> = [];
  /** The company's PCs whose card was taken since they linked, and those that wait for their turn. */
  private readonly taken = new Set<string>();
  private readonly waiting = new Set<string>();
  /** Those whose card could not be taken: how often it failed, and the timer of the next try. */
  private readonly failed = new Map<string, { tries: number; timer?: unknown }>();
  /** One card after the other, so that the last one asked for is the one that stays. */
  private line: Promise<void> = Promise.resolve();
  private told = '';
  private stopped = false;

  constructor(deps: CardDeps) {
    this.deps = deps;
  }

  start(): void {
    const { s, mesh } = this.deps;
    this.told = JSON.stringify(this.card());
    mesh.register(CARD, (params) => this.serve(params), ['employee']);
    mesh.register(CHANGED, async (_params, from) => { this.forget(from); this.ask(from); return { ok: true }; }, ['employer']);
    this.offs.push(
      s.bus.on('settings.updated', () => this.tell()),
      s.bus.on('person.upserted', () => this.tell()), // someone's picture, the CEO's without a photo
      s.bus.on('person.removed', () => this.tell()),
      s.bus.on('device.upserted', (device: Device) => {
        if (!device || device.self || device.kind !== 'pc') return;
        if (device.status === 'online') this.askOnce(device.id); else { this.taken.delete(device.id); this.forget(device.id); }
        if (device.status === 'revoked') this.askAll(); // a signed removal: the list says nothing new after it
      }),
      s.bus.on('numbers.changed', () => this.askAll()),
    );
  }

  stop(): void {
    this.stopped = true;
    for (const off of this.offs.splice(0)) off();
    for (const id of [...this.failed.keys()]) this.forget(id);
  }

  /** Until every card asked for so far is taken (tests). */
  settled(): Promise<void> { return this.line; }

  // ---------------------------------------------------------------- a PC of the company

  private card(): Card & { people: CardPerson[] } {
    const { profile, calls } = this.deps.s.settings.get();
    const logo = profile?.logoFileId?.toLowerCase();
    const ceo = this.ceo(profile);
    return {
      company: explicitCompanyName(profile?.company), logo: logo && FILE_ID.test(logo) ? logo : null, note: profile?.companyNote?.trim() ?? '',
      roomDefaults: roomDefaults(calls?.roomDefaults), portraits: profile?.agentPortraits !== false, ...(ceo ? { ceo } : {}), people: this.people(),
    };
  }

  /** Everyone but the first CEO (who goes as `ceo`), in an order a new name does not change. */
  private people(): CardPerson[] {
    return new PeopleRepo(this.deps.s.db).list().filter((person) => person.id !== HUMAN_ID)
      .map((person) => ({ id: person.id, avatar: person.status === 'revoked' ? null : drawable(person.avatar) }))
      .sort((one, other) => (one.id < other.id ? -1 : 1)).slice(0, PEOPLE_MAX);
  }

  /** The CEO as this PC names and draws them (ui/lib/self-identity.ts), where this is the first CEO's own PC. */
  private ceo(profile: Partial<Profile> | undefined): CompanyCeo | undefined {
    const { db } = this.deps.s;
    const self = selfNumbers(db);
    const name = profile?.name?.trim() ?? '';
    const file = profile?.avatarFileId?.toLowerCase();
    const photo = file && FILE_ID.test(file) ? file : undefined;
    // Also without a name and a photo: a picture taken away has to reach the linked PCs too.
    if (!self || userByNumber(db, self.user)?.ref !== OWNER_REF) return undefined;
    return { name, avatar: photo ? { kind: 'image', value: photo } : drawable(new PeopleRepo(db).get(HUMAN_ID)?.avatar) };
  }

  /** The card, or – with `logo` or `picture` and `offset` – a piece of the file it names so; no other file goes out here. */
  private async serve(params: unknown): Promise<unknown> {
    const { s } = this.deps;
    const card = this.card();
    const { logo, picture, offset } = (params ?? {}) as { logo?: unknown; picture?: unknown; offset?: unknown };
    if (logo === undefined && picture === undefined) {
      const feed = new Feed(s.db, () => 0);
      const version = (kind: string, id: string): NoteAt => {
        const line = feed.get(kind, id);
        return { l: line?.l ?? 0, at: line?.at ?? 0 };
      };
      return {
        ...card, noteAt: version('settings', 'profile.companyNote'), entryAt: version('settings', 'calls.roomDefaults'),
        portraitsAt: version('settings', 'profile.agentPortraits'), ...(card.ceo ? { ceoAt: ceoChanged(s.db) } : {}),
        people: card.people.map((person) => ({ ...person, ...version('people', person.id) })),
      };
    }
    // What the requester names is only compared with what the card names, never made a path of.
    const names = picture === undefined ? [card.logo] : [card.ceo?.avatar, ...card.people.map((person) => person.avatar)].map(pictureOf);
    const named = names.find((file) => file !== null && file === (picture ?? logo));
    if (!named || !Number.isSafeInteger(offset) || Number(offset) < 0) return undefined;
    const file = s.files.get(named);
    if (picture !== undefined && (!file?.mime.startsWith('image/') || file.size > PICTURE_MAX)) return undefined;
    await s.files.local(named); // its row may have come over from another PC of the CEO before its bytes
    return blobPiece(s, named, Number(offset));
  }

  /** Company card changed here: the members' PCs that are linked now hear it, the others at their next link-up. */
  private tell(): void {
    const { s, mesh } = this.deps;
    const now = JSON.stringify(this.card());
    if (now === this.told) return;
    this.told = now;
    for (const { record, link } of links(s.db)) {
      if (link.kind !== 'employee' || !mesh.online(record.id)) continue;
      const say = () => mesh.call(record.id, CHANGED, {}, undefined, ANSWER_MS);
      void say().catch(() => (mesh.online(record.id) ? say() : undefined)).catch(() => undefined); // once more: its link was just replaced (an older app does not know the word)
    }
  }

  // ---------------------------------------------------------------- a member's own PC

  private askOnce(id: string): void { if (!this.taken.has(id) && !this.failed.has(id)) this.ask(id); }

  /** The company's PCs whose card was not taken yet; every one once a PC that gave something is out of the company. */
  private askAll(): void {
    const { db } = this.deps.s;
    const gave = [this.had(NOTE), this.had(ENTRY), this.had(PORTRAITS), keptCeo(db), ...keptPeople(db).values()].flatMap((had) => (had ? [had.from] : []));
    const out = [...new Set(gave)].some((pc) => !ofCompany(db, pc));
    for (const { record, link } of links(db)) {
      if (link.kind !== 'employer') continue;
      if (out) this.ask(record.id); else this.askOnce(record.id);
    }
  }

  private ask(id: string): void {
    if (this.waiting.has(id) || !this.mayTake(id)) return;
    this.waiting.add(id);
    this.line = this.line.then(async () => {
      this.waiting.delete(id); // told again from here on: asked again
      if (!this.mayTake(id) || !await this.take(id)) return;
      this.taken.add(id);
      this.forget(id);
    }).catch((error: unknown) => {
      this.deps.s.log.info('the company card was not taken', { error: errorText(error) });
      this.later(id);
    });
  }

  /** Asks again after a while; a link that ended begins anew at the next one. */
  private later(id: string): void {
    const tries = (this.failed.get(id)?.tries ?? 0) + 1;
    this.forget(id);
    if (!this.mayTake(id)) return;
    const timers = this.deps.timers ?? realTimers;
    this.failed.set(id, { tries, ...(tries <= TRIES ? { timer: timers.set(() => this.ask(id), againIn(tries, PACE.work)) } : {}) });
  }

  private forget(id: string): void {
    const timer = this.failed.get(id)?.timer;
    if (timer !== undefined) (this.deps.timers ?? realTimers).clear(timer);
    this.failed.delete(id);
  }

  /** A linked PC of the company this PC is only a seat of, and this PC still belongs to it. */
  private mayTake(id: string): boolean {
    const { s, mesh } = this.deps;
    return !this.stopped && mesh.online(id) && takesCompanyCard(s.db, id);
  }

  /** The PC that gave this value, and the version it had there. */
  private had(key: string): (NoteAt & { from: string; joined?: number }) | undefined { return new KvRepo(this.deps.s.db).get(TAKEN, key); }

  private async take(id: string): Promise<boolean> {
    const { s, mesh } = this.deps;
    const card = readCard(await mesh.call(id, CARD, {}, undefined, ANSWER_MS));
    if (!this.mayTake(id)) return false; // left the company meanwhile
    if (card.note !== undefined && !this.outdated(id, this.had(NOTE), card.noteAt)) {
      this.keep({ companyNote: card.note || null }); // also an emptied one: it no longer holds here
      new KvRepo(s.db).set(TAKEN, NOTE, { ...card.noteAt, from: id, joined: joinedAt(s.db) }, Date.now());
    }
    if (card.roomDefaults && !this.outdated(id, this.had(ENTRY), card.entryAt)) {
      const current = roomDefaults((s.settings.latest?.() ?? s.settings.get()).calls?.roomDefaults);
      if (current.company !== card.roomDefaults.company || current.restricted !== card.roomDefaults.restricted) {
        s.settings.update({ calls: { roomDefaults: card.roomDefaults } });
      }
      new KvRepo(s.db).set(TAKEN, ENTRY, { ...card.entryAt, from: id, joined: joinedAt(s.db) }, Date.now());
    }
    if (card.portraits !== undefined && !this.outdated(id, this.had(PORTRAITS), card.portraitsAt)) {
      this.keep({ agentPortraits: card.portraits }); new KvRepo(s.db).set(TAKEN, PORTRAITS, { ...card.portraitsAt, from: id, joined: joinedAt(s.db) }, Date.now());
    }
    const before = keptCeo(s.db);
    // an empty name never takes a kept one away
    const ceo = card.ceo && !this.outdated(id, before, card.ceoAt) ? { ...card.ceo, name: card.ceo.name || before?.name || '', ...card.ceoAt, from: id } : undefined;
    const picture = ceo?.avatar?.kind === 'image' && !await this.here(ceo.avatar.value) ? ceo.avatar.value : undefined;
    if (ceo) this.showCeo(picture ? { ...ceo, avatar: before?.avatar ?? null } : ceo); // the name does not wait for the pictures
    const wanted = card.people ? await this.takePeople(id, card.people) : [];
    let failed: { error: unknown } | undefined; // a logo or picture that does not come holds the others back in no way
    if (card.company || card.logo) { // no name or logo of its own yet: what is here stays
      if (card.company) this.keep({ company: card.company }); // the name does not wait for the picture
      try {
        if (card.logo && !await this.here(card.logo) && !await this.pull(id, 'logo', card.logo)) return false;
        this.keep({ logoFileId: card.logo });
      } catch (error) { failed = { error }; }
    }
    if (ceo && picture) {
      try {
        if (!await this.pull(id, 'picture', picture)) return false;
        this.showCeo(ceo);
      } catch (error) { failed ??= { error }; }
    }
    for (const [person, next, sha] of wanted) {
      try {
        // Two may have the same picture: it comes once.
        if (!await this.here(sha) && !await this.pull(id, 'picture', sha)) return false;
        this.showPeople([[person, next]]);
      } catch (error) {
        if (!this.mayTake(id)) return false; // the link ended: not once more for each of the rest
        failed ??= { error };
      }
    }
    if (failed) throw failed.error;
    return true;
  }

  /**
   * The colleagues the card names: what needs no bytes is kept at once, the others keep the picture they had and are
   * returned. One it names no more goes, when this PC had said it or the one that had is out of the company.
   */
  private async takePeople(id: string, people: Array<CardPerson & NoteAt>): Promise<Wanted[]> {
    const { db } = this.deps.s;
    const own = userByNumber(db, selfNumbers(db)?.user ?? 0)?.ref; // the member themself is drawn by their own profile
    const kept = keptPeople(db);
    const now: Array<[string, Omit<KeptPerson, 'joined'> | undefined]> = [];
    const wanted: Wanted[] = [];
    for (const { id: person, avatar, l, at } of people) {
      const before = kept.get(person);
      if (person === own || this.outdated(id, before, { l, at })) continue;
      const next = { avatar, from: id, l, at };
      const sha = pictureOf(avatar);
      if (sha && !await this.here(sha)) {
        wanted.push([person, next, sha]);
        now.push([person, { ...next, avatar: before?.avatar ?? null }]);
      } else now.push([person, next]);
    }
    const named = new Set(people.map((person) => person.id));
    for (const [person, had] of kept) if (!named.has(person) && (had.from === id || !ofCompany(db, had.from))) now.push([person, undefined]);
    this.showPeople(now);
    return wanted;
  }

  /** The bytes of the logo or of someone's picture, piece by piece, into the file store; false: not to be taken any more. */
  private async pull(id: string, what: 'logo' | 'picture', sha: string): Promise<boolean> {
    const { s, mesh } = this.deps;
    const bytes = await pullBytes({ sha, max: PICTURE_MAX, holders: [{ name: id, get: (offset) => mesh.call(id, CARD, { [what]: sha, offset }, undefined, ANSWER_MS) }] });
    const mime = detectMime(bytes, `${what}.svg`); // any picture the settings page takes; an SVG is text, known by its name only
    if (!mime.startsWith('image/')) throw new Error(`the ${what} is no picture`);
    await s.files.put(bytes, mime === 'image/svg+xml' ? `${what}.svg` : what, mime);
    return this.mayTake(id);
  }

  /** Keeps the CEO as their PC said; the open app hears of a changed name or picture. */
  private showCeo(ceo: Omit<KeptCeo, 'joined'>): void {
    const { db, bus } = this.deps.s;
    const look = (one: CompanyCeo | undefined): string => JSON.stringify(one ? [one.name, one.avatar] : []);
    const changed = look(keptCeo(db)) !== look(ceo);
    keepCeo(db, ceo);
    const person = changed ? companyPeople(db).find((one) => one.id === OWNER_ALIAS) : undefined;
    if (person) bus.emit('person.upserted', person);
  }

  /** Keeps what was said of colleagues (undefined: nothing any more); the open app hears of a picture that changed. */
  private showPeople(said: Array<[string, Omit<KeptPerson, 'joined'> | undefined]>): void {
    const { db, bus } = this.deps.s;
    const kept = keptPeople(db);
    const changed = new Set<string>();
    for (const [person, next] of said) {
      if (JSON.stringify(kept.get(person)?.avatar ?? null) !== JSON.stringify(next?.avatar ?? null)) changed.add(person);
      keepPerson(db, person, next);
    }
    if (!changed.size) return;
    for (const person of companyPeople(db)) if (changed.has(person.id)) bus.emit('person.upserted', person);
  }

  /**
   * Whether what PC `from` says is older than what is here, which another PC of the same company gave. Older by both times:
   * two PCs that have not synced may each hold a real change, and their clocks may differ. What the same PC says always
   * counts, also when it went back to a backup. A PC that was removed from the company holds nothing back: a change it did
   * not sync before is no longer the company's.
   */
  private outdated(from: string, had: (NoteAt & { from: string; joined?: number }) | undefined, now: NoteAt): boolean {
    return had !== undefined && had.from !== from && had.joined === joinedAt(this.deps.s.db) && now.l < had.l && now.at < had.at && ofCompany(this.deps.s.db, had.from);
  }

  /** Writes the value unless it is there already (a value set a moment ago counts). */
  private keep(value: { company: string } | { logoFileId: string | null } | { companyNote: string | null } | { agentPortraits: boolean }): void {
    const { settings } = this.deps.s;
    settings.latest?.();
    const { profile } = settings.get();
    const same = 'company' in value ? profile?.company === value.company
      : 'companyNote' in value ? (profile?.companyNote || null) === value.companyNote
        : 'agentPortraits' in value ? (profile?.agentPortraits !== false) === value.agentPortraits
          : (profile?.logoFileId ?? null) === value.logoFileId;
    if (!same) settings.update({ profile: value as Partial<Profile> }); // null: none, as in the settings file
  }

  private async here(id: string): Promise<boolean> {
    const { files } = this.deps.s;
    return Boolean(files.get(id)) && Boolean((await lstat(files.path(id)).catch(() => undefined))?.isFile());
  }
}

const time = (value: unknown): number => (Number.isSafeInteger(value) ? Math.max(0, Number(value)) : 0);

/** One entry of `people`; anything that is no person's is left out. */
function readPerson(value: unknown): Array<CardPerson & NoteAt> {
  const { id, avatar, l, at } = (value ?? {}) as { id?: unknown; avatar?: unknown; l?: unknown; at?: unknown };
  return isPersonId(id) ? [{ id: id as string, avatar: drawable(avatar), l: time(l), at: time(at) }] : [];
}

function readCard(answer: unknown): Omit<Card, 'people'> & { people?: Array<CardPerson & NoteAt>; noteAt: NoteAt; entryAt: NoteAt; portraitsAt: NoteAt; ceoAt: NoteAt } {
  type Times = { l?: unknown; at?: unknown } | null;
  const { company, logo, note, noteAt, roomDefaults: entry, entryAt, portraits, portraitsAt, ceo, ceoAt, people } = (answer ?? {}) as {
    company?: unknown; logo?: unknown; note?: unknown; noteAt?: Times; roomDefaults?: unknown; entryAt?: Times; portraits?: unknown; portraitsAt?: Times;
    ceo?: { name?: unknown; avatar?: unknown } | null; ceoAt?: Times; people?: unknown;
  };
  const name = typeof ceo?.name === 'string' ? ceo.name.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 120) : '';
  const avatar = drawable(ceo?.avatar);
  return {
    noteAt: { l: time(noteAt?.l), at: time(noteAt?.at) },
    entryAt: { l: time(entryAt?.l), at: time(entryAt?.at) }, portraitsAt: { l: time(portraitsAt?.l), at: time(portraitsAt?.at) },
    ...(validRoomDefaults(entry) && entry.company && entry.restricted ? { roomDefaults: roomDefaults(entry) } : {}),
    ...(typeof portraits === 'boolean' ? { portraits } : {}),
    ceoAt: { l: time(ceoAt?.l), at: time(ceoAt?.at) },
    ...(ceo && typeof ceo === 'object' ? { ceo: { name, avatar } } : {}), // also without a name: a picture, or none any more
    ...(Array.isArray(people) ? { people: people.slice(0, PEOPLE_MAX).flatMap(readPerson) } : {}),
    company: typeof company === 'string' ? explicitCompanyName(company).slice(0, 120) : '',
    logo: typeof logo === 'string' && FILE_ID.test(logo) ? logo : null,
    // as the settings take it (settings/validate.ts): one they refuse would be asked for again and again
    ...(typeof note === 'string' ? { note: note.replaceAll('\r\n', '\n').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').slice(0, COMPANY_NOTE_MAX).trim() } : {}),
  };
}
