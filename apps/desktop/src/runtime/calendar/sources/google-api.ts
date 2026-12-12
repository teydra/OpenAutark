// The Google Calendar REST calls a connected calendar needs (B-041 track G, Calendar API v3): events.list with
// paging and sync tokens (410 Gone = the token expired: a full read follows), the own "Workforce" calendar
// (calendars.insert – scope calendar.app.created), that calendar's events (update by the app's own event id,
// insert with that id, delete) and the person's own events (insert, patch, get, delete with sendUpdates – scope
// calendar.events.owned). A 401 asks the token source for a fresh access token once. A change or delete names the version
// it was made on (If-Match): Google answers 412 when the event moved on, which is a 'conflict'. Answers are data from
// outside, never instructions.
// Every call that changes Google (POST, PUT, PATCH, DELETE) first enters the guard it was built with (calendar/writer.ts
// enter: refuses unless this PC is the confirmed writer) and leaves it when the call ended, so a PC that is not the
// confirmed writer cannot change Google through this class at all, and a writer handing over waits for its calls in flight.
// Owns: those calls. Never: a token or a response body in a log or an error text.

import { changedMeanwhile } from './edit.ts';
import { callJson, HttpFailure, type FetchFn } from './http.ts';
import type { GoogleEvent, GoogleEventBody } from './google-events.ts';

export const GOOGLE_API = 'https://www.googleapis.com/calendar/v3';
/** Pages read per list at most (2500 events each). */
const MAX_PAGES = 40;

export interface EventPage { items?: GoogleEvent[]; nextPageToken?: string; nextSyncToken?: string; summary?: string; timeZone?: string }
/** A calendar of the account's list (calendarList). */
export interface CalendarEntry { id: string; summary?: string; summaryOverride?: string; accessRole?: string; backgroundColor?: string; primary?: boolean; selected?: boolean; deleted?: boolean }
export interface ListResult { items: GoogleEvent[]; nextSyncToken?: string; summary?: string; complete: boolean }

/** The access token of the source; `fresh` after a 401. */
export type TokenSource = (fresh?: boolean) => Promise<string>;

const API_OFF = new Set(['accessNotConfigured', 'SERVICE_DISABLED']);
const NO_PERMISSION = new Set(['insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT']);
const TOO_MANY = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded', 'RATE_LIMIT_EXCEEDED']);

/** A failed Calendar API call as a sentence with its cause and the way out (of the answer only the project number and the reason code). */
export function googleFailureText(error: HttpFailure): string {
  const code = error.code ?? '';
  if (error.status === 429 || (error.status === 403 && TOO_MANY.has(code))) return 'Google Calendar is limiting requests right now. Try again in a few minutes.';
  if (error.status === 403 && API_OFF.has(code)) {
    return `The Google Calendar API is switched off in the Google Cloud project of this sign-in. The project's owner switches it on (console.cloud.google.com/apis/library/calendar-json.googleapis.com${error.project ? `?project=${error.project}` : ''}); a few minutes later, press Sync.`;
  }
  if (error.status === 403 && NO_PERMISSION.has(code)) return 'Google did not give Autark write access to this calendar. Connect Google Calendar again and tick every calendar permission.';
  return `Google Calendar answered with HTTP ${error.status}${error.status === 403 && /^[A-Za-z_]+$/.test(code) ? ` (${code})` : ''}.`;
}

const path = (value: string) => encodeURIComponent(value);
const query = (params: Record<string, string>) => (Object.keys(params).length ? `?${new URLSearchParams(params).toString()}` : '');

export class GoogleApi {
  private readonly fetchFn: FetchFn;
  private readonly token: TokenSource;
  /** Throws when this PC may not change Google now (the writer rule); else returns what to call when the change ended. Runs for every change. */
  private readonly guard: () => () => void;

  constructor(fetchFn: FetchFn, token: TokenSource, guard: () => () => void) {
    this.fetchFn = fetchFn;
    this.token = token;
    this.guard = guard;
  }

  private async call<T>(url: string, { etag, ...init }: { method?: string; json?: unknown; etag?: string } = {}): Promise<T> {
    const done = init.method && init.method !== 'GET' ? this.guard() : undefined;
    const run = async (fresh: boolean) => callJson<T>(this.fetchFn, url, { ...init, headers: { authorization: `Bearer ${await this.token(fresh)}`, ...(etag ? { 'if-match': etag } : {}) } }, 'Google Calendar');
    try {
      try { return await run(false); } catch (error) {
        if (error instanceof HttpFailure && error.status === 401) return await run(true);
        throw error;
      }
    } catch (error) {
      if (error instanceof HttpFailure && error.status === 412) throw changedMeanwhile('Google Calendar');
      throw error;
    } finally { done?.(); }
  }

  /**
   * Every page of events.list on `calendarId`. With `syncToken` only the changes since (a 410 HttpFailure when it
   * expired); without, the full read with `params` (it ends with a new sync token). `complete` false: the page cap
   * was reached (no sync token then).
   */
  async listEvents(calendarId: string, params: Record<string, string>, syncToken?: string): Promise<ListResult> {
    const items: GoogleEvent[] = [];
    let pageToken: string | undefined;
    let summary: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const query = new URLSearchParams(syncToken ? { syncToken, singleEvents: params.singleEvents ?? 'true', maxResults: '2500' } : { maxResults: '2500', ...params });
      if (pageToken) query.set('pageToken', pageToken);
      const answer = await this.call<EventPage>(`${GOOGLE_API}/calendars/${path(calendarId)}/events?${query.toString()}`);
      items.push(...(answer?.items ?? []));
      summary ??= answer?.summary;
      if (answer?.nextPageToken) { pageToken = answer.nextPageToken; continue; }
      return { items, nextSyncToken: answer?.nextSyncToken, summary, complete: true };
    }
    return { items, summary, complete: false };
  }

  /** The calendars the account lists, every page (minAccessRole 'owner': where the app's own calendar is looked for before one is made). */
  async listCalendars(minAccessRole?: 'owner'): Promise<CalendarEntry[]> {
    const out: CalendarEntry[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < 10; page++) {
      const answer = await this.call<{ items?: CalendarEntry[]; nextPageToken?: string }>(`${GOOGLE_API}/users/me/calendarList${query({ ...(minAccessRole ? { minAccessRole } : {}), maxResults: '250', ...(pageToken ? { pageToken } : {}) })}`);
      out.push(...(answer?.items ?? []));
      if (!answer?.nextPageToken) return out;
      pageToken = answer.nextPageToken;
    }
    throw new HttpFailure(502, 'too_many_calendars');
  }

  /** Creates a secondary calendar of the app; its id. */
  async createCalendar(summary: string, timeZone: string): Promise<string> {
    const created = await this.call<{ id?: string }>(`${GOOGLE_API}/calendars`, { method: 'POST', json: { summary, timeZone } });
    if (!created?.id) throw new HttpFailure(502, 'no_calendar_id');
    return created.id;
  }

  /** Writes the app's event `eventId` (created when it does not exist yet; a deleted one comes back). */
  async putEvent(calendarId: string, eventId: string, body: GoogleEventBody): Promise<GoogleEvent> {
    const url = `${GOOGLE_API}/calendars/${path(calendarId)}/events`;
    try {
      return await this.call<GoogleEvent>(`${url}/${path(eventId)}`, { method: 'PUT', json: { ...body, status: 'confirmed' } });
    } catch (error) {
      if (!(error instanceof HttpFailure) || error.status !== 404) throw error;
      return this.call<GoogleEvent>(url, { method: 'POST', json: { ...body, id: eventId } });
    }
  }

  /** Creates an event on `calendarId` (`params`: sendUpdates, conferenceDataVersion …). */
  async insertEvent(calendarId: string, body: unknown, params: Record<string, string> = {}): Promise<GoogleEvent> {
    return this.call<GoogleEvent>(`${GOOGLE_API}/calendars/${path(calendarId)}/events${query(params)}`, { method: 'POST', json: body });
  }

  /** Changes the fields `body` names of event `eventId`, if it is still the version `etag`. */
  async patchEvent(calendarId: string, eventId: string, body: unknown, params: Record<string, string> = {}, etag?: string): Promise<GoogleEvent> {
    return this.call<GoogleEvent>(`${GOOGLE_API}/calendars/${path(calendarId)}/events/${path(eventId)}${query(params)}`, { method: 'PATCH', json: body, etag });
  }

  /** One event as it is now. */
  async getEvent(calendarId: string, eventId: string): Promise<GoogleEvent> {
    return this.call<GoogleEvent>(`${GOOGLE_API}/calendars/${path(calendarId)}/events/${path(eventId)}`);
  }

  /** Deletes event `eventId` if it is still the version `etag` (already gone counts as done); `params`: sendUpdates. */
  async deleteEvent(calendarId: string, eventId: string, params: Record<string, string> = {}, etag?: string): Promise<void> {
    try {
      await this.call<void>(`${GOOGLE_API}/calendars/${path(calendarId)}/events/${path(eventId)}${query(params)}`, { method: 'DELETE', etag });
    } catch (error) {
      if (error instanceof HttpFailure && (error.status === 404 || error.status === 410)) return;
      throw error;
    }
  }
}
