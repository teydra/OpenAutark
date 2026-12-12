// A fake Microsoft (29.11.2026 tests): the token endpoint of login.microsoftonline.com (code + PKCE verifier → tokens,
// refresh, invalid_grant on demand) and Microsoft Graph v1.0 – /me, the main calendar with calendarView paging
// (@odata.nextLink), create / change / delete / accept / tentativelyAccept / decline of events (UTC times, the way the
// calls ask for them; a Teams link when an online meeting is asked for) and getSchedule. Every call is recorded; the
// bearer must be current. `microsoftWorld` is the provider's whole surroundings (database, vault, loopback, clock).
// Owns: fixtures only. Never imported by src/.

import { createHash } from 'node:crypto';
import { DEFAULT_DAY_SETTINGS } from '../../../src/shared/model/day-settings.ts';
import { wallOf, wallTime } from '../../../src/shared/text/when.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { SourceRows } from '../../../src/runtime/calendar/sources/apply.ts';
import type { FetchFn } from '../../../src/runtime/calendar/sources/http.ts';
import type { GraphEvent } from '../../../src/runtime/calendar/sources/microsoft/graph-events.ts';
import { MicrosoftCalendar } from '../../../src/runtime/calendar/sources/microsoft/index.ts';
import type { ProviderDeps } from '../../../src/runtime/calendar/sources/provider.ts';
import { CalendarWriter } from '../../../src/runtime/calendar/writer.ts';
import { SourcesRepo, type SourceRecord } from '../../../src/runtime/calendar/sources/repo.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { harness, tick } from '../chat/harness.ts';
import { answer, fakeLoopback, PC, type FetchCall } from './fixture.ts';
import { vienna, VIENNA } from './ics-fixtures.ts';

export const CLIENT = '00000000-aaaa-bbbb-cccc-111122223333';
export const FULL_SCOPE = 'openid profile email https://graph.microsoft.com/User.Read https://graph.microsoft.com/Calendars.ReadWrite';

const json = (status: number, body: unknown) => answer(status, body === undefined ? '' : JSON.stringify(body), { 'content-type': 'application/json' });
const graphTime = (at: number) => new Date(at).toISOString().replace('Z', '0000'); // 7 digits, no offset, as Graph writes it
/** Graph's own zone names, as far as the fixtures use them. */
const ZONES: Record<string, string> = { 'W. Europe Standard Time': 'Europe/Vienna' };

/** A sent time, stored in UTC as Graph does: already UTC, or a wall time in one of the zones above. */
function utcTime(time: { dateTime: string; timeZone?: string }): { dateTime: string; timeZone: string } {
  const zone = ZONES[time.timeZone ?? ''];
  const [date, clock = '00:00'] = time.dateTime.split('T');
  const at = zone ? wallTime(date!, Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5)), zone) : Date.parse(`${time.dateTime.slice(0, 19)}Z`);
  return { dateTime: graphTime(at), timeZone: 'UTC' };
}

export class FakeMicrosoft {
  calls: FetchCall[] = [];
  tokenForms: URLSearchParams[] = [];
  events = new Map<string, GraphEvent>();
  schedules = new Map<string, unknown>();
  pageSize = 2;
  mail: string | null = 'Robin@Example.com';
  principal = 'robin@contoso.onmicrosoft.com';
  allowedProviders: string[] = ['teamsForBusiness'];
  defaultProvider = 'teamsForBusiness';
  grantedScope = FULL_SCOPE;
  /** A personal account: isOnlineMeeting without a provider sometimes gets a Teams link, sometimes none (Microsoft Q&A, Jan 2026). */
  linkWithoutProvider = false;
  refreshError?: string;
  /** Graph answers 401 even to a fresh token. */
  rejectAll = false;
  /** Graph answers 503. */
  down = false;
  /** Graph is busy: answers this status, with Retry-After in seconds when given. */
  throttle?: { status: 429 | 503; retryAfter?: number };
  /** Graph no longer takes delta links (410). */
  deltaExpired = false;
  /** The account's calendars beside the main one; their events sit in `events` and are named in `home`. */
  calendars: Array<{ id: string; name: string; canEdit: boolean; owner: string }> = [];
  /** The owner Outlook names on the main calendar; a personal account has an outlook.com alias there, not the sign-in address. */
  mainOwner?: string;
  private home = new Map<string, string>();
  /** How often the main calendar changed: what its delta tells. */
  private readonly transactions = new Map<string, string>();
  private version = 0;
  private access = 0;
  private seq = 0;
  validAccess = new Set<string>();

  add(event: Partial<GraphEvent> & { id: string }, calendarId?: string): void {
    this.events.set(event.id, { isOrganizer: false, isCancelled: false, isAllDay: false, responseStatus: { response: 'notResponded' }, ...event });
    if (calendarId) this.home.set(event.id, calendarId); else this.version++;
  }

  private drop(id: string): void {
    if (!this.home.has(id)) this.version++;
    this.events.delete(id);
    this.home.delete(id);
  }

  /** API calls as "METHOD /path" (no host, no query). */
  apiCalls(): string[] {
    return this.calls.filter((call) => call.url.startsWith('https://graph.microsoft.com/')).map((call) => `${call.method} ${new URL(call.url).pathname.replace('/v1.0', '')}`);
  }

  /** The Graph requests of one path, with their parsed body. */
  bodies(method: string, path: string): Array<Record<string, any>> {
    return this.calls.filter((call) => call.method === method && call.url.startsWith('https://graph.microsoft.com/v1.0') && new URL(call.url).pathname === `/v1.0${path}`)
      .map((call) => (call.body ? JSON.parse(call.body) : {}));
  }

  fetch: FetchFn = async (url, init) => {
    this.calls.push({ method: init.method, url, headers: init.headers, body: init.body });
    const target = new URL(url);
    if (target.host === 'login.microsoftonline.com') return this.oauth(new URLSearchParams(init.body ?? ''));
    if (target.host !== 'graph.microsoft.com') return json(404, {});
    if (this.down) return json(503, { error: { code: 'serviceNotAvailable', message: 'secret body ?token=abc' } });
    if (this.throttle) {
      const { status, retryAfter } = this.throttle;
      return answer(status, JSON.stringify({ error: { code: 'TooManyRequests', message: 'secret body ?token=abc' } }), retryAfter ? { 'retry-after': String(retryAfter) } : {});
    }
    if (this.rejectAll || !this.validAccess.has((init.headers.authorization ?? '').replace(/^Bearer /, ''))) return json(401, { error: { code: 'InvalidAuthenticationToken' } });
    const path = target.pathname.replace('/v1.0', '').split('/').filter(Boolean).map(decodeURIComponent);
    const body = init.body ? JSON.parse(init.body) as Record<string, any> : undefined;
    const [, what, id, action] = path;
    if (path[0] === 'me' && path.length === 1) return json(200, { mail: this.mail, userPrincipalName: this.principal });
    if (what === 'calendar' && path.length === 2) return json(200, { defaultOnlineMeetingProvider: this.defaultProvider, allowedOnlineMeetingProviders: this.allowedProviders });
    if (what === 'calendars' && path.length === 2) return json(200, { value: this.listed() });
    if (what === 'calendars' && action === 'calendarView') return this.view(target.pathname, target.searchParams, id);
    if (what === 'calendars' && action === 'events' && init.method === 'POST') return this.write(body!, undefined, id);
    if (what === 'calendarView' && id === 'delta') return this.delta(target.searchParams);
    if (what === 'calendarView') return this.view(target.pathname, target.searchParams);
    if (what === 'calendar' && id === 'getSchedule') return this.getSchedule(body!);
    if (what !== 'events') return json(404, {});
    if (!id) return init.method === 'POST' ? this.write(body!, undefined) : json(405, {});
    const event = this.events.get(id);
    if (!event) return json(404, { error: { code: 'ErrorItemNotFound' } });
    if (action === 'cancel' && init.method === 'POST') { this.drop(id); return answer(202, ''); }
    if (action && init.method === 'POST') {
      const response = { accept: 'accepted', tentativelyAccept: 'tentativelyAccepted', decline: 'declined' }[action];
      if (!response || body?.sendResponse !== true) return json(400, { error: { code: 'BadRequest' } });
      if (action === 'decline') this.drop(id); else { this.events.set(id, { ...event, responseStatus: { response } }); this.version++; }
      return answer(202, '');
    }
    if (action === 'instances') return json(200, { value: [...this.events.values()].filter((one) => one.seriesMasterId === id) });
    if (init.method === 'GET') return json(200, this.inZone(event, /outlook\.timezone="([^"]+)"/.exec(init.headers.prefer ?? '')?.[1]));
    // Graph refuses a change on a version that moved on (If-Match); a delete takes no condition
    if (init.method === 'PATCH' && init.headers['if-match'] && init.headers['if-match'] !== event['@odata.etag']) return json(412, { error: { code: 'ErrorIrresolvableConflict' } });
    if (init.method === 'PATCH') return this.write(body!, event);
    if (init.method === 'DELETE') { this.drop(id); return answer(204, ''); }
    return json(405, {});
  };

  /** An event's times as Graph answers when asked for them in `zone` (its own name for the zone). */
  private inZone(event: GraphEvent, zone: string | undefined): GraphEvent {
    const iana = zone ? ZONES[zone] : undefined;
    if (!iana) return event;
    const local = (time: GraphEvent['start']) => {
      const wall = wallOf(Date.parse(`${time!.dateTime!.slice(0, 19)}Z`), iana);
      return { dateTime: `${wall.date}T${String(Math.floor(wall.minutes / 60)).padStart(2, '0')}:${String(wall.minutes % 60).padStart(2, '0')}:00.0000000`, timeZone: zone! };
    };
    return { ...event, start: local(event.start), end: local(event.end) };
  }

  private listed() {
    const own = (this.mail ?? this.principal).toLowerCase();
    return [
      { id: 'AAMk-main', name: 'Calendar', isDefaultCalendar: true, canEdit: true, owner: { address: this.mainOwner ?? own } },
      ...this.calendars.map((one) => ({ id: one.id, name: one.name, isDefaultCalendar: false, canEdit: one.canEdit, owner: { address: one.owner } })),
    ];
  }

  /** The main calendar's delta: a first link for a window, then "anything changed since that link?". */
  private delta(query: URLSearchParams) {
    const since = query.get('$deltatoken');
    if (since && this.deltaExpired) return json(410, { error: { code: 'SyncStateNotFound' } });
    const link = `https://graph.microsoft.com/v1.0/me/calendarView/delta?$deltatoken=${this.version}`;
    const value = since && Number(since) !== this.version ? [{ id: 'changed' }] : [];
    return json(200, { value, '@odata.deltaLink': link });
  }

  /** Create (no `old`) or change: the stored event as Graph shows it. */
  private write(body: Record<string, any>, old: GraphEvent | undefined, calendarId?: string) {
    // the same transactionId is answered with the event it made
    const made = !old && body.transactionId ? this.transactions.get(body.transactionId) : undefined;
    if (made && this.events.has(made)) return json(201, this.events.get(made));
    const id = old?.id ?? `AAMk-${++this.seq}`;
    const next: GraphEvent = { ...(old ?? { isOrganizer: true, isCancelled: false, responseStatus: { response: 'organizer' } }), id, '@odata.etag': `W/"v${++this.seq}"` };
    if (body.subject !== undefined) next.subject = body.subject;
    if (body.body) { next.bodyPreview = body.body.content; next.body = { content: body.body.content }; }
    // stored in UTC, whatever zone the times were given in
    if (body.start) next.start = utcTime(body.start);
    if (body.end) next.end = utcTime(body.end);
    if (body.isAllDay !== undefined) next.isAllDay = body.isAllDay;
    if (body.location) next.location = { displayName: body.location.displayName };
    if (body.attendees) next.attendees = body.attendees.map((one: { emailAddress: { address: string } }) => ({ emailAddress: { address: one.emailAddress.address } }));
    if (body.isOnlineMeeting && (body.onlineMeetingProvider || this.linkWithoutProvider)) { next.isOnlineMeeting = true; next.onlineMeeting = { joinUrl: `https://teams.microsoft.com/l/meetup-join/${id}` }; }
    next.organizer ??= { emailAddress: { address: this.mail ?? this.principal } };
    this.events.set(id, next);
    if (!old && body.transactionId) this.transactions.set(body.transactionId, id);
    if (calendarId) this.home.set(id, calendarId); else if (!this.home.has(id)) this.version++;
    return json(old ? 200 : 201, next);
  }

  private view(pathname: string, query: URLSearchParams, calendarId?: string) {
    const from = Date.parse(query.get('startDateTime')!);
    const to = Date.parse(query.get('endDateTime')!);
    const offset = Number(query.get('skip') ?? 0);
    const inside = [...this.events.values()].filter((event) => {
      if (this.home.get(event.id) !== calendarId) return false;
      const start = Date.parse(`${event.start!.dateTime!.replace(/(\.\d{3})\d+/, '$1')}Z`);
      const end = Date.parse(`${event.end!.dateTime!.replace(/(\.\d{3})\d+/, '$1')}Z`);
      return end > from && start < to;
    });
    const next = new URL(`https://graph.microsoft.com${pathname}`);
    for (const [key, value] of query) next.searchParams.set(key, value);
    next.searchParams.set('skip', String(offset + this.pageSize));
    const more = offset + this.pageSize < inside.length;
    return json(200, { value: inside.slice(offset, offset + this.pageSize), ...(more ? { '@odata.nextLink': next.toString() } : {}) });
  }

  private getSchedule(body: Record<string, any>) {
    if (body.schedules.length > 20 || body.availabilityViewInterval !== 30 || body.startTime.timeZone !== 'UTC') return json(400, { error: { code: 'BadRequest' } });
    return json(200, { value: body.schedules.map((address: string) => this.schedules.get(address.toLowerCase()) ?? { scheduleId: address, scheduleItems: [] }) });
  }

  private grant(): string {
    const token = `at-${++this.access}`;
    this.validAccess = new Set([token]);
    return token;
  }

  private oauth(form: URLSearchParams) {
    this.tokenForms.push(form);
    if (form.get('grant_type') === 'authorization_code') {
      if (form.get('code') !== 'code-1' || !form.get('code_verifier')) return json(400, { error: 'invalid_grant' });
      return json(200, { access_token: this.grant(), expires_in: 3599, refresh_token: 'rt-1', scope: this.grantedScope, token_type: 'Bearer' });
    }
    if (form.get('grant_type') === 'refresh_token') {
      if (this.refreshError) return json(400, { error: this.refreshError });
      if (form.get('refresh_token') !== 'rt-1') return json(400, { error: 'invalid_grant' });
      return json(200, { access_token: this.grant(), expires_in: 3599, scope: this.grantedScope });
    }
    return json(400, { error: 'unsupported_grant_type' });
  }
}

/** A timed Graph event in Vienna wall time (stored as UTC the way Graph answers). */
export const timed = (id: string, date: string, from: string, to: string, extra: Partial<GraphEvent> = {}): GraphEvent => ({
  id, subject: id, start: { dateTime: graphTime(vienna(date, from)), timeZone: 'UTC' }, end: { dateTime: graphTime(vienna(date, to)), timeZone: 'UTC' }, ...extra,
});

export async function until(check: () => boolean, rounds = 200): Promise<void> {
  for (let i = 0; i < rounds && !check(); i++) await tick();
  if (!check()) throw new Error('the condition was not reached');
}

/** The provider with its surroundings; `clientId` null: none configured (the environment may still give one). */
export function microsoftWorld(options: { clientId?: string | null; env?: Record<string, string> } = {}) {
  const h = harness();
  const fake = new FakeMicrosoft();
  h.clock.set(vienna('2026-10-24', '09:00'));
  const settings = { profile: { timezone: VIENNA }, day: { ...DEFAULT_DAY_SETTINGS }, calendar: options.clientId === null ? {} : { microsoftClientId: options.clientId ?? CLIENT } as { microsoftClientId?: string } };
  const vault = new SecretVault({ db: h.db, clock: h.clock, host: {
    encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8'), (byte) => byte ^ 0x5a),
    decrypt: async (cipher: Uint8Array) => Buffer.from(Uint8Array.from(cipher, (byte) => byte ^ 0x5a)).toString('utf8'),
  } });
  const opened: string[] = [];
  const s = { ...(h.services as RuntimeServices), settings: { get: () => settings, update: () => settings } as unknown as RuntimeServices['settings'], secrets: vault,
    host: { openExternal: async (url: string) => { opened.push(url); } } as unknown as RuntimeServices['host'] };
  const repo = new SourcesRepo(h.db);
  const loopback = fakeLoopback();
  const connected: string[] = [];
  const deps: ProviderDeps = {
    s, repo, writer: new CalendarWriter(s, repo), rows: new SourceRows(s, repo), fetch: fake.fetch, env: options.env ?? {}, timers: h.timers, loopback: loopback.factory,
    zone: () => VIENNA, changed: () => undefined, connected: (id) => { connected.push(id); },
  };
  const provider = new MicrosoftCalendar(deps);
  /** The whole consent: open, the browser comes back with the code; the source it made. */
  const connect = async () => {
    const { authUrl } = await provider.connect('human');
    const state = new URL(authUrl).searchParams.get('state')!;
    const page = loopback.hit(`/?state=${encodeURIComponent(state)}&code=code-1&scope=x`);
    await until(() => !provider.waiting && connected.length > 0);
    return { authUrl, page, source: repo.list('human').find((one) => one.kind === 'microsoft')! as SourceRecord };
  };
  const verifierMatches = (form: URLSearchParams, challenge: string) => createHash('sha256').update(form.get('code_verifier')!).digest('base64url') === challenge;
  return { h, fake, provider, repo, vault, loopback, opened, connected, connect, verifierMatches, deps, vienna };
}
