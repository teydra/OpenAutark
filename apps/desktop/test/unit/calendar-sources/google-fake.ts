// A fake Google (B-041 track G tests): the OAuth token endpoint (code + PKCE verifier → tokens, refresh, revoke,
// invalid_grant on demand) and Calendar API v3 – the person's primary calendar with paging, sync tokens (each change
// gets a sequence number; a token reads the changes after it; `expireTokens` answers 410), secondary calendars the
// app creates (calendars.get answers them; calendarList answers 403 insufficientPermissions unless a list scope was
// granted, as Google does – calendar.app.created does not cover it), and their events (PUT by id: 404 unless it exists; POST with an id: 409 when it exists; DELETE: 410
// when gone; privateExtendedProperty and time filters on list). Every call is recorded; the bearer must be current.
// Owns: fixtures only. Never imported by src/.

import type { FetchFn } from '../../../src/runtime/calendar/sources/http.ts';
import type { GoogleEvent } from '../../../src/runtime/calendar/sources/google-events.ts';
import { answer, type FetchCall } from './fixture.ts';

const json = (status: number, body: unknown) => answer(status, body === undefined ? '' : JSON.stringify(body), { 'content-type': 'application/json' });

export const BOTH_SCOPES = 'https://www.googleapis.com/auth/calendar.app.created https://www.googleapis.com/auth/calendar.events.readonly';
export const ALL_SCOPES = `${BOTH_SCOPES} https://www.googleapis.com/auth/calendar.events.owned openid`;
export const MEET_LINK = 'https://meet.google.com/abc-defg-hij';
/** The scopes Google lets read the account's calendar list (calendarList.list); Autark asks for none of them. */
const LIST_SCOPES = new Set(['calendar', 'calendar.readonly', 'calendar.calendarlist', 'calendar.calendarlist.readonly'].map((scope) => `https://www.googleapis.com/auth/${scope}`));

export class FakeGoogle {
  calls: FetchCall[] = [];
  tokenForms: URLSearchParams[] = [];
  /** The person's main calendar: current events and the change log. */
  primary = new Map<string, GoogleEvent>();
  private log: Array<{ seq: number; id: string }> = [];
  private seq = 0;
  calendars = new Map<string, Map<string, GoogleEvent>>();
  /** The title of each app calendar by id (what calendarList answers). */
  titles = new Map<string, string>();
  /** The next calendar insert is made in Google but its answer is lost (the connection drops). */
  loseCreateAnswer = false;
  /** The next calendar insert is refused with this answer; nothing is made. */
  refuseCreate?: { status: number; reason: string };
  /** calendars.get answers these for a calendar id instead (made by another OAuth client, a rate limit). */
  getAnswer = new Map<string, { status: number; reason: string }>();
  pageSize = 2;
  private calendarSeq = 0;
  expireTokens = false;
  /** The Calendar API answers 503 (the token endpoint still works). */
  down = false;
  refreshError?: string;
  grantedScope = ALL_SCOPES;
  private created = 0;
  summary = 'robin@example.com';
  /** Google's stable id of the account (`sub` of the ID token the token call returns for the openid scope). */
  sub = '110169484474386276334';
  private access = 0;
  validAccess = new Set<string>();
  revoked: string[] = [];
  /** The revoke endpoint cannot be reached (offline, a server error): a removal is then not confirmed. */
  revokeFails = false;

  /** Adds or changes an event of the main calendar (a new change in the log). */
  put(event: GoogleEvent): void {
    this.primary.set(event.id, { etag: `"e${++this.seq}"`, status: 'confirmed', ...event });
    this.log.push({ seq: this.seq, id: event.id });
  }

  /** Cancels an event – a series' instances with it (the change log names the series only, as a sync may). */
  cancel(id: string): void {
    const event = this.primary.get(id);
    this.primary.set(id, { ...(event ?? { id }), status: 'cancelled' });
    for (const [key, instance] of this.primary) if (instance.recurringEventId === id) this.primary.set(key, { ...instance, status: 'cancelled' });
    this.log.push({ seq: ++this.seq, id });
  }

  /** The events of the app's calendars that are not deleted. */
  mirrors(): GoogleEvent[] {
    return [...this.calendars.values()].flatMap((events) => [...events.values()]).filter((event) => event.status !== 'cancelled');
  }

  /** API calls with their method and path only (no hosts, no queries). */
  apiCalls(): string[] {
    return this.calls.filter((call) => call.url.startsWith('https://www.googleapis.com/')).map((call) => `${call.method} ${new URL(call.url).pathname.replace('/calendar/v3', '')}`);
  }

  fetch: FetchFn = async (url, init) => {
    this.calls.push({ method: init.method, url, headers: init.headers, body: init.body });
    const target = new URL(url);
    if (target.host === 'oauth2.googleapis.com') return this.oauth(target.pathname, new URLSearchParams(init.body ?? ''));
    if (target.host !== 'www.googleapis.com') return json(404, {});
    if (this.down) return json(503, { error: { errors: [{ reason: 'backendError' }] } });
    if (!this.validAccess.has((init.headers.authorization ?? '').replace(/^Bearer /, ''))) return json(401, { error: { status: 'UNAUTHENTICATED' } });
    const path = target.pathname.replace('/calendar/v3', '').split('/').map(decodeURIComponent);
    const body = init.body ? JSON.parse(init.body) as GoogleEvent : undefined;
    if (path[1] === 'users' && path[2] === 'me' && path[3] === 'calendarList' && init.method === 'GET') {
      if (!this.grantedScope.split(' ').some((scope) => LIST_SCOPES.has(scope))) return json(403, { error: { errors: [{ reason: 'insufficientPermissions' }] } }); // as Google: calendar.app.created does not cover it
      return json(200, { items: [{ id: 'robin@example.com', summary: 'robin@example.com', accessRole: 'owner', primary: true }, ...[...this.calendars.keys()].map((id) => ({ id, summary: this.titles.get(id), accessRole: 'owner' }))] });
    }
    if (path[1] === 'calendars' && path.length === 3 && init.method === 'GET') {
      const answer = this.getAnswer.get(path[2]);
      if (answer) return json(answer.status, { error: { errors: [{ reason: answer.reason }] } });
      return this.calendars.has(path[2]) ? json(200, { id: path[2], summary: this.titles.get(path[2]) }) : json(404, { error: { errors: [{ reason: 'notFound' }] } });
    }
    if (path[1] === 'calendars' && path.length === 2 && init.method === 'POST') {
      const refused = this.refuseCreate;
      if (refused) { this.refuseCreate = undefined; return json(refused.status, { error: { errors: [{ reason: refused.reason }] } }); }
      const id = `wf-cal-${++this.calendarSeq}@group.calendar.google.com`;
      this.calendars.set(id, new Map());
      this.titles.set(id, (body as unknown as { summary: string }).summary);
      if (this.loseCreateAnswer) { this.loseCreateAnswer = false; throw new Error('connection lost'); }
      return json(200, { id, summary: (body as unknown as { summary: string }).summary });
    }
    const calendarId = path[2];
    if (path[3] !== 'events') return json(404, {});
    if (calendarId === 'primary') return path[4] || init.method !== 'GET' ? this.writePrimary(init.method, path[4], target.searchParams, body) : this.listPrimary(target.searchParams);
    const events = this.calendars.get(calendarId);
    if (!events) return json(404, { error: { errors: [{ reason: 'notFound' }] } });
    const eventId = path[4];
    if (init.method === 'GET') {
      const pc = target.searchParams.get('privateExtendedProperty')?.split('=')[1];
      const from = Date.parse(target.searchParams.get('timeMin') ?? '1970-01-01T00:00:00Z');
      const to = Date.parse(target.searchParams.get('timeMax') ?? '2100-01-01T00:00:00Z');
      const items = [...events.values()].filter((event) => event.status !== 'cancelled' && (!pc || event.extendedProperties?.private?.pcId === pc)
        && Date.parse(event.end!.dateTime ?? `${event.end!.date}T00:00:00Z`) > from && Date.parse(event.start!.dateTime ?? `${event.start!.date}T00:00:00Z`) < to);
      return json(200, { items });
    }
    if (init.method === 'PUT') {
      if (!events.has(eventId)) return json(404, { error: { errors: [{ reason: 'notFound' }] } });
      events.set(eventId, { ...body!, id: eventId });
      return json(200, events.get(eventId));
    }
    if (init.method === 'POST') {
      if (events.has(body!.id)) return json(409, { error: { errors: [{ reason: 'duplicate' }] } });
      events.set(body!.id, { ...body!, status: 'confirmed' });
      return json(200, events.get(body!.id));
    }
    if (init.method === 'DELETE') {
      const event = events.get(eventId);
      if (!event || event.status === 'cancelled') return json(410, { error: { errors: [{ reason: 'deleted' }] } });
      events.set(eventId, { ...event, status: 'cancelled' });
      return answer(204, '');
    }
    return json(405, {});
  };

  /** The person's own events: insert (with a Meet link on a conference request), get, patch (attendees replace the list), delete. */
  private writePrimary(method: string, id: string | undefined, query: URLSearchParams, body?: GoogleEvent) {
    const me = { email: 'robin@example.com', self: true };
    const conference = (event: GoogleEvent, request: unknown): GoogleEvent => (request
      ? { ...event, hangoutLink: MEET_LINK, conferenceData: { entryPoints: [{ entryPointType: 'video', uri: MEET_LINK }, { entryPointType: 'phone', uri: 'tel:+4312345' }] } } : event);
    if (method === 'POST' && !id) {
      const attendees = body!.attendees?.length ? [{ ...me, responseStatus: 'accepted' }, ...body!.attendees.map((attendee) => ({ ...attendee, responseStatus: 'needsAction' }))] : undefined;
      const { conferenceData, ...rest } = body! as GoogleEvent & { conferenceData?: { createRequest?: unknown } };
      const event = conference({ ...rest, id: `new-${++this.created}`, organizer: me, creator: me, ...(attendees ? { attendees } : {}) }, query.get('conferenceDataVersion') === '1' && conferenceData?.createRequest);
      this.put(event);
      return json(200, this.primary.get(event.id));
    }
    const event = id ? this.primary.get(id) : undefined;
    if (!event || event.status === 'cancelled') return json(method === 'DELETE' ? 410 : 404, { error: { errors: [{ reason: 'notFound' }] } });
    if (method === 'GET') return json(200, event);
    if (method === 'DELETE') { this.cancel(id!); return answer(204, ''); }
    if (method === 'PATCH') {
      const { conferenceData, ...rest } = body! as GoogleEvent & { conferenceData?: { createRequest?: unknown } };
      const { etag: _old, ...current } = event;
      this.put(conference({ ...current, ...rest }, query.get('conferenceDataVersion') === '1' && conferenceData?.createRequest));
      return json(200, this.primary.get(id!));
    }
    return json(405, {});
  }

  /** An ID token as Google's token endpoint returns it (header.payload.signature; only the payload is read). */
  private idToken(audience: string): string {
    const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    return `${part({ alg: 'RS256' })}.${part({ iss: 'https://accounts.google.com', aud: audience, sub: this.sub })}.sig`;
  }

  private grant(): string {
    const token = `at-${++this.access}`;
    this.validAccess = new Set([token]);
    return token;
  }

  private oauth(path: string, form: URLSearchParams) {
    this.tokenForms.push(form);
    if (path === '/revoke') { if (this.revokeFails) return json(503, {}); this.revoked.push(form.get('token') ?? ''); return json(200, {}); }
    if (form.get('grant_type') === 'authorization_code') {
      if (form.get('code') !== 'code-1' || !form.get('code_verifier')) return json(400, { error: 'invalid_grant' });
      return json(200, { access_token: this.grant(), expires_in: 3599, refresh_token: 'rt-1', scope: this.grantedScope, token_type: 'Bearer', ...(this.grantedScope.split(' ').includes('openid') ? { id_token: this.idToken(form.get('client_id') ?? '') } : {}) });
    }
    if (form.get('grant_type') === 'refresh_token') {
      if (this.refreshError) return json(400, { error: this.refreshError, error_description: 'Token has been expired or revoked.' });
      if (form.get('refresh_token') !== 'rt-1') return json(400, { error: 'invalid_grant' });
      return json(200, { access_token: this.grant(), expires_in: 3599, scope: this.grantedScope });
    }
    return json(400, { error: 'unsupported_grant_type' });
  }

  private listPrimary(query: URLSearchParams) {
    const offset = Number(query.get('pageToken') ?? 0);
    const token = query.get('syncToken');
    let items: GoogleEvent[];
    if (token) {
      if (this.expireTokens) return json(410, { error: { errors: [{ reason: 'fullSyncRequired' }] } });
      const after = Number(token.replace('st-', ''));
      const ids = [...new Set(this.log.filter((entry) => entry.seq > after).map((entry) => entry.id))];
      items = ids.map((id) => this.primary.get(id)!);
    } else {
      const from = Date.parse(query.get('timeMin') ?? '1970-01-01T00:00:00Z');
      items = [...this.primary.values()].filter((event) => event.status !== 'cancelled' && Date.parse(event.end!.dateTime ?? `${event.end!.date}T00:00:00Z`) > from);
    }
    const page = items.slice(offset, offset + this.pageSize);
    const more = offset + this.pageSize < items.length;
    return json(200, { summary: this.summary, items: page, ...(more ? { nextPageToken: String(offset + this.pageSize) } : { nextSyncToken: `st-${this.seq}` }) });
  }
}
