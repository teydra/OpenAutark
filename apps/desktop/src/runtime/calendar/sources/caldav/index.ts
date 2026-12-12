// CalDAV calendars (29.11.2026, owner: "alle möglichen Kalender"): iCloud, Fastmail, Nextcloud, mailbox.org, Posteo, GMX,
// web.de, Yahoo and any CalDAV server, by address and app password. Adding discovers the server and the calendars and
// checks the login (discover.ts). A read lists the account's calendars, then each one on its own (rebuild C): an unchanged
// collection (ctag) fetches nothing, else the window's resources are listed by address and version and only the new or
// changed ones are fetched – the files as the server holds them are kept beside the rows (calendar_objects) and read with
// the ICS reader (sources/ics.ts); the meeting's `ref` is the resource's address on the server. Writing PUTs, changes and
// DELETEs the entry's own .ics resource with If-Match / If-None-Match (ics-write.ts), and an answer to an invitation is the
// person's PARTSTAT on that resource – the server's scheduling sends the reply. Series are read, answered as a whole and
// never changed or removed from here. The app password lives in the vault only.
// Owns: the CalDAV Provider. Never: a password, a login header, an address or a response body in an error text or a log.

import { createHash, randomUUID } from 'node:crypto';
import { SYSTEM_ID, newId } from '../../../../shared/ids.ts';
import { WorkforceError } from '../../../../shared/errors.ts';
import type { CalendarEvent, CaldavInput, MeetingInput, MeetingReply, SourceCalendar } from '../../../../shared/model/calendar.ts';
import type { SourceOccurrence } from '../apply.ts';
import { entryChanges, nearest, seriesMove, stopsRead } from '../edit.ts';
import { readIcs, withJoinLink } from '../ics.ts';
import type { CalendarStream, Landing, Provider, ProviderDeps, ProviderRead, PutOptions, ReadResult, SyncWindow, WriteOptions } from '../provider.ts';
import type { DavObject, SourceRecord, SourceState } from '../repo.ts';
import { secretVault, type TokenVault } from '../vault.ts';
import { BODIES, Dav, multistatus, refusal, textAt } from './dav.ts';
import { candidates, collections, defaultSrv, isEmail, presetServer, walk, type Found, type FoundCalendar, type SrvResolver } from './discover.ts';
import { buildEvent, changeDate, changeSeries, excludeDate, isSeries, rewriteEvent, setPartstat, type EventPatch } from './ics-write.ts';

const DAY = 86_400_000;
/** Days past the read window a read covers (so the window rolling on needs no new listing every day). */
const HORIZON_EXTRA_MS = 7 * DAY;
/** Resources fetched with one calendar-multiget. */
const MULTIGET = 50;
/** The request a calendar's cursor (its ctag) belongs to. */
const QUERY = 'caldav:etags:v1';
const SERIES = 'This repeating entry cannot be changed here; change it in your calendar app.';
const utc = (at: number) => new Date(at).toISOString().replace(/[-:]|\.\d{3}/g, '');

export class CaldavCalendar implements Provider {
  readonly d: ProviderDeps;
  /** DNS SRV lookups (tests replace it). */
  srv: SrvResolver = defaultSrv;
  private readonly vault: TokenVault;

  constructor(d: ProviderDeps) {
    this.d = d;
    this.vault = secretVault(d.s);
  }

  /** Discovers the account, checks the login, stores the password in the vault and the source with its state. The caller syncs it. */
  async add(input: CaldavInput, ownerId: string): Promise<SourceRecord> {
    const address = input.address.trim();
    if (!address) throw new WorkforceError('bad_request', 'Give the e-mail address of the account.');
    if (!input.password) throw new WorkforceError('bad_request', 'Give the app password of the account.');
    const user = input.user?.trim() || address;
    let found: Found | undefined;
    let failure: unknown;
    for await (const url of candidates(input, this.srv)) {
      try { found = await walk(new Dav(this.d.fetch, user, input.password, url.href), url); } catch (error) {
        if (error instanceof WorkforceError && error.code === 'forbidden') throw error;
        failure = error;
      }
      if (found) break;
    }
    if (!found) {
      if (failure && (input.server?.trim() || presetServer(address))) throw failure;
      throw new WorkforceError('bad_request', 'Give the server address (for Nextcloud: https://your-cloud.example).');
    }
    const host = new URL(found.server).hostname;
    const now = this.d.s.clock.now();
    const secret = await this.vault.put(undefined, input.password, { label: `Calendar sign-in: ${host}`, host, kind: 'password' });
    const record: SourceRecord = {
      id: newId('cal', now), ownerId, kind: 'caldav', label: (input.label?.trim() || address).slice(0, 80), visible: true, writable: true, secretId: secret!.id, status: 'ok', createdAt: now,
    };
    try {
      this.d.repo.insert(record);
      const mail = isEmail(address) ? address.toLowerCase() : found.address;
      this.d.repo.setState(record.id, { server: found.server, user, home: found.home, ...(mail ? { address: mail } : {}), calendars: found.calendars.map((calendar) => calendar.path), ...(found.writeHref ? { writeHref: found.writeHref } : {}) }, now);
    } catch (error) {
      await this.vault.delete(secret!.id).catch(() => undefined); // best effort
      throw error;
    }
    return record;
  }

  cannotWrite(source: SourceRecord): string | undefined {
    return this.d.repo.state(source.id).writeHref ? undefined : 'This CalDAV account has no calendar Autark may write to.';
  }

  async read(source: SourceRecord, { window, zone, mode }: ProviderRead): Promise<ReadResult> {
    const { dav, state } = await this.session(source);
    const listed = await this.list(source, dav, state);
    const streams: CalendarStream[] = [];
    const failed: NonNullable<ReadResult['failed']> = [];
    const keeps: Array<() => void> = [];
    for (const calendar of listed) {
      try {
        streams.push(mode === 'range' ? await this.range(dav, state, calendar.path, window, zone) : await this.home(source, dav, state, calendar, window, zone, keeps));
      } catch (error) {
        if (stopsRead(error)) throw error;
        failed.push({ calendarId: calendar.path, error });
      }
    }
    const calendars: SourceCalendar[] = listed.map((calendar) => ({
      id: calendar.path, name: (calendar.name || 'Calendar').slice(0, 80), ...(calendar.color ? { color: calendar.color } : {}),
      access: calendar.writable ? 'owner' : 'reader', writable: calendar.writable, ...(calendar.path === state.writeHref ? { primary: true } : {}),
    }));
    return { calendars, streams, ...(failed.length ? { failed } : {}), keep: () => { for (const keep of keeps) keep(); } };
  }

  /** The account's calendars as the server lists them now (the ones found at connect where it cannot be listed). */
  private async list(source: SourceRecord, dav: Dav, state: SourceState): Promise<FoundCalendar[]> {
    const home = state.home ?? state.calendars?.[0]?.replace(/[^/]+\/?$/, '');
    if (home) {
      const answer = await dav.send('PROPFIND', this.url(state, home), { depth: '1', body: BODIES.calendars });
      if (answer.status === 207) {
        const found = collections(answer.text, answer.url, new URL(state.server!).origin);
        if (found.length) return found;
      } else if (answer.status !== 404) throw refusal(answer.status, 'The account', answer.retryAfter);
    }
    return (state.calendars ?? []).map((path) => {
      const known = this.d.repo.calendar(source.id, path);
      return { path, name: known?.name ?? '', writable: known?.writable ?? path === state.writeHref };
    });
  }

  /** The kept window of one calendar: nothing while its ctag stands, else its changed resources and every one of the window. */
  private async home(source: SourceRecord, dav: Dav, state: SourceState, calendar: FoundCalendar, window: SyncWindow, zone: string, keeps: Array<() => void>): Promise<CalendarStream> {
    const calendarId = calendar.path;
    const stored = this.d.repo.stream(source.id, calendarId);
    if (calendar.ctag && stored?.query === QUERY && stored.cursor === calendar.ctag && stored.covers.from <= window.from && stored.covers.to >= window.to) {
      return { calendarId, query: QUERY, covers: { from: window.from, to: stored.covers.to }, cursor: calendar.ctag, kind: 'unchanged' };
    }
    const covers = { from: window.from, to: window.to + HORIZON_EXTRA_MS };
    const inventory = await this.report(dav, state, calendarId, BODIES.inventory(utc(covers.from), utc(covers.to)));
    const held = this.d.repo.objects(source.id, calendarId);
    const wanted = [...inventory].filter(([href, found]) => !found.etag || held.get(href)?.etag !== found.etag).map(([href]) => href);
    const fetched = new Map<string, DavObject>();
    for (let at = 0; at < wanted.length; at += MULTIGET) {
      for (const [href, found] of await this.report(dav, state, calendarId, BODIES.multiget(wanted.slice(at, at + MULTIGET)))) {
        if (found.ics) fetched.set(href, { etag: found.etag, ics: found.ics });
      }
    }
    const items = new Map<string, SourceOccurrence>();
    let complete = true;
    for (const href of inventory.keys()) {
      const object = fetched.get(href) ?? held.get(href);
      if (!object) { complete = false; continue; } // listed but not given: nothing is removed on this answer
      for (const item of this.occurrences(object, href, covers, zone, state)) if (!items.has(item.externalId)) items.set(item.externalId, item);
    }
    keeps.push(() => {
      for (const [href, object] of fetched) this.d.repo.saveObject(source.id, calendarId, href, object);
      for (const href of held.keys()) if (!inventory.has(href)) this.d.repo.deleteObject(source.id, calendarId, href);
    });
    return { calendarId, query: QUERY, covers, kind: 'snapshot', items: [...items.values()], complete, ...(complete && calendar.ctag ? { cursor: calendar.ctag } : {}) };
  }

  /** A window the person looks at: read once, whole, nothing kept but its rows. */
  private async range(dav: Dav, state: SourceState, calendarId: string, window: SyncWindow, zone: string): Promise<CalendarStream> {
    const items = new Map<string, SourceOccurrence>();
    for (const [href, found] of await this.report(dav, state, calendarId, BODIES.events(utc(window.from), utc(window.to)))) {
      if (!found.ics) continue;
      for (const item of this.occurrences({ etag: found.etag, ics: found.ics }, href, window, zone, state)) if (!items.has(item.externalId)) items.set(item.externalId, item);
    }
    return { calendarId, query: QUERY, covers: window, kind: 'snapshot', items: [...items.values()], complete: true };
  }

  /** One calendar REPORT: each resource's address with its version and, when asked for, its text. */
  private async report(dav: Dav, state: SourceState, calendarId: string, body: string): Promise<Map<string, { etag: string; ics?: string }>> {
    const answer = await dav.send('REPORT', this.url(state, calendarId), { depth: '1', body });
    if (answer.status !== 207) throw refusal(answer.status, 'The calendar', answer.retryAfter);
    const out = new Map<string, { etag: string; ics?: string }>();
    for (const response of multistatus(answer.text)) {
      const ref = this.refOf(response.href, answer.url);
      if (!ref || (response.status !== undefined && response.status >= 300)) continue;
      const ics = textAt(response.prop, 'calendar-data');
      out.set(ref, { etag: textAt(response.prop, 'getetag') ?? '', ...(ics ? { ics } : {}) });
    }
    return out;
  }

  private occurrences(object: DavObject, href: string, window: SyncWindow, zone: string, state: SourceState): SourceOccurrence[] {
    return readIcs(object.ics, window.from, window.to, zone, state.address).occurrences
      .map((item) => ({ ...item, ...(object.etag ? { etag: object.etag } : {}), meeting: { ...item.meeting, ref: href } }));
  }

  async put(source: SourceRecord, given: MeetingInput, row?: CalendarEvent, options: PutOptions = {}): Promise<Landing> {
    const input = withJoinLink(given); // a join URL in `online` goes into LOCATION
    const { dav, state } = await this.session(source);
    const now = this.d.s.clock.now();
    const zone = this.d.zone();
    if (input.attendees?.length && !state.address) throw new WorkforceError('bad_request', 'The account\'s e-mail address is not known, so invitations cannot be sent.');
    if (!row) {
      const calendarId = options.calendarId ?? state.writeHref;
      if (!calendarId) throw new WorkforceError('forbidden', this.cannotWrite(source)!);
      // a named clientId gives the UID, so a create that is tried again finds the entry it made
      const uid = `autark-${options.clientId ? createHash('sha256').update(options.clientId).digest('hex').slice(0, 32) : randomUUID()}`;
      const ref = `${calendarId.replace(/\/?$/, '/')}${uid}.ics`;
      const text = buildEvent(input, uid, state.address, zone, now);
      const answer = await dav.send('PUT', this.url(state, ref), { body: text, headers: { 'content-type': 'text/calendar; charset=utf-8', 'if-none-match': '*' } });
      if (answer.status === 412 && options.clientId) {
        const made = await this.get(dav, state, ref);
        return this.written(calendarId, made.text, input, ref, made.etag, state, zone);
      }
      this.checkWrite(answer);
      return this.written(calendarId, text, input, ref, answer.etag, state, zone);
    }
    const ref = this.refFor(row);
    const entry = await this.get(dav, state, ref);
    const changes = entryChanges(input, row);
    const patch: EventPatch = {
      ...(changes.title !== undefined ? { title: changes.title } : {}), ...(changes.notes !== undefined ? { notes: changes.notes } : {}),
      ...(changes.location !== undefined ? { location: changes.location } : {}), ...(changes.attendees ? { attendees: changes.attendees } : {}),
    };
    const times: EventPatch = changes.times ? { startAt: input.startAt, endAt: input.endAt, allDay: input.allDay } : {};
    const series = isSeries(entry.text);
    const text = !series ? rewriteEvent(entry.text, { ...patch, ...times }, now, zone, state.address)
      : options.scope === 'all' ? changeSeries(entry.text, patch, changes.times ? seriesMove(row, input, zone, 'your calendar app') : undefined, now, zone, state.address)
      : changeDate(entry.text, this.dateKey(row), row, { ...patch, ...times }, now, zone, state.address);
    if (!text) throw new WorkforceError('bad_request', SERIES);
    const etag = await this.replace(dav, state, ref, text, row.etag ?? entry.etag);
    // one resource holds the whole series: its other dates carry the old version until they are read again
    const one = series && options.scope !== 'all' ? row.externalId : undefined;
    return { ...this.written(row.calendarId ?? '', text, input, ref, etag, state, zone, one), ...(series ? { reread: true } : {}) };
  }

  /** Deletes the entry, or takes one date out of a series (an EXDATE on its master). */
  async remove(source: SourceRecord, row: CalendarEvent, options: WriteOptions = {}): Promise<Landing> {
    const { dav, state } = await this.session(source);
    const ref = this.refFor(row);
    const gone: Landing = { calendarId: row.calendarId ?? '', upserts: [], removals: row.externalId ? [row.externalId] : [] };
    let entry: { text: string; etag?: string };
    try {
      entry = await this.get(dav, state, ref);
    } catch (error) {
      if (error instanceof WorkforceError && error.code === 'not_found') return gone; // gone already
      throw error;
    }
    const etag = row.etag ?? entry.etag;
    const series = isSeries(entry.text);
    if (series && options.scope !== 'all') {
      const text = excludeDate(entry.text, this.dateKey(row), this.d.s.clock.now(), this.d.zone());
      if (!text) throw new WorkforceError('bad_request', SERIES);
      await this.replace(dav, state, ref, text, etag);
      return { ...gone, reread: true };
    }
    const answer = await dav.send('DELETE', this.url(state, ref), { headers: etag ? { 'if-match': etag } : {} });
    if (answer.status !== 404 && answer.status !== 410) this.checkWrite(answer);
    return series && row.seriesId ? { ...gone, removals: [row.seriesId], reread: true } : gone;
  }

  async reply(source: SourceRecord, row: CalendarEvent, answer: MeetingReply, _comment?: string, options: WriteOptions = {}): Promise<Landing> {
    const { dav, state } = await this.session(source);
    const ref = this.refFor(row);
    const entry = await this.get(dav, state, ref);
    if (options.scope === 'this' && isSeries(entry.text)) throw new WorkforceError('bad_request', 'This calendar answers a repeating invitation for all its dates.');
    const text = state.address ? setPartstat(entry.text, state.address, answer) : undefined;
    if (!text) throw new WorkforceError('bad_request', 'This entry is no invitation to the person.');
    const etag = await this.replace(dav, state, ref, text, entry.etag);
    const calendarId = row.calendarId ?? '';
    const item = readIcs(text, row.startAt - DAY, row.endAt + DAY, this.d.zone(), state.address).occurrences.find((occurrence) => occurrence.externalId === row.externalId);
    if (!item) {
      if (answer === 'declined') return { calendarId, upserts: [], removals: row.externalId ? [row.externalId] : [] };
      throw new WorkforceError('unavailable', 'The answer was sent, but the entry could not be read back; read the calendar again.');
    }
    return { calendarId, upserts: [{ ...item, ...(etag ? { etag } : {}), meeting: { ...item.meeting, ref } }], removals: [], reread: true };
  }

  /** Stores `text` over the entry if it is still the version `etag` (else 'conflict'); the new version, when the server says it. */
  private async replace(dav: Dav, state: SourceState, ref: string, text: string, etag: string | undefined): Promise<string | undefined> {
    const answer = await dav.send('PUT', this.url(state, ref), { body: text, headers: { 'content-type': 'text/calendar; charset=utf-8', ...(etag ? { 'if-match': etag } : {}) } });
    this.checkWrite(answer);
    return answer.etag;
  }

  /** Which date of its series a row is. */
  private dateKey(row: CalendarEvent): string {
    if (!row.seriesKey) throw new WorkforceError('bad_request', SERIES);
    return row.seriesKey;
  }

  /** The login and password for one source (the password comes from the vault at the last moment). */
  private async session(source: SourceRecord): Promise<{ dav: Dav; state: SourceState }> {
    const state = this.d.repo.state(source.id);
    if (!state.server || !state.user || !source.secretId) throw new WorkforceError('not_found', 'The CalDAV account is incomplete. Remove the calendar and add it again.');
    const password = (await this.vault.get(source.secretId, new URL(state.server).hostname))?.value;
    if (!password) throw new WorkforceError('not_found', 'The calendar sign-in is no longer stored. Remove the calendar and add it again.');
    return { dav: new Dav(this.d.fetch, state.user, password, state.server), state };
  }

  private url(state: SourceState, path: string): string { return new URL(path, state.server).href; }

  /** An entry's address as a path on the server (never another host); undefined for anything else. */
  private refOf(href: string, base: string): string | undefined {
    try { const url = new URL(href, base); return url.pathname + url.search; } catch { return undefined; }
  }

  private refFor(row: CalendarEvent): string {
    const ref = row.meeting?.ref;
    if (!ref || !/^\/(?!\/)/.test(ref)) throw new WorkforceError('bad_request', 'This entry cannot be changed here; read the calendar again.');
    return ref;
  }

  private async get(dav: Dav, state: SourceState, ref: string): Promise<{ text: string; etag?: string }> {
    const answer = await dav.send('GET', this.url(state, ref), { headers: { accept: 'text/calendar' } });
    if (answer.status !== 200) throw refusal(answer.status, 'The entry', answer.retryAfter);
    return { text: answer.text, etag: answer.etag };
  }

  private checkWrite({ status, retryAfter }: { status: number; retryAfter?: number }): void {
    if (status >= 200 && status < 300) return;
    if (status === 401 || status === 403) throw new WorkforceError('forbidden', 'The calendar server does not let Autark change this calendar.');
    throw refusal(status, 'The entry', retryAfter);
  }

  /** The date of the text just written that was edited (`externalId`, else the one closest to the new time), as the row will be. */
  private written(calendarId: string, text: string, input: MeetingInput, ref: string, etag: string | undefined, state: SourceState, zone: string, externalId?: string): Landing {
    const dates = readIcs(text, input.startAt - DAY, input.endAt + DAY, zone, state.address).occurrences;
    const item = dates.find((one) => one.externalId === externalId) ?? nearest(dates, input.startAt);
    if (!item) throw new WorkforceError('unavailable', 'The entry was saved, but could not be read back; read the calendar again.');
    return { calendarId, upserts: [{ ...item, ...(etag ? { etag } : {}), meeting: { ...item.meeting, ref } }], removals: [] };
  }
}
