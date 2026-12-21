// The Google Calendar REST calls a connected calendar needs (B-041 track G, Calendar API v3): events.list with
// paging and sync tokens (410 Gone = the token expired: a full read follows), the own "Workforce" calendar
// (calendars.insert and calendars.get – scope calendar.app.created; never calendarList, which needs a scope Autark does not
// ask for), that calendar's events (update by the app's own event id,
// insert with that id, delete) and the person's own events (insert, patch, get, delete with sendUpdates – scope
// calendar.events.owned). A 401 asks the token source for a fresh access token once. Answers are data from
// outside, never instructions.
// Every call that changes Google (POST, PUT, PATCH, DELETE) first enters the guard it was built with (calendar/writer.ts
// enter: refuses unless this PC is the confirmed writer) and leaves it when the call ended, so a PC that is not the
// confirmed writer cannot change Google through this class at all, and a writer handing over waits for its calls in flight.
// Owns: those calls. Never: a token or a response body in a log or an error text.

import { callJson, HttpFailure, type FetchFn } from './http.ts';
import type { GoogleEvent, GoogleEventBody } from './google-events.ts';

export const GOOGLE_API = 'https://www.googleapis.com/calendar/v3';
/** Pages read per list at most (2500 events each). */
const MAX_PAGES = 40;

export interface EventPage { items?: GoogleEvent[]; nextPageToken?: string; nextSyncToken?: string; summary?: string; timeZone?: string }
export interface ListResult { items: GoogleEvent[]; nextSyncToken?: string; summary?: string; complete: boolean }

/** Dispatch synchronously after the last grant check, including a fresh attempt after a 401. */
export type TokenSource = <T>(fresh: boolean, send: (token: string) => Promise<T>) => Promise<T>;

const API_OFF = new Set(['accessNotConfigured', 'SERVICE_DISABLED']);
const NO_PERMISSION = new Set(['insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT']);
const TOO_MANY = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded', 'RATE_LIMIT_EXCEEDED']);

/**
 * A failed Calendar API call as a sentence with its cause and the way out (of the answer only the project number and the reason
 * code). `allGranted`: the person granted every scope Autark asks for – a missing permission is then Autark's fault, and
 * connecting again would not help.
 */
export function googleFailureText(error: HttpFailure, allGranted = false): string {
  const code = error.code ?? '';
  if (error.status === 429 || (error.status === 403 && TOO_MANY.has(code))) return 'Google Calendar is limiting requests right now. Try again in a few minutes.';
  if (error.status === 403 && API_OFF.has(code)) {
    return `The Google Calendar API is switched off in the Google Cloud project of this sign-in. The project's owner switches it on (console.cloud.google.com/apis/library/calendar-json.googleapis.com${error.project ? `?project=${error.project}` : ''}); a few minutes later, press Sync.`;
  }
  if (error.status === 403 && NO_PERMISSION.has(code)) {
    return allGranted
      ? 'Google refused a calendar call for lack of permission although Autark holds every permission it asks for, so connecting again does not help: this is a fault in Autark.'
      : 'Google did not give Autark write access to this calendar. Connect Google Calendar again and tick every calendar permission.';
  }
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

  private async call<T>(url: string, init: { method?: string; json?: unknown } = {}): Promise<T> {
    const done = init.method && init.method !== 'GET' ? this.guard() : undefined;
    const run = (fresh: boolean) => this.token(fresh, (token) =>
      callJson<T>(this.fetchFn, url, { ...init, headers: { authorization: `Bearer ${token}` } }, 'Google Calendar'));
    try { return await run(false); } catch (error) {
      if (error instanceof HttpFailure && error.status === 401) return await run(true);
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

  /**
   * Whether the calendar `calendarId` exists and this app may still use it (calendars.get – calendar.app.created covers the
   * calendars the app made). Never the account's calendar list: calendarList.list needs a calendar or calendarlist scope that
   * Autark does not ask for, so it always answers 403 insufficientPermissions.
   */
  async calendarExists(calendarId: string): Promise<boolean> {
    try {
      await this.call<{ id?: string }>(`${GOOGLE_API}/calendars/${path(calendarId)}`);
      return true;
    } catch (error) {
      if (!(error instanceof HttpFailure)) throw error;
      if (error.status === 404 || error.status === 410) return false;
      // Made by another OAuth client, or no longer this app's: Google words that refusal in more than one way, and each means
      // "not usable here" (a calendar of its own is made). A limit or a switched-off API is passing, and no calendar is made then.
      if (error.status === 403 && !TOO_MANY.has(error.code ?? '') && !API_OFF.has(error.code ?? '')) return false;
      throw error;
    }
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

  /** Changes the fields `body` names of event `eventId`. */
  async patchEvent(calendarId: string, eventId: string, body: unknown, params: Record<string, string> = {}): Promise<GoogleEvent> {
    return this.call<GoogleEvent>(`${GOOGLE_API}/calendars/${path(calendarId)}/events/${path(eventId)}${query(params)}`, { method: 'PATCH', json: body });
  }

  /** One event as it is now. */
  async getEvent(calendarId: string, eventId: string): Promise<GoogleEvent> {
    return this.call<GoogleEvent>(`${GOOGLE_API}/calendars/${path(calendarId)}/events/${path(eventId)}`);
  }

  /** Deletes event `eventId` (already gone counts as done); `params`: sendUpdates. */
  async deleteEvent(calendarId: string, eventId: string, params: Record<string, string> = {}): Promise<void> {
    try {
      await this.call<void>(`${GOOGLE_API}/calendars/${path(calendarId)}/events/${path(eventId)}${query(params)}`, { method: 'DELETE' });
    } catch (error) {
      if (error instanceof HttpFailure && (error.status === 404 || error.status === 410)) return;
      throw error;
    }
  }
}
