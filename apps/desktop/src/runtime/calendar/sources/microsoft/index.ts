// Microsoft calendars as a two-way source (29.11.2026): Outlook.com, Microsoft 365 and Teams meetings over Microsoft Graph.
// The sign-in is the shared island (sources/oauth-account.ts: browser consent on the loopback, PKCE, refresh token in the
// vault, access token in memory) with a public client – an app registration's client id, never a secret. This provider
// keeps what is Microsoft's own: reading every calendar of the account (the main one's delta says whether anything
// changed, then its window is read whole; other calendars are read whole each time), writing an entry into one of them
// (with attendees Outlook sends the invitations; `online` asks for a Teams link; a change sends only what the edit changes,
// on the version the editor saw; a whole series is its master event),
// answering an invitation and other people's free/busy (getSchedule). The client id:
// settings.calendar.microsoftClientId (the person's own app), WORKFORCE_MICROSOFT_CLIENT_ID, or Autark's own built-in
// one (built-in-clients.ts). Without any, a connect is refused with the way that works then (MICROSOFT_ICS_WAY: the
// published ICS address, added by link).
// Owns: the Microsoft client of the sources. Never: a token in a log or an error text; a client secret.

import { WorkforceError } from '../../../../shared/errors.ts';
import { OUTLOOK_REMOVE_REASON } from '../../../../shared/model/calendar.ts';
import type { CalendarAccess, CalendarEvent, FreeBusy, MeetingInput, MeetingReply, SourceCalendar } from '../../../../shared/model/calendar.ts';
import type { SourceOccurrence } from '../apply.ts';
import { builtInClients } from '../built-in-clients.ts';
import { changedMeanwhile, entryChanges, movedWall, nearest, seriesMove, stopsRead } from '../edit.ts';
import { withJoinLink } from '../ics.ts';
import { AccountConsent, AccountTokens, ReconnectNeeded, type OAuthClient, type OAuthPreset } from '../oauth-account.ts';
import type { CalendarStream, Landing, ProviderDeps, ProviderRead, PutOptions, ReadResult, SignInProvider, WriteOptions } from '../provider.ts';
import type { SourceRecord, SourceState } from '../repo.ts';
import { secretVault } from '../vault.ts';
import { GraphApi, SCHEDULE_BATCH } from './graph-api.ts';
import { changedBody, eventBody, occurrenceOf, utcInstant, type GraphEvent } from './graph-events.ts';

export const MICROSOFT_ICS_WAY = 'Microsoft sign-in has no app here (this build has none built in and none of the person\'s own is set), so an Outlook calendar connects through its published ICS address (Outlook on the web › Settings › Calendar › Shared calendars › Publish a calendar), added as a calendar by link (ICS).';
/** Days past the read window a read covers. */
const HORIZON_EXTRA_MS = 7 * 86_400_000;
/** How far around an edited date a series is read back. */
const DAY_MS = 86_400_000;
/** The request a calendar's cursor belongs to. */
const QUERY = 'graph:view:v2';

/** A granted scope without Graph's prefix, lower case. */
const plain = (scope: string) => scope.replace(/^https:\/\/graph\.microsoft\.com\//i, '').toLowerCase();

export const MICROSOFT_PRESET: OAuthPreset = {
  kind: 'microsoft', name: 'Microsoft', label: 'Outlook',
  authUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
  tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
  tokenHost: 'login.microsoftonline.com',
  scopes: ['offline_access', 'User.Read', 'Calendars.ReadWrite'],
  params: { prompt: 'select_account' },
  ownAppHint: 'If your work or school needs an admin to allow the Autark app, use your own Microsoft app: Settings › Calendar › Advanced.',
  scopeInTokenCalls: true,
  enough: (granted) => granted.some((scope) => ['calendars.readwrite', 'calendars.read'].includes(plain(scope))),
};

const BUSY_NOT = 'Their calendar does not share free/busy with this account.';
/** getSchedule statuses that block a slot ('free', 'workingElsewhere' – working remotely – and 'unknown' do not). */
const BLOCKING: ReadonlySet<string> = new Set(['busy', 'tentative', 'oof']);

export class MicrosoftCalendar implements SignInProvider {
  private readonly d: ProviderDeps;
  private readonly tokens: AccountTokens;
  private readonly consent: AccountConsent;

  constructor(d: ProviderDeps) {
    this.d = d;
    this.tokens = new AccountTokens({
      fetch: d.fetch, clock: d.s.clock, vault: secretVault(d.s), preset: MICROSOFT_PRESET,
      client: async (sourceId) => this.client(d.repo.state(sourceId).clientId),
    });
    this.consent = new AccountConsent({ d, preset: MICROSOFT_PRESET, tokens: this.tokens, client: async (clientId) => ({ clientId }), builtIn: (clientId) => clientId === builtInClients(d.env).microsoftClientId, describe: (grant) => this.describe(grant.accessToken) });
  }

  /** The configured client id (the person's own app: settings, then the environment; else Autark's built-in one). */
  clientId(): string | undefined {
    let fromSettings: string | undefined;
    try { fromSettings = this.d.s.settings.get().calendar?.microsoftClientId?.trim() || undefined; } catch { /* no settings: the environment only */ }
    return fromSettings ?? (this.d.env.WORKFORCE_MICROSOFT_CLIENT_ID?.trim() || undefined) ?? builtInClients(this.d.env).microsoftClientId;
  }

  /** A public client: the id only, never a secret. */
  private client(clientId = this.clientId()): OAuthClient {
    if (!clientId) throw new WorkforceError('unavailable', MICROSOFT_ICS_WAY);
    return { clientId };
  }

  get waiting(): boolean { return this.consent.waiting; }
  get lastError(): string | undefined { return this.consent.lastError; }

  async connect(ownerId: string, clientId?: string): Promise<{ authUrl: string }> {
    const id = clientId?.trim() || this.clientId();
    if (!id) throw new WorkforceError('unavailable', MICROSOFT_ICS_WAY);
    return this.consent.connect(ownerId, id);
  }

  stop(): void { this.consent.stop(); }

  /** What the account says of itself after the consent: its address and the kind of online meeting it makes. */
  private async describe(accessToken: string): Promise<{ label?: string; state?: Partial<SourceState> }> {
    const api = new GraphApi(this.d.fetch, async () => accessToken);
    const me = await api.me();
    const address = (me.mail || me.userPrincipalName || '').trim();
    const state: Partial<SourceState> = address ? { address: address.toLowerCase() } : {};
    try {
      const calendar = await api.calendar();
      const allowed = calendar.allowedOnlineMeetingProviders ?? [];
      const known = (kind: string | undefined) => (kind && kind !== 'unknown' ? kind : undefined);
      const kind = allowed.includes('teamsForBusiness') ? 'teamsForBusiness' : known(calendar.defaultOnlineMeetingProvider) ?? allowed.find((one) => known(one));
      if (kind) state.meetingProvider = kind;
    } catch { /* the account still works without a meeting kind */ }
    return { ...(address ? { label: address } : {}), state };
  }

  private api(source: SourceRecord): GraphApi {
    const secretId = source.secretId;
    if (!secretId) throw new ReconnectNeeded('Microsoft');
    return new GraphApi(this.d.fetch, (fresh) => this.tokens.access(source.id, secretId, fresh));
  }

  /** Reads every calendar of the account. */
  async read(source: SourceRecord, request: ProviderRead): Promise<ReadResult> {
    const api = this.api(source);
    const calendars = await this.calendars(source, api);
    const streams: CalendarStream[] = [];
    const failed: NonNullable<ReadResult['failed']> = [];
    for (const calendar of calendars) {
      try {
        streams.push(await this.stream(source, api, calendar, request));
      } catch (error) {
        if (stopsRead(error)) throw error;
        failed.push({ calendarId: calendar.id, error });
      }
    }
    return { calendars, streams, ...(failed.length ? { failed } : {}) };
  }

  /** The account's calendars; the main one is always `primary`. */
  private async calendars(source: SourceRecord, api: GraphApi): Promise<SourceCalendar[]> {
    const { address } = this.d.repo.state(source.id);
    const writes = this.writeScope(source);
    const listed = await api.calendars();
    // The owner is a mailbox address: for a personal account an outlook.com alias, not the sign-in address – the main calendar's tells it.
    const mine = [address, listed.find((calendar) => calendar.isDefaultCalendar)?.owner?.address?.toLowerCase()];
    return listed.map((calendar) => {
      const primary = calendar.isDefaultCalendar === true;
      const own = !calendar.owner?.address || mine.includes(calendar.owner.address.toLowerCase());
      const access: CalendarAccess = !calendar.canEdit ? 'reader' : own ? 'owner' : 'writer';
      return {
        id: primary ? 'primary' : calendar.id,
        name: (calendar.name || 'Calendar').slice(0, 80),
        ...(/^#[0-9a-f]{6}$/i.test(calendar.hexColor ?? '') ? { color: calendar.hexColor! } : {}),
        access,
        writable: Boolean(calendar.canEdit) && writes,
        ...(primary ? { primary: true } : {}),
      };
    });
  }

  /**
   * One calendar. The main one in the kept window: nothing while its delta stays empty. Else the window whole – Graph
   * documents a delta for the main calendar only.
   */
  private async stream(source: SourceRecord, api: GraphApi, calendar: SourceCalendar, { window, zone, mode }: ProviderRead): Promise<CalendarStream> {
    const calendarId = calendar.id;
    const covers = mode === 'home' ? { from: window.from, to: window.to + HORIZON_EXTRA_MS } : window;
    let cursor: string | undefined;
    if (mode === 'home' && calendar.primary) {
      const stored = this.d.repo.stream(source.id, calendarId);
      if (stored?.cursor && stored.query === QUERY && stored.covers.from <= window.from && stored.covers.to >= window.to) {
        const delta = await api.delta(stored.cursor);
        if (delta && !delta.changed) return { calendarId, query: QUERY, covers: { from: window.from, to: stored.covers.to }, cursor: delta.link, kind: 'unchanged' };
      }
      cursor = (await api.delta(covers))?.link; // taken before the read: a change meanwhile shows at the next one
    }
    const view = await api.view(covers.from, covers.to, calendar.primary ? undefined : calendarId);
    const items = view.items.flatMap((event) => occurrenceOf(event, zone) ?? []);
    return { calendarId, query: QUERY, covers, kind: 'snapshot', items, complete: view.complete, ...(cursor && view.complete ? { cursor } : {}) };
  }

  private writeScope(source: SourceRecord): boolean {
    const scopes = this.d.repo.state(source.id).scopes;
    return !scopes?.length || scopes.some((scope) => plain(scope) === 'calendars.readwrite');
  }

  cannotWrite(source: SourceRecord): string | undefined {
    if (source.status === 'reconnect') return 'Microsoft sign-in expired. Connect again.';
    if (!this.writeScope(source)) return 'Outlook was connected read only. Connect it again to allow writing.';
    return undefined;
  }

  async put(source: SourceRecord, given: MeetingInput, row?: CalendarEvent, options: PutOptions = {}): Promise<Landing> {
    const api = this.api(source);
    if (row && !row.externalId) throw new WorkforceError('bad_request', 'That entry has no Outlook counterpart.');
    const calendarId = row?.calendarId || options.calendarId || 'primary';
    const zone = this.d.zone();
    const input = withJoinLink(given); // a join URL in `online` goes into the place
    const full = eventBody(input, zone, this.d.repo.state(source.id).meetingProvider, Boolean(row?.meeting?.joinUrl));
    if (!row) {
      // the same transactionId is answered with the event already made: a create that is tried again makes no second one
      const written = await api.create(options.clientId ? { ...full, transactionId: options.clientId } : full, calendarId === 'primary' ? undefined : calendarId);
      return { calendarId, upserts: [this.entry(await api.get(written.id))], removals: [] };
    }
    const series = options.scope === 'all' ? row.seriesId : undefined;
    const target = series ?? row.externalId!;
    const changes = entryChanges(input, row);
    const current = series || changes.notes !== undefined || changes.attendees ? await api.get(target) : undefined;
    if (series) {
      await this.sameAsSeen(api, row);
      if (!current?.['@odata.etag']) throw new WorkforceError('unavailable', 'Outlook did not give a series version to check.');
    }
    // an online meeting's join details sit in the notes: new notes would take the meeting off
    if (changes.notes !== undefined && current?.isOnlineMeeting) throw new WorkforceError('bad_request', 'This is a Teams meeting: change its notes in Outlook, so the join details stay.');
    const body = changedBody(full, changes, current);
    if (series && changes.times) Object.assign(body, await this.movedSeries(api, current!, row, input));
    await api.change(target, body, series ? current!['@odata.etag'] : row.etag);
    if (series) return this.readBack(api, calendarId, series, input);
    return { calendarId, upserts: [this.entry(await api.get(target))], removals: [] };
  }

  /** Graph accepts even a stale If-Match on DELETE. A read before delete cannot make that safe. */
  async remove(_source: SourceRecord, _row: CalendarEvent, _options?: WriteOptions & { reason?: string }): Promise<Landing> {
    throw new WorkforceError('forbidden', OUTLOOK_REMOVE_REASON);
  }

  async reply(source: SourceRecord, row: CalendarEvent, answer: MeetingReply, comment?: string, options: WriteOptions = {}): Promise<Landing> {
    if (!row.externalId) throw new WorkforceError('bad_request', 'That entry has no Outlook counterpart.');
    const api = this.api(source);
    const series = options.scope === 'all' ? row.seriesId : undefined;
    await api.respond(series ?? row.externalId, answer === 'accepted' ? 'accept' : answer === 'tentative' ? 'tentativelyAccept' : 'decline', comment?.trim() || undefined);
    const calendarId = row.calendarId || 'primary';
    const all = series ? { reread: true } : {};
    if (answer === 'declined') return { calendarId, upserts: [], removals: [series ?? row.externalId], ...all };
    return { calendarId, upserts: [this.entry(await api.get(row.externalId))], removals: [], ...all };
  }

  /** The occurrence is still the version the editor saw before working out a change to the master. */
  private async sameAsSeen(api: GraphApi, row: CalendarEvent): Promise<void> {
    const now = await api.get(row.externalId!);
    if (row.etag && now['@odata.etag'] !== row.etag) throw changedMeanwhile('Outlook');
  }

  /** The series' first start and end after its date `row` was moved to `input`'s time of day and length, in its own zone. */
  private async movedSeries(api: GraphApi, master: GraphEvent, row: CalendarEvent, input: MeetingInput): Promise<Record<string, unknown>> {
    const move = seriesMove(row, input, this.d.zone(), 'Outlook');
    const tz = master.originalStartTimeZone || 'UTC';
    const first = await api.get(master.id, tz);
    const start = first.start?.dateTime ?? '';
    if (input.allDay) return { start: { dateTime: start, timeZone: tz }, end: { dateTime: movedWall(start, move.days * 1440), timeZone: tz }, isAllDay: true };
    const moved = movedWall(start, move.minutes);
    return { start: { dateTime: moved, timeZone: tz }, end: { dateTime: movedWall(moved, Math.round(move.length / 60_000)), timeZone: tz } };
  }

  /** The edited date of a changed series as Outlook has it now; the other dates come with the next read. */
  private async readBack(api: GraphApi, calendarId: string, seriesId: string, at: { startAt: number; endAt: number }): Promise<Landing> {
    const zone = this.d.zone();
    const dates = (await api.instances(seriesId, at.startAt - DAY_MS, at.endAt + DAY_MS)).map((event) => occurrenceOf(event, zone));
    const edited = nearest(dates.filter((item): item is SourceOccurrence => item !== undefined), at.startAt);
    if (!edited) throw new WorkforceError('unavailable', 'The series was changed in Outlook, but could not be read back; read the calendar again.');
    return { calendarId, upserts: [edited], removals: [], reread: true };
  }

  async freeBusy(source: SourceRecord, addresses: readonly string[], from: number, to: number): Promise<FreeBusy[]> {
    const api = this.api(source);
    const out: FreeBusy[] = [];
    for (let at = 0; at < addresses.length; at += SCHEDULE_BATCH) {
      const batch = addresses.slice(at, at + SCHEDULE_BATCH);
      const answers = new Map((await api.schedule(batch, from, to)).map((one) => [(one.scheduleId ?? '').toLowerCase(), one]));
      for (const address of batch) {
        const one = answers.get(address.toLowerCase());
        if (!one || one.error) { out.push({ address, unknown: BUSY_NOT }); continue; }
        const busy = (one.scheduleItems ?? []).filter((item) => BLOCKING.has(String(item.status)))
          .map((item) => ({ startAt: utcInstant(item.start), endAt: utcInstant(item.end) })).filter((item) => Number.isFinite(item.startAt) && Number.isFinite(item.endAt));
        out.push({ address, busy });
      }
    }
    return out;
  }

  async disconnect(source: SourceRecord): Promise<void> {
    this.tokens.forget(source.id); // Microsoft has no token revoke endpoint
  }

  private entry(event: Parameters<typeof occurrenceOf>[0]): SourceOccurrence {
    const found = occurrenceOf(event, this.d.zone());
    if (!found) throw new WorkforceError('unavailable', 'Outlook did not return the entry.');
    return found;
  }
}
