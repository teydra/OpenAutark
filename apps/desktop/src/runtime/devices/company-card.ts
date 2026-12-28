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
// New meeting entry (calls.roomDefaults) travels as one unit, versioned separately like the note. Older cards omit it.
// Owns: the two methods, and the company's name, logo, note and entry defaults on a seat. Never: the person's name,
// picture, zone or own note, a CEO's PC (their settings sync), or bytes that are no picture or not the ones the card names.

import { lstat } from 'node:fs/promises';
import type { RuntimeServices } from '../contracts.ts';
import { explicitCompanyName } from '../../shared/model/companies.ts';
import { againIn, PACE } from '../../shared/flow/again.ts';
import type { Device } from '../../shared/model/devices.ts';
import { COMPANY_NOTE_MAX } from '../../shared/model/settings-scope.ts';
import { roomDefaults, validRoomDefaults, type RoomDefaults } from '../../shared/model/room-defaults.ts';
import type { Profile } from '../../shared/model/system.ts';
import { realTimers, type Timers } from '../flow/timers.ts';
import { detectMime } from '../files/mime.ts';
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
const ENTRY = 'roomDefaults';
/** The largest logo that travels, and how long one answer may take. */
const LOGO_MAX = 25 * 1024 * 1024;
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
 * company. A PC from before the note says nothing of it (undefined): the one here stays.
 */
interface Card { company: string; logo: string | null; note?: string; roomDefaults?: RoomDefaults }
/** When a setting was last changed, as the change list counts it: its logical time and the clock's; 0 and 0 – never. */
interface NoteAt { l: number; at: number }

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

  private card(): Card {
    const { profile, calls } = this.deps.s.settings.get();
    const logo = profile?.logoFileId?.toLowerCase();
    return { company: explicitCompanyName(profile?.company), logo: logo && FILE_ID.test(logo) ? logo : null, note: profile?.companyNote?.trim() ?? '', roomDefaults: roomDefaults(calls?.roomDefaults) };
  }

  /** The card, or – with `logo` and `offset` – a piece of the logo it names; no other file goes out here. */
  private async serve(params: unknown): Promise<unknown> {
    const { s } = this.deps;
    const card = this.card();
    const { logo, offset } = (params ?? {}) as { logo?: unknown; offset?: unknown };
    if (logo === undefined) {
      const feed = new Feed(s.db, () => 0);
      const version = (path: string): NoteAt => {
        const line = feed.get('settings', path);
        return { l: line?.l ?? 0, at: line?.at ?? 0 };
      };
      return { ...card, noteAt: version('profile.companyNote'), entryAt: version('calls.roomDefaults') };
    }
    if (card.logo === null || logo !== card.logo || !Number.isSafeInteger(offset) || Number(offset) < 0) return undefined;
    await s.files.local(card.logo); // its row may have come over from another PC of the CEO before its bytes
    return blobPiece(s, card.logo, Number(offset));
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

  /** The company's PCs whose card was not taken yet; every one once a PC that gave a setting is out of the company. */
  private askAll(): void {
    const { db } = this.deps.s;
    const out = [this.had(NOTE), this.had(ENTRY)].some((had) => had !== undefined && !ofCompany(db, had.from));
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
    if (card.note !== undefined && !this.outdated(NOTE, id, card.noteAt)) {
      this.keep({ companyNote: card.note || null }); // also an emptied one: it no longer holds here
      new KvRepo(s.db).set(TAKEN, NOTE, { ...card.noteAt, from: id, joined: joinedAt(s.db) }, Date.now());
    }
    if (card.roomDefaults && !this.outdated(ENTRY, id, card.entryAt)) {
      const current = roomDefaults((s.settings.latest?.() ?? s.settings.get()).calls?.roomDefaults);
      if (current.company !== card.roomDefaults.company || current.restricted !== card.roomDefaults.restricted) {
        s.settings.update({ calls: { roomDefaults: card.roomDefaults } });
      }
      new KvRepo(s.db).set(TAKEN, ENTRY, { ...card.entryAt, from: id, joined: joinedAt(s.db) }, Date.now());
    }
    if (!card.company && !card.logo) return true; // no name or logo of its own yet: what is here stays
    if (card.company) this.keep({ company: card.company }); // the name does not wait for the picture
    if (card.logo && !await this.here(card.logo)) {
      const { logo } = card;
      const bytes = await pullBytes({ sha: logo, max: LOGO_MAX, holders: [{ name: id, get: (offset) => mesh.call(id, CARD, { logo, offset }, undefined, ANSWER_MS) }] });
      const mime = detectMime(bytes, 'logo.svg'); // any picture the settings page takes; an SVG is text, known by its name only
      if (!mime.startsWith('image/')) throw new Error('the logo is no picture');
      await s.files.put(bytes, mime === 'image/svg+xml' ? 'logo.svg' : 'logo', mime);
      if (!this.mayTake(id)) return false;
    }
    this.keep({ logoFileId: card.logo });
    return true;
  }

  /**
   * Whether the setting PC `from` has is older than the one here, which another PC of the same company gave. Older by both
   * times: two PCs that have not synced may each hold a real change, and their clocks may differ. What the same PC says
   * always counts, also when it went back to a backup. A PC that was removed from the company holds nothing back: a change
   * it did not sync before is no longer the company's.
   */
  private outdated(key: string, from: string, now: NoteAt): boolean {
    const had = this.had(key);
    return had !== undefined && had.from !== from && had.joined === joinedAt(this.deps.s.db) && now.l < had.l && now.at < had.at && ofCompany(this.deps.s.db, had.from);
  }

  /** Writes the value unless it is there already (a value set a moment ago counts). */
  private keep(value: { company: string } | { logoFileId: string | null } | { companyNote: string | null }): void {
    const { settings } = this.deps.s;
    settings.latest?.();
    const { profile } = settings.get();
    const same = 'company' in value ? profile?.company === value.company
      : 'companyNote' in value ? (profile?.companyNote || null) === value.companyNote
        : (profile?.logoFileId ?? null) === value.logoFileId;
    if (!same) settings.update({ profile: value as Partial<Profile> }); // null: none, as in the settings file
  }

  private async here(id: string): Promise<boolean> {
    const { files } = this.deps.s;
    return Boolean(files.get(id)) && Boolean((await lstat(files.path(id)).catch(() => undefined))?.isFile());
  }
}

function readCard(answer: unknown): Card & { noteAt: NoteAt; entryAt: NoteAt } {
  const { company, logo, note, noteAt, roomDefaults: entry, entryAt } = (answer ?? {}) as {
    company?: unknown; logo?: unknown; note?: unknown; noteAt?: Partial<NoteAt>; roomDefaults?: unknown; entryAt?: Partial<NoteAt>;
  };
  const time = (value: unknown): number => (Number.isSafeInteger(value) ? Math.max(0, Number(value)) : 0);
  return {
    noteAt: { l: time(noteAt?.l), at: time(noteAt?.at) },
    entryAt: { l: time(entryAt?.l), at: time(entryAt?.at) },
    ...(validRoomDefaults(entry) && entry.company && entry.restricted ? { roomDefaults: roomDefaults(entry) } : {}),
    company: typeof company === 'string' ? explicitCompanyName(company).slice(0, 120) : '',
    logo: typeof logo === 'string' && FILE_ID.test(logo) ? logo : null,
    // as the settings take it (settings/validate.ts): one they refuse would be asked for again and again
    ...(typeof note === 'string' ? { note: note.replaceAll('\r\n', '\n').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').slice(0, COMPANY_NOTE_MAX).trim() } : {}),
  };
}
