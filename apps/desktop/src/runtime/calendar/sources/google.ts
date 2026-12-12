// Google Calendar as a two-way source (B-041 track G, concept §5; a Provider, sources/provider.ts): consent in the system
// browser on the loopback listener (sources/oauth-account.ts, the shared OAuth island) with narrow scopes –
// calendar.events.readonly (read the person's events), calendar.calendarlist.readonly (which calendars the account has;
// without it only the main one is read), calendar.events.owned (write events into the person's own calendars: meetings,
// invitations, answers) and calendar.app.created (an own "Autark" calendar the app writes to-do blocks into;
// google-mirror.ts). The refresh token goes to the vault, the access token stays in memory. Every calendar of the account is
// read on its own, recurring events as single instances: the changes since its sync token, or the window whole when there
// is no token, Google answers 410 (expired) or the window moved past what the token covers (sources/apply.ts turns the
// answer into rows). The client: the person's own app (settings.calendar.googleClientId, its secret in the vault under
// settings.calendar.googleSecretId) or WORKFORCE_GOOGLE_CLIENT_ID / WORKFORCE_GOOGLE_CLIENT_SECRET win; else Autark's own
// built-in app (built-in-clients.ts). Without any client a connect is refused with the way that works then
// (GOOGLE_ICS_WAY: the calendar's secret iCal address, added by link). Writes (put, remove, reply) go to the entry's
// calendar with sendUpdates=all, so Google sends the invitations, updates and answers itself. A change sends only what the
// edit changes, on the version the editor saw (If-Match). Only delete may target a whole series: a Google master
// patch can overwrite exceptions.
// Owns: the Google client of the sources. Never: a token in a log, an error text or a prompt; writes from a second PC.

import { createHash, randomUUID } from 'node:crypto';
import { WorkforceError } from '../../../shared/errors.ts';
import { SYSTEM_ID } from '../../../shared/ids.ts';
import { GOOGLE_SERIES_EDIT_REASON, isOnlineUrl, type CalendarAccess, type CalendarEvent, type MeetingInput, type MeetingReply, type SourceCalendar } from '../../../shared/model/calendar.ts';
import { wallOf } from '../../../shared/text/when.ts';
import { inWindow, type SourceOccurrence } from './apply.ts';
import { builtInClients } from './built-in-clients.ts';
import { changedMeanwhile, entryChanges, stopsRead } from './edit.ts';
import { accountOfIdToken } from './google-account.ts';
import { GoogleApi } from './google-api.ts';
import { GOOGLE_AUTH_URL, GOOGLE_REVOKE_URL, GOOGLE_TOKEN_HOST, GOOGLE_TOKEN_URL } from './google-auth.ts';
import { attendeesFor, occurrenceOf, type GoogleEvent, type GoogleTime } from './google-events.ts';
import { HttpFailure } from './http.ts';
import { addDays } from './ics-time.ts';
import { withJoinLink } from './ics.ts';
import { AccountConsent, AccountTokens, revokeToken, type OAuthClient, type OAuthPreset } from './oauth-account.ts';
import type { CalendarStream, Landing, ProviderDeps, ProviderRead, PutOptions, ReadResult, SignInProvider, SyncWindow, WriteOptions } from './provider.ts';
import type { SourceRecord } from './repo.ts';
import { secretVault } from './vault.ts';

export type { SyncWindow };

export const SCOPE_READ = 'https://www.googleapis.com/auth/calendar.events.readonly';
export const SCOPE_APP_CALENDAR = 'https://www.googleapis.com/auth/calendar.app.created';
/** Writing events into the person's own calendars (meetings, invitations, answers). */
export const SCOPE_EVENTS_OWNED = 'https://www.googleapis.com/auth/calendar.events.owned';
/** Which calendars the account has (without it only the main one is read). */
export const SCOPE_CALENDAR_LIST = 'https://www.googleapis.com/auth/calendar.calendarlist.readonly';
/** Asked for at connect: it makes the token call return an ID token, whose `sub` names the Google account (google-account.ts). */
export const SCOPE_OPENID = 'openid';
/** Asked for at connect. */
export const GOOGLE_CALENDAR_SCOPES: readonly string[] = [SCOPE_APP_CALENDAR, SCOPE_READ, SCOPE_CALENDAR_LIST, SCOPE_EVENTS_OWNED, SCOPE_OPENID];
/** The way a Google calendar comes in without a Google client of the person's own (chat sweep 16.11.2026). */
export const GOOGLE_ICS_WAY = "Google sign-in has no app here (this build has none built in and none of the person's own is set), so a Google calendar connects through its secret address in iCal format (Google Calendar › Settings › the calendar › Integrate calendar), added as a calendar by link (ICS).";
/** Scopes that are not asked for in this build. */
export const GOOGLE_OPTIONAL_SCOPES: readonly string[] = [];
/** Days past the read window a full read covers (so the window rolling on needs no full read every day). */
const HORIZON_EXTRA_MS = 7 * 86_400_000;
/** The request a calendar's cursor belongs to. */
const QUERY = 'google:events:v3';
const ACCESS: Readonly<Record<string, CalendarAccess>> = { owner: 'owner', writer: 'writer', reader: 'reader', freeBusyReader: 'busy' };

export const GOOGLE_PRESET: OAuthPreset = {
  kind: 'google', name: 'Google', label: 'Google Calendar', authUrl: GOOGLE_AUTH_URL, tokenUrl: GOOGLE_TOKEN_URL, tokenHost: GOOGLE_TOKEN_HOST,
  revokeUrl: GOOGLE_REVOKE_URL, scopes: GOOGLE_CALENDAR_SCOPES,
  ownAppHint: 'If Google says the Autark app is not verified or has too many test users, use your own Google app: Settings › Calendar › Advanced.',
  params: { access_type: 'offline', prompt: 'consent' },
  enough: (granted) => granted.includes(SCOPE_READ) || granted.includes(SCOPE_APP_CALENDAR) || granted.includes(SCOPE_EVENTS_OWNED),
};

/** Google sends the invitations, updates and answers itself; the conference is made with the event. */
const SEND = { sendUpdates: 'all', conferenceDataVersion: '1' };

export class GoogleCalendar implements SignInProvider {
  readonly d: ProviderDeps;
  readonly tokens: AccountTokens;
  private readonly consent: AccountConsent;

  constructor(d: ProviderDeps) {
    this.d = d;
    this.tokens = new AccountTokens({
      fetch: d.fetch, clock: d.s.clock, vault: secretVault(d.s), preset: GOOGLE_PRESET,
      client: (sourceId) => this.client(this.d.repo.state(sourceId).clientId),
    });
    this.consent = new AccountConsent({ d, preset: GOOGLE_PRESET, tokens: this.tokens, client: (clientId) => this.client(clientId), describe: async (grant) => ({ state: { account: accountOfIdToken(grant.idToken, grant.clientId) } }), builtIn: (clientId) => clientId === builtInClients(d.env).googleClientId });
  }

  /** The last consent's failure (user-safe), until the next one starts or succeeds. */
  get lastError(): string | undefined { return this.consent.lastError; }

  /** A consent is open in the browser. */
  get waiting(): boolean { return this.consent.waiting; }

  /** The client id to sign in with: the person's own app (settings, then the environment), else Autark's built-in one. */
  clientId(): string | undefined {
    let fromSettings: string | undefined;
    try { fromSettings = this.d.s.settings.get().calendar?.googleClientId?.trim() || undefined; } catch { /* no settings: the environment only */ }
    return fromSettings ?? (this.d.env.WORKFORCE_GOOGLE_CLIENT_ID?.trim() || undefined) ?? builtInClients(this.d.env).googleClientId;
  }

  /** The OAuth client: `clientId` (default: the configured one) and its secret, when one is known. */
  async client(clientId = this.clientId()): Promise<OAuthClient> {
    if (!clientId) throw new WorkforceError('unavailable', 'Google Calendar needs a client ID first.');
    let secretId: string | undefined;
    let configuredId: string | undefined;
    try { const calendar = this.d.s.settings.get().calendar; secretId = calendar?.googleSecretId; configuredId = calendar?.googleClientId?.trim(); } catch { /* none */ }
    const builtIn = builtInClients(this.d.env);
    const isBuiltIn = clientId === builtIn.googleClientId;
    if (secretId && (configuredId ? configuredId === clientId : !isBuiltIn)) {
      try { return { clientId, clientSecret: await this.d.s.secrets.use(secretId, SYSTEM_ID, GOOGLE_TOKEN_HOST) }; } catch { /* removed from the vault: try the environment */ }
    }
    if (isBuiltIn) return { clientId, clientSecret: builtIn.googleClientSecret };
    const envSecret = this.d.env.WORKFORCE_GOOGLE_CLIENT_SECRET?.trim();
    if (envSecret && (!this.d.env.WORKFORCE_GOOGLE_CLIENT_ID || this.d.env.WORKFORCE_GOOGLE_CLIENT_ID.trim() === clientId)) return { clientId, clientSecret: envSecret };
    return { clientId };
  }

  /** The API of a connected source (its access token from memory, renewed from the vault). */
  api(source: SourceRecord): GoogleApi {
    return new GoogleApi(this.d.fetch, (fresh) => this.tokens.access(source.id, source.secretId ?? '', fresh), () => this.d.writer.enter(this.d.repo.get(source.id) ?? source));
  }

  /** Whether Google granted the app calendar (to-do blocks) for this source. */
  canWriteScope(source: SourceRecord): boolean {
    const scopes = this.d.repo.state(source.id).scopes;
    return scopes === undefined || scopes.includes(SCOPE_APP_CALENDAR);
  }

  /** Opens the consent in the browser; the source appears (or is renewed) once the person agreed there. */
  async connect(ownerId: string, clientId?: string): Promise<{ authUrl: string }> {
    const id = clientId?.trim() || this.clientId();
    if (!id) throw new WorkforceError('unavailable', GOOGLE_ICS_WAY);
    return this.consent.connect(ownerId, id);
  }

  /** Reads every calendar of the account: what changed since its cursor, else its window whole. */
  async read(source: SourceRecord, request: ProviderRead): Promise<ReadResult> {
    const scopes = this.d.repo.state(source.id).scopes;
    if (scopes && !scopes.includes(SCOPE_READ)) return { streams: [] }; // the person granted the to-do calendar only
    const api = this.api(source);
    const calendars = await this.calendars(source, api, scopes);
    const streams: CalendarStream[] = [];
    const failed: NonNullable<ReadResult['failed']> = [];
    let account: string | undefined; // the main calendar's name: the account's address
    for (const calendar of calendars) {
      // free/busy only: no entries to show; unticked in Google: not shown here either
      if (calendar.access === 'busy' || calendar.hidden) continue;
      try {
        const read = await this.stream(source, api, calendar.id, request);
        streams.push(read.stream);
        if (calendar.primary) account = read.summary ?? (calendar.name === source.label ? undefined : calendar.name);
      } catch (error) {
        if (stopsRead(error)) throw error;
        failed.push({ calendarId: calendar.id, error });
      }
    }
    const keep = () => { if (account && source.label === GOOGLE_PRESET.label) this.d.repo.patch(source.id, { label: account.slice(0, 80) }); };
    return { calendars, streams, ...(failed.length ? { failed } : {}), keep };
  }

  /** The account's calendar list; the main one is always `primary` (also where the list is not granted). */
  private async calendars(source: SourceRecord, api: GoogleApi, scopes: readonly string[] | undefined): Promise<SourceCalendar[]> {
    const owned = !scopes || scopes.includes(SCOPE_EVENTS_OWNED);
    if (scopes && !scopes.includes(SCOPE_CALENDAR_LIST)) return [{ id: 'primary', name: source.label, access: 'owner', writable: owned, primary: true }];
    const mirror = this.d.repo.get(source.id)?.writeCalendarId; // the app's own calendar: its entries are Autark's rows already
    return (await api.listCalendars()).filter((entry) => !entry.deleted && entry.id !== mirror).map((entry) => {
      const access = ACCESS[entry.accessRole ?? ''] ?? 'reader';
      const primary = entry.primary === true;
      return {
        id: primary ? 'primary' : entry.id,
        name: (entry.summaryOverride || entry.summary || entry.id).slice(0, 80),
        ...(entry.backgroundColor ? { color: entry.backgroundColor } : {}),
        access,
        writable: access === 'owner' && owned, // calendar.events.owned: the person's own calendars
        ...(primary ? { primary: true } : {}),
        ...(!primary && !entry.selected ? { hidden: true } : {}),
      };
    });
  }

  /** One calendar: the changes since its cursor while that still covers the window, else the window whole. */
  private async stream(source: SourceRecord, api: GoogleApi, calendarId: string, { window, zone, mode }: ProviderRead): Promise<{ stream: CalendarStream; summary?: string }> {
    const stored = mode === 'home' ? this.d.repo.stream(source.id, calendarId) : undefined;
    if (stored?.cursor && stored.query === QUERY && stored.covers.from <= window.from && stored.covers.to >= window.to) {
      try {
        const changes = await api.listEvents(calendarId, { singleEvents: 'true' }, stored.cursor);
        if (changes.complete && changes.nextSyncToken) {
          const covers = { from: window.from, to: stored.covers.to };
          const upserts: SourceOccurrence[] = [];
          const removals: string[] = [];
          for (const event of changes.items) {
            const item = occurrenceOf(event, zone);
            if (item && inWindow(item, covers)) upserts.push(item); else removals.push(event.id);
          }
          return { stream: { calendarId, query: QUERY, covers, cursor: changes.nextSyncToken, kind: 'changes', upserts, removals } };
        }
      } catch (error) {
        if (!(error instanceof HttpFailure) || error.status !== 410) throw error; // 410: the cursor expired – read it whole
      }
    }
    const covers: SyncWindow = mode === 'home' ? { from: window.from, to: window.to + HORIZON_EXTRA_MS } : window;
    const all = await api.listEvents(calendarId, { timeMin: new Date(covers.from).toISOString(), timeMax: new Date(covers.to).toISOString(), singleEvents: 'true' });
    const items = all.items.map((event) => occurrenceOf(event, zone)).filter((item): item is SourceOccurrence => item !== undefined && inWindow(item, covers));
    const cursor = mode === 'home' && all.complete ? all.nextSyncToken : undefined;
    return { stream: { calendarId, query: QUERY, covers, kind: 'snapshot', items, complete: all.complete, ...(cursor ? { cursor } : {}) }, summary: all.summary };
  }

  /** Why this source takes no writes now (undefined: it does). */
  cannotWrite(source: SourceRecord): string | undefined {
    if (source.status === 'reconnect') return 'Google sign-in expired. Connect again.';
    const scopes = this.d.repo.state(source.id).scopes;
    if (scopes && !scopes.includes(SCOPE_EVENTS_OWNED)) return 'Google Calendar was connected without permission to write events. Connect it again to allow it.';
    const writer = this.d.writer.canWrite(source); // one PC writes to a Google account (calendar/writer.ts)
    return writer.ok ? undefined : writer.reason;
  }

  /** Creates an event in one of the person's calendars, or changes the one `row` is the copy of; Google sends the invitations. */
  async put(source: SourceRecord, given: MeetingInput, row?: CalendarEvent, options: PutOptions = {}): Promise<Landing> {
    this.ready(source);
    const calendarId = this.target(source, row?.calendarId || options.calendarId);
    const zone = this.d.zone();
    const input = withJoinLink(given); // a join URL in `online` (Zoom …) goes into the place; Google makes no conference then
    const api = this.api(source);
    const meet = input.online && !isOnlineUrl(input.online) && !row?.meeting?.joinUrl ? { conferenceData: { createRequest: { requestId: randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } } } : {};
    if (!row) return this.create(api, calendarId, input, meet, options.clientId);
    if (!row.externalId) throw new WorkforceError('not_found', 'This entry is not in the Google calendar.');
    // A real Google master PATCH overwrote the custom title of an exception. We cannot prove a series has none.
    if (options.scope === 'all' && row.seriesId) throw new WorkforceError('forbidden', GOOGLE_SERIES_EDIT_REASON);
    const changes = entryChanges(input, row);
    const body: Record<string, unknown> = {
      ...(changes.title !== undefined ? { summary: changes.title } : {}),
      ...(changes.notes !== undefined ? { description: changes.notes } : {}),
      ...(changes.location !== undefined ? { location: changes.location } : {}),
      ...meet,
    };
    if (changes.times) Object.assign(body, this.changedTimes(input, zone, row.tz));
    if (changes.attendees) body.attendees = attendeesFor(changes.attendees, (await api.getEvent(calendarId, row.externalId)).attendees);
    const written = await api.patchEvent(calendarId, row.externalId, body, SEND, row.etag);
    return this.landed(calendarId, written, zone);
  }

  /** A new event. A named `clientId` gives its id, so a create that is tried again never makes a second event. */
  private async create(api: GoogleApi, calendarId: string, input: MeetingInput, meet: Record<string, unknown>, clientId?: string): Promise<Landing> {
    const zone = this.d.zone();
    const { start, end } = this.times(input, zone);
    const id = clientId ? createHash('sha256').update(`client:${clientId}`).digest('hex').slice(0, 40) : undefined;
    const body = {
      ...(id ? { id } : {}), summary: input.title, start: input.allDay ? start : { ...start, timeZone: zone }, end: input.allDay ? end : { ...end, timeZone: zone },
      ...(input.notes ? { description: input.notes } : {}), ...(input.location ? { location: input.location } : {}),
      ...(input.attendees ? { attendees: input.attendees.map((email) => ({ email })) } : {}), ...meet,
    };
    try {
      return this.landed(calendarId, await api.insertEvent(calendarId, body, SEND), zone);
    } catch (error) {
      if (!id || !(error instanceof HttpFailure) || error.status !== 409) throw error;
      return this.landed(calendarId, await api.getEvent(calendarId, id), zone); // made by the first try
    }
  }

  /** Deletes the event, or its whole series (for the organizer: cancels it for everyone; Google tells the invited). Already gone is fine. */
  async remove(source: SourceRecord, row: CalendarEvent, options: WriteOptions = {}): Promise<Landing> {
    this.ready(source);
    if (!row.externalId) throw new WorkforceError('not_found', 'This entry is not in the Google calendar.');
    const calendarId = this.target(source, row.calendarId);
    const api = this.api(source);
    const series = options.scope === 'all' ? row.seriesId : undefined;
    const etag = series ? (await this.master(api, calendarId, row, series)).etag : row.etag;
    await api.deleteEvent(calendarId, series ?? row.externalId, { sendUpdates: 'all' }, etag);
    return { calendarId, upserts: [], removals: [series ?? row.externalId], ...(series ? { reread: true } : {}) };
  }

  /** Answers the selected invitation; a declined entry leaves the calendar. */
  async reply(source: SourceRecord, row: CalendarEvent, answer: MeetingReply, comment?: string, options: WriteOptions = {}): Promise<Landing> {
    this.ready(source);
    if (!row.externalId) throw new WorkforceError('not_found', 'This entry is not in the Google calendar.');
    const calendarId = row.calendarId || 'primary'; // only the person's own answer changes: no write right on the calendar needed
    const api = this.api(source);
    if (options.scope === 'all' && row.seriesId) throw new WorkforceError('forbidden', 'Answer the whole series in Google Calendar. Here you can answer for this date.');
    const event = await api.getEvent(calendarId, row.externalId);
    if (!event.attendees?.some((attendee) => attendee.self === true)) throw new WorkforceError('bad_request', 'This entry is no invitation to the person.');
    const attendees = event.attendees.map((attendee) => (attendee.self === true ? { ...attendee, responseStatus: answer, ...(comment ? { comment } : {}) } : attendee));
    const after = await api.patchEvent(calendarId, row.externalId, { attendees }, { sendUpdates: 'all' }, event.etag);
    const item = occurrenceOf(after, this.d.zone());
    return { calendarId, upserts: item ? [item] : [], removals: item ? [] : [row.externalId] };
  }

  /** The master event of the series behind `row`, once the date the editor saw is still that version. */
  private async master(api: GoogleApi, calendarId: string, row: CalendarEvent, seriesId: string): Promise<GoogleEvent> {
    const master = await api.getEvent(calendarId, seriesId);
    const date = await api.getEvent(calendarId, row.externalId!);
    if (row.etag && date.etag !== row.etag) throw changedMeanwhile('Google Calendar');
    if (!master.etag) throw new WorkforceError('unavailable', 'Google Calendar did not give a series version to check.');
    return master;
  }

  /** Removing the connection: the token leaves memory and Google is told to drop the sign-in (best effort). */
  async disconnect(source: SourceRecord): Promise<void> {
    this.tokens.forget(source.id);
    if (!source.secretId) return;
    const token = await this.tokens.refreshToken(source.secretId);
    if (token) await revokeToken(this.d.fetch, GOOGLE_PRESET, token);
  }

  stop(): void {
    this.consent.stop();
  }

  private ready(source: SourceRecord): void {
    const why = this.cannotWrite(source);
    if (why) throw new WorkforceError('unavailable', why);
  }

  /** The calendar a write goes to (default: the main one); refused when the person may only view it. */
  private target(source: SourceRecord, calendarId = 'primary'): string {
    if (this.d.repo.calendar(source.id, calendarId)?.writable === false) throw new WorkforceError('unavailable', 'You can only view this calendar.');
    return calendarId;
  }

  private landed(calendarId: string, event: GoogleEvent, zone: string): Landing {
    const item = occurrenceOf(event, zone);
    if (!item) throw new WorkforceError('unavailable', 'Google Calendar did not return the entry.');
    return { calendarId, upserts: [item], removals: [] };
  }

  /** New times for an existing event: a timed one keeps its zone; a change from or to all day clears the other form. */
  private changedTimes(input: MeetingInput, zone: string, tz = zone): Record<string, unknown> {
    const { start, end } = this.times(input, zone);
    const other = input.allDay ? { dateTime: null, timeZone: null } : { date: null, timeZone: tz };
    return { start: { ...start, ...other }, end: { ...end, ...other } };
  }

  /** The start and end of an input: all-day ones by date (end exclusive, in the profile zone), timed ones by instant. */
  private times(input: MeetingInput, zone: string): { start: GoogleTime; end: GoogleTime } {
    if (!input.allDay) return { start: { dateTime: new Date(input.startAt).toISOString() }, end: { dateTime: new Date(Math.max(input.endAt, input.startAt)).toISOString() } };
    const start = wallOf(input.startAt, zone).date;
    const end = wallOf(input.endAt, zone).date;
    return { start: { date: start }, end: { date: end > start ? end : addDays(start, 1) } };
  }
}
