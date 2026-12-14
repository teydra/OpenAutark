// Google Calendar as a two-way source (B-041 track G, concept §5; a Provider, sources/provider.ts): consent in the system
// browser on the loopback listener (sources/oauth-account.ts, the shared OAuth island) with narrow scopes –
// calendar.events.readonly (read the person's events; this build reads the main calendar), calendar.events.owned (write
// events into the main calendar: the AI's meetings, invitations, answers) and calendar.app.created (an own "Workforce"
// calendar the app writes to-do blocks into; google-mirror.ts). The refresh token goes to the vault, the access token
// stays in memory. Reading is incremental with the sync token; a full read (window −7 … +67 days, recurring events as
// single instances) replaces the rows when there is no token, Google answers 410 (expired) or the window moved past
// the stored horizon – read() answers either as a ReadResult, the sources service applies it. The client:
// the person's own app (settings.calendar.googleClientId, its secret in the vault under settings.calendar.googleSecretId)
// or WORKFORCE_GOOGLE_CLIENT_ID / WORKFORCE_GOOGLE_CLIENT_SECRET win; else Autark's own built-in app
// (built-in-clients.ts). Without any client a connect is refused with the way that works then (GOOGLE_ICS_WAY: the
// calendar's secret iCal address, added by link). Writes (put, remove, reply)
// go to calendars/primary with sendUpdates=all, so Google sends the invitations, updates and answers itself.
// Owns: the Google client of the sources. Never: a token in a log, an error text or a prompt; writes from a second PC.

import { randomUUID } from 'node:crypto';
import { WorkforceError } from '../../../shared/errors.ts';
import { SYSTEM_ID } from '../../../shared/ids.ts';
import { isOnlineUrl, type CalendarEvent, type MeetingInput, type MeetingReply } from '../../../shared/model/calendar.ts';
import { addDays, wallOf } from '../../../shared/text/when.ts';
import type { SourceOccurrence } from './apply.ts';
import { checkProvider } from './consent.ts';
import { builtInClients } from './built-in-clients.ts';
import { accountOfIdToken } from './google-account.ts';
import { GoogleApi } from './google-api.ts';
import { GOOGLE_AUTH_URL, GOOGLE_REVOKE_URL, GOOGLE_TOKEN_HOST, GOOGLE_TOKEN_URL } from './google-auth.ts';
import { occurrenceOf, type GoogleTime } from './google-events.ts';
import { HttpFailure } from './http.ts';
import { withJoinLink } from './ics.ts';
import { AccountConsent, AccountTokens, ReconnectNeeded, revokeToken, type OAuthClient, type OAuthPreset } from './oauth-account.ts';
import type { ProviderDeps, ReadResult, SignInProvider, SyncWindow } from './provider.ts';
import type { SourceRecord } from './repo.ts';

export type { SyncWindow };

export const SCOPE_READ = 'https://www.googleapis.com/auth/calendar.events.readonly';
export const SCOPE_APP_CALENDAR = 'https://www.googleapis.com/auth/calendar.app.created';
/** Writing events into the person's main calendar (meetings, invitations, answers). */
export const SCOPE_EVENTS_OWNED = 'https://www.googleapis.com/auth/calendar.events.owned';
/** Asked for at connect: it makes the token call return an ID token, whose `sub` names the Google account (google-account.ts). */
export const SCOPE_OPENID = 'openid';
/** Asked for at connect. */
export const GOOGLE_CALENDAR_SCOPES: readonly string[] = [SCOPE_APP_CALENDAR, SCOPE_READ, SCOPE_EVENTS_OWNED, SCOPE_OPENID];
/** The way a Google calendar comes in without a Google client of the person's own (chat sweep 16.11.2026). */
export const GOOGLE_ICS_WAY = "Google sign-in has no app here (this build has none built in and none of the person's own is set), so a Google calendar connects through its secret address in iCal format (Google Calendar › Settings › the calendar › Integrate calendar), added as a calendar by link (ICS).";
/** Scopes that are not asked for in this build. */
export const GOOGLE_OPTIONAL_SCOPES: readonly string[] = [];
/** Days past the read window a full read keeps (so a daily sync does not need a full read every day). */
const HORIZON_EXTRA_MS = 7 * 86_400_000;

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
      fetch: d.fetch, clock: d.s.clock, secrets: d.s.secrets, preset: GOOGLE_PRESET,
      client: (sourceId) => this.client(this.d.repo.state(sourceId).clientId),
      current: (id, generation, secretId) => {
        const source = d.repo.get(id);
        return source?.generation === generation && source.secretId === secretId;
      },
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
    const secretId = source.secretId ?? '';
    return new GoogleApi(this.d.fetch, async (fresh, send) => {
      try {
        const token = await this.tokens.access(source.id, secretId, fresh, source.generation);
        this.tokens.check(source.id, secretId, source.generation);
        return send(token);
      } catch (error) {
        // Even callers that wrap a failed request (e.g. ambiguous mirror creation) must lose the grant.
        checkProvider();
        if (error instanceof ReconnectNeeded) {
          if (!this.invalidate(source)) throw new WorkforceError('conflict', 'Calendar connection changed.');
          this.d.changed();
        }
        throw error;
      }
    }, () => this.d.writer.enter(this.d.repo.get(source.id) ?? source));
  }

  /** Whether Google granted the app calendar (to-do blocks) for this source. */
  canWriteScope(source: SourceRecord): boolean {
    const scopes = this.d.repo.state(source.id).scopes;
    return !!source.generation && (scopes === undefined || scopes.includes(SCOPE_APP_CALENDAR));
  }

  /** Opens the consent in the browser; the source appears (or is renewed) once the person agreed there. */
  async connect(ownerId: string, clientId?: string): Promise<{ authUrl: string }> {
    const id = clientId?.trim() || this.clientId();
    if (!id) throw new WorkforceError('unavailable', GOOGLE_ICS_WAY);
    return this.consent.connect(ownerId, id);
  }

  /** Reads the person's main calendar: the changes since the last read when possible, else the whole window. */
  async read(source: SourceRecord, window: SyncWindow, zone: string): Promise<ReadResult> {
    const state = this.d.repo.state(source.id);
    if (state.scopes && !state.scopes.includes(SCOPE_READ)) return { upserts: [], removals: [] }; // the person granted the to-do calendar only
    const api = this.api(source);
    // A cursor from a wider window must not keep importing that window after range sync is switched off.
    if (source.syncToken && state.horizon !== undefined && state.horizon >= window.to && state.horizon <= window.to + HORIZON_EXTRA_MS) {
      try {
        const changes = await api.listEvents('primary', {}, source.syncToken);
        const upserts: SourceOccurrence[] = [];
        const removals: string[] = [];
        for (const event of changes.items) {
          const item = occurrenceOf(event, zone);
          if (item && item.endAt > window.from && item.startAt < state.horizon) upserts.push(item); else removals.push(event.id);
        }
        for (const row of this.d.rows.calendar.bySource(source.id)) if (row.endAt <= window.from && row.externalId) removals.push(row.externalId); // aged out
        const next = changes.nextSyncToken;
        return { upserts, removals, keep: () => { if (next) this.d.repo.patch(source.id, { syncToken: next }); } };
      } catch (error) {
        if (!(error instanceof HttpFailure) || error.status !== 410) throw error; // 410: the token expired – read everything again
      }
    }
    const horizon = window.to + HORIZON_EXTRA_MS;
    const all = await api.listEvents('primary', { timeMin: new Date(window.from).toISOString(), singleEvents: 'true' });
    const full = all.items.map((event) => occurrenceOf(event, zone)).filter((item): item is SourceOccurrence => Boolean(item && item.endAt > window.from && item.startAt < horizon));
    const keep = () => {
      this.d.repo.patch(source.id, { syncToken: all.complete && all.nextSyncToken ? all.nextSyncToken : null, ...(all.summary && source.label === GOOGLE_PRESET.label ? { label: all.summary.slice(0, 80) } : {}) });
      this.d.repo.setState(source.id, { ...this.d.repo.state(source.id), horizon }, this.d.s.clock.now());
    };
    return { full, keep };
  }

  /** Why this source takes no writes into the main calendar now (undefined: it does). */
  cannotWrite(source: SourceRecord): string | undefined {
    if (source.status === 'reconnect') return 'Google sign-in expired. Connect again.';
    const scopes = this.d.repo.state(source.id).scopes;
    if (scopes && !scopes.includes(SCOPE_EVENTS_OWNED)) return 'Google Calendar was connected without permission to write events. Connect it again to allow it.';
    const writer = this.d.writer.canWrite(source); // one PC writes to a Google account (calendar/writer.ts)
    if (!writer.ok) return writer.reason;
    return source.generation ? undefined : 'Connect Google Calendar again.';
  }

  /** Creates an event in the person's main calendar, or changes the one `row` is the copy of; Google sends the invitations. */
  async put(source: SourceRecord, given: MeetingInput, row?: CalendarEvent): Promise<SourceOccurrence> {
    this.ready(source);
    const zone = this.d.zone();
    const input = withJoinLink(given); // a join URL in `online` (Zoom …) goes into the place; Google makes no conference then
    const body: Record<string, unknown> = { summary: input.title, ...this.times(input, zone) };
    if (input.notes !== undefined) body.description = input.notes;
    if (input.location !== undefined) body.location = input.location;
    if (input.attendees) body.attendees = input.attendees.map((email) => ({ email }));
    if (input.online && !isOnlineUrl(input.online) && !(row && row.meeting?.joinUrl)) body.conferenceData = { createRequest: { requestId: randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } };
    const api = this.api(source);
    const event = row?.externalId ? await api.patchEvent('primary', row.externalId, body, SEND) : await api.insertEvent('primary', body, SEND);
    return this.occurrence(event, zone);
  }

  /** Deletes the event (for the organizer: cancels it for everyone; Google tells the invited). Already gone is fine. */
  async remove(source: SourceRecord, row: CalendarEvent): Promise<void> {
    this.ready(source);
    if (!row.externalId) throw new WorkforceError('not_found', 'This entry is not in the Google calendar.');
    await this.api(source).deleteEvent('primary', row.externalId, { sendUpdates: 'all' });
  }

  /** Answers an invitation; the entry as it is now (undefined: declined, it left the calendar). */
  async reply(source: SourceRecord, row: CalendarEvent, answer: MeetingReply, comment?: string): Promise<SourceOccurrence | undefined> {
    this.ready(source);
    if (!row.externalId) throw new WorkforceError('not_found', 'This entry is not in the Google calendar.');
    const api = this.api(source);
    const event = await api.getEvent('primary', row.externalId);
    if (!event.attendees?.some((attendee) => attendee.self === true)) throw new WorkforceError('bad_request', 'This entry is no invitation to the person.');
    const attendees = event.attendees.map((attendee) => (attendee.self === true ? { ...attendee, responseStatus: answer, ...(comment ? { comment } : {}) } : attendee));
    return occurrenceOf(await api.patchEvent('primary', row.externalId, { attendees }, { sendUpdates: 'all' }), this.d.zone());
  }

  invalidate(source: SourceRecord): boolean {
    if (!source.generation || !this.d.repo.invalidateGoogle(source, 'Google sign-in expired. Connect again.', this.d.s.clock.now())) return false;
    this.tokens.forget(source.generation);
    return true;
  }

  /** Removing the connection: invalidate locally before waiting for a best-effort revoke. */
  async disconnect(source: SourceRecord): Promise<void> {
    const invalidated = source.generation && this.invalidate(source);
    if (!invalidated && !this.d.repo.googleRemovalCurrent(source)) return;
    this.consent.stop();
    if (!source.secretId) return;
    const token = await this.tokens.refreshToken(source.secretId);
    if (token && this.d.repo.googleRemovalCurrent(source)) await revokeToken(this.d.fetch, GOOGLE_PRESET, token);
  }

  stop(): void {
    this.consent.stop();
  }

  private ready(source: SourceRecord): void {
    const why = this.cannotWrite(source);
    if (why) throw new WorkforceError('unavailable', why);
  }

  private occurrence(event: Parameters<typeof occurrenceOf>[0], zone: string): SourceOccurrence {
    const item = occurrenceOf(event, zone);
    if (!item) throw new WorkforceError('unavailable', 'Google Calendar did not return the entry.');
    return item;
  }

  /** The start and end of an input: all-day ones by date (end exclusive, in the profile zone), timed ones by instant. */
  private times(input: MeetingInput, zone: string): { start: GoogleTime; end: GoogleTime } {
    if (!input.allDay) return { start: { dateTime: new Date(input.startAt).toISOString() }, end: { dateTime: new Date(Math.max(input.endAt, input.startAt)).toISOString() } };
    const start = wallOf(input.startAt, zone).date;
    const end = wallOf(input.endAt, zone).date;
    return { start: { date: start }, end: { date: end > start ? end : addDays(start, 1) } };
  }
}
