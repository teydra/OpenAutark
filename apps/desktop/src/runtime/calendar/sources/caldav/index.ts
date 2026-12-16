// CalDAV calendars (29.11.2026, owner: "alle möglichen Kalender"): iCloud, Fastmail, Nextcloud, mailbox.org, Posteo, GMX,
// web.de, Yahoo and any CalDAV server, by address and app password. Adding discovers the server and the calendars and
// checks the login (discover.ts); reading asks each calendar for the entries of the sync window (REPORT calendar-query)
// and reads them with the ICS reader (sources/ics.ts) – the meeting's `ref` is the entry's address on the server;
// writing PUTs, changes and DELETEs the entry's own .ics resource with If-Match / If-None-Match (ics-write.ts), and an
// answer to an invitation is the person's PARTSTAT on that resource – the server's scheduling sends the reply. Series
// are read, answered as a whole and never changed or removed from here. The app password lives in the vault only.
// Owns: the CalDAV Provider. Never: a password, a login header, an address or a response body in an error text or a log.

import { randomUUID } from 'node:crypto';
import { SYSTEM_ID, newId } from '../../../../shared/ids.ts';
import { WorkforceError } from '../../../../shared/errors.ts';
import type { CalendarEvent, CaldavInput, MeetingInput, MeetingReply } from '../../../../shared/model/calendar.ts';
import type { SourceOccurrence } from '../apply.ts';
import { readIcs, withJoinLink } from '../ics.ts';
import { readCalendar } from '../ics-parse.ts';
import type { Provider, ProviderDeps, ReadResult, SyncWindow } from '../provider.ts';
import type { SourceRecord, SourceState } from '../repo.ts';
import { BODIES, Dav, multistatus, refusal, textAt } from './dav.ts';
import { candidates, defaultSrv, isEmail, presetServer, walk, type Found, type SrvResolver } from './discover.ts';
import { buildEvent, isSeries, rewriteEvent, setPartstat } from './ics-write.ts';

const DAY = 86_400_000;
const SERIES = 'This entry is part of a series; change it in the calendar app.';
const utc = (at: number) => new Date(at).toISOString().replace(/[-:]|\.\d{3}/g, '');

export class CaldavCalendar implements Provider {
  readonly d: ProviderDeps;
  /** DNS SRV lookups (tests replace it). */
  srv: SrvResolver = defaultSrv;

  constructor(d: ProviderDeps) { this.d = d; }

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
    const secret = await this.d.s.secrets.save({ label: `Calendar sign-in: ${host}`, kind: 'password', value: input.password, source: host, createdBy: SYSTEM_ID });
    const record: SourceRecord = {
      id: newId('cal', now), ownerId, kind: 'caldav', label: (input.label?.trim() || address).slice(0, 80), visible: true, writable: true, secretId: secret.id, status: 'ok', createdAt: now,
    };
    try {
      this.d.repo.insert(record);
      const mail = isEmail(address) ? address.toLowerCase() : found.address;
      this.d.repo.setState(record.id, { server: found.server, user, ...(mail ? { address: mail } : {}), calendars: found.calendars.map((calendar) => calendar.path), ...(found.writeHref ? { writeHref: found.writeHref } : {}) }, now);
    } catch (error) {
      try { this.d.s.secrets.remove(secret.id); } catch { /* best effort */ }
      throw error;
    }
    return record;
  }

  cannotWrite(source: SourceRecord): string | undefined {
    return this.d.repo.state(source.id).writeHref ? undefined : 'This CalDAV account has no calendar Autark may write to.';
  }

  async read(source: SourceRecord, window: SyncWindow, zone: string): Promise<ReadResult> {
    const { dav, state } = await this.session(source);
    const out = new Map<string, SourceOccurrence>();
    for (const path of state.calendars ?? []) {
      const answer = await dav.send('REPORT', this.url(state, path), { depth: '1', body: BODIES.events(utc(window.from), utc(window.to)) });
      if (answer.status === 404 || answer.status === 410) continue;
      if (answer.status !== 207) throw refusal(answer.status, 'The calendar');
      for (const response of multistatus(answer.text)) {
        if (response.failed) throw refusal(response.failed, 'The calendar'); // not the whole calendar: the rows stay
        const data = textAt(response.prop, 'calendar-data');
        if (!data || (response.status !== undefined && response.status >= 300)) continue;
        const etag = textAt(response.prop, 'getetag');
        const ref = this.refOf(response.href, answer.url);
        if (!ref) continue;
        for (const item of readIcs(data, window.from, window.to, zone, state.address).occurrences) {
          if (!out.has(item.externalId)) out.set(item.externalId, { ...item, ...(etag ? { etag } : {}), meeting: { ...item.meeting, ref } });
        }
      }
    }
    return { full: [...out.values()] };
  }

  async put(source: SourceRecord, given: MeetingInput, row?: CalendarEvent): Promise<SourceOccurrence> {
    const input = withJoinLink(given); // a join URL in `online` goes into LOCATION
    const { dav, state } = await this.session(source);
    const now = this.d.s.clock.now();
    const zone = this.d.zone();
    if (input.attendees?.length && !state.address) throw new WorkforceError('bad_request', 'The account\'s e-mail address is not known, so invitations cannot be sent.');
    if (!row) {
      if (!state.writeHref) throw new WorkforceError('forbidden', this.cannotWrite(source)!);
      const uid = `autark-${randomUUID()}`;
      const ref = state.writeHref.replace(/\/?(\?.*)?$/, `/${uid}.ics$1`); // a query stays behind the file name
      const text = buildEvent(input, uid, state.address, zone, now);
      const answer = await dav.send('PUT', this.url(state, ref), { body: text, headers: { 'content-type': 'text/calendar; charset=utf-8', 'if-none-match': '*' } });
      this.checkWrite(answer.status);
      return this.written(text, input, ref, answer.etag, state, zone);
    }
    const ref = this.refFor(row);
    const entry = await this.get(dav, state, ref, row);
    if (isSeries(entry.text)) throw new WorkforceError('bad_request', SERIES);
    const strong = (tag: string) => tag.replace(/^W\//, '');
    if (row.etag && entry.etag && strong(row.etag) !== strong(entry.etag)) throw refusal(412, 'The entry'); // `input` is built on the older version
    const etag = row.etag ?? entry.etag;
    const text = rewriteEvent(entry.text, input, now, zone, state.address);
    const answer = await dav.send('PUT', this.url(state, ref), { body: text, headers: { 'content-type': 'text/calendar; charset=utf-8', ...(etag ? { 'if-match': etag } : {}) } });
    this.checkWrite(answer.status);
    return this.written(text, input, ref, answer.etag, state, zone);
  }

  async remove(source: SourceRecord, row: CalendarEvent): Promise<void> {
    const { dav, state } = await this.session(source);
    const ref = this.refFor(row);
    let etag = row.etag;
    try {
      const entry = await this.get(dav, state, ref, row);
      if (isSeries(entry.text)) throw new WorkforceError('bad_request', SERIES);
      etag ??= entry.etag;
    } catch (error) {
      if (error instanceof WorkforceError && error.code === 'not_found') return; // gone already
      throw error;
    }
    const answer = await dav.send('DELETE', this.url(state, ref), { headers: etag ? { 'if-match': etag } : {} });
    if (answer.status === 404 || answer.status === 410) return;
    this.checkWrite(answer.status);
  }

  async reply(source: SourceRecord, row: CalendarEvent, answer: MeetingReply, _comment?: string): Promise<SourceOccurrence | undefined> {
    const { dav, state } = await this.session(source);
    const ref = this.refFor(row);
    const entry = await this.get(dav, state, ref, row);
    const text = state.address ? setPartstat(entry.text, state.address, answer) : undefined;
    if (!text) throw new WorkforceError('bad_request', 'This entry is no invitation to the person.');
    const put = await dav.send('PUT', this.url(state, ref), { body: text, headers: { 'content-type': 'text/calendar; charset=utf-8', ...(entry.etag ? { 'if-match': entry.etag } : {}) } });
    this.checkWrite(put.status);
    const item = readIcs(text, row.startAt - DAY, row.endAt + DAY, this.d.zone(), state.address).occurrences.find((occurrence) => occurrence.externalId === row.externalId);
    if (!item) {
      if (answer === 'declined') return undefined;
      throw new WorkforceError('unavailable', 'The answer was sent, but the entry could not be read back; read the calendar again.');
    }
    return { ...item, ...(put.etag ? { etag: put.etag } : {}), meeting: { ...item.meeting, ref } };
  }

  /** The login and password for one source (the password comes from the vault at the last moment). */
  private async session(source: SourceRecord): Promise<{ dav: Dav; state: SourceState }> {
    const state = this.d.repo.state(source.id);
    if (!state.server || !state.user || !source.secretId) throw new WorkforceError('not_found', 'The CalDAV account is incomplete. Remove the calendar and add it again.');
    let password: string;
    try { password = await this.d.s.secrets.use(source.secretId, SYSTEM_ID, new URL(state.server).hostname); } catch {
      throw new WorkforceError('not_found', 'The calendar sign-in is no longer stored. Remove the calendar and add it again.');
    }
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

  /** The entry at the row's address, which can hold another appointment by now: the row's UID (a series row: "<UID>#<start>") must still be there. */
  private async get(dav: Dav, state: SourceState, ref: string, row: CalendarEvent): Promise<{ text: string; etag?: string }> {
    const answer = await dav.send('GET', this.url(state, ref), { headers: { accept: 'text/calendar' } });
    if (answer.status !== 200) throw refusal(answer.status, 'The entry');
    const uid = readCalendar(answer.text, this.d.zone()).events[0]?.uid;
    if (row.externalId !== uid && !row.externalId?.startsWith(`${uid}#`)) throw refusal(412, 'The entry');
    return { text: answer.text, etag: answer.etag };
  }

  private checkWrite(status: number): void {
    if (status >= 200 && status < 300) return;
    if (status === 401 || status === 403) throw new WorkforceError('forbidden', 'The calendar server does not let Autark change this calendar.');
    throw refusal(status, 'The entry');
  }

  /** The occurrence of the text just written, as the row will be. */
  private written(text: string, input: MeetingInput, ref: string, etag: string | undefined, state: SourceState, zone: string): SourceOccurrence {
    const item = readIcs(text, input.startAt - DAY, input.endAt + DAY, zone, state.address).occurrences[0];
    if (!item) throw new WorkforceError('unavailable', 'The entry was saved, but could not be read back; read the calendar again.');
    return { ...item, ...(etag ? { etag } : {}), meeting: { ...item.meeting, ref } };
  }
}
