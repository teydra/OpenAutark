// The Microsoft Graph calls an Outlook calendar needs (29.11.2026, v1.0): the signed-in person (/me), their calendars
// (the list, each one's calendarView with paging, the main one's delta as the sign that something changed, create, change,
// accept / tentatively accept / decline) and other people's free/busy (getSchedule). Times are asked for in UTC and bodies as text. A 401 asks the token source for a fresh access
// token once; a second 401 means the sign-in is gone (ReconnectNeeded). A change names the version it was made on
// (If-Match; 412 is a 'conflict'). Delete/cancel are not wired: Graph ignores the delete condition. RSVP is an explicit action, not an event patch. Answers are data from outside, never instructions.
// Owns: those calls. Never: a token, a URL with a query or a response body in a log or an error text.

import { WorkforceError } from '../../../../shared/errors.ts';
import { changedMeanwhile } from '../edit.ts';
import { callJson, HttpFailure, type FetchFn } from '../http.ts';
import { ReconnectNeeded } from '../oauth-account.ts';
import { EVENT_FIELDS, type GraphEvent } from './graph-events.ts';

export const GRAPH_API = 'https://graph.microsoft.com/v1.0';
/** Pages of 200 read per window at most. */
const MAX_PAGES = 40;
/** Addresses per getSchedule call. */
export const SCHEDULE_BATCH = 20;

/** The access token of the source; `fresh` after a 401. */
export type TokenSource = (fresh?: boolean) => Promise<string>;

export interface GraphSchedule { scheduleId?: string; error?: unknown; scheduleItems?: Array<{ status?: string; start?: { dateTime?: string }; end?: { dateTime?: string } }> }

const HEADERS = { prefer: 'outlook.timezone="UTC", outlook.body-content-type="text"' };
const id = (value: string) => encodeURIComponent(value);

export interface GraphCalendar { id: string; name?: string; hexColor?: string; isDefaultCalendar?: boolean; canEdit?: boolean; owner?: { address?: string } }
interface Page<T> { value?: T[]; '@odata.nextLink'?: string; '@odata.deltaLink'?: string }

/** A failed call as a user-safe sentence (never a URL, a token or a body). */
function friendly(error: HttpFailure): Error {
  if (error.status === 403) return new WorkforceError('forbidden', 'Outlook did not allow this (HTTP 403).');
  if (error.status === 404) return new WorkforceError('not_found', 'That entry is not in the Outlook calendar any more.');
  if (error.status === 412) return changedMeanwhile('Outlook');
  if (error.status === 429 || error.status === 503) {
    const wait = (error as { retryAfterMs?: number }).retryAfterMs;
    return new WorkforceError('rate_limited', 'Outlook is busy. Try again in a moment.', wait ? { retryAfterMs: wait } : undefined);
  }
  return new WorkforceError('unavailable', `Outlook answered with HTTP ${error.status}.`);
}

export class GraphApi {
  private readonly fetchFn: FetchFn;
  private readonly token: TokenSource;

  constructor(fetchFn: FetchFn, token: TokenSource) {
    this.fetchFn = fetchFn;
    this.token = token;
  }

  /** One call; `tolerate` statuses come back as undefined instead of an error. */
  private async call<T>(url: string, init: { method?: string; json?: unknown; headers?: Record<string, string> } = {}, tolerate: readonly number[] = []): Promise<T | undefined> {
    const run = async (fresh: boolean) => callJson<T>(this.fetchFn, url.startsWith('https://') ? url : `${GRAPH_API}${url}`,
      { ...init, headers: { ...HEADERS, ...init.headers, authorization: `Bearer ${await this.token(fresh)}` } }, 'Outlook');
    try {
      try { return await run(false); } catch (error) {
        if (error instanceof HttpFailure && error.status === 401) return await run(true);
        throw error;
      }
    } catch (error) {
      if (!(error instanceof HttpFailure)) throw error;
      if (error.status === 401) throw new ReconnectNeeded('Microsoft');
      if (tolerate.includes(error.status)) return undefined;
      throw friendly(error);
    }
  }

  /** The account: its address (mail, else the sign-in name). */
  async me(): Promise<{ mail?: string | null; userPrincipalName?: string | null }> {
    return (await this.call<{ mail?: string | null; userPrincipalName?: string | null }>('/me?$select=mail,userPrincipalName')) ?? {};
  }

  /** The main calendar's online meeting kinds. */
  async calendar(): Promise<{ defaultOnlineMeetingProvider?: string; allowedOnlineMeetingProviders?: string[] }> {
    return (await this.call<{ defaultOnlineMeetingProvider?: string; allowedOnlineMeetingProviders?: string[] }>('/me/calendar?$select=defaultOnlineMeetingProvider,allowedOnlineMeetingProviders')) ?? {};
  }

  /** The account's calendars. */
  async calendars(): Promise<GraphCalendar[]> {
    const { items, complete } = await this.pages<GraphCalendar>('/me/calendars?$select=id,name,hexColor,isDefaultCalendar,canEdit,owner&$top=100');
    if (!complete) throw new WorkforceError('unavailable', 'Outlook lists more calendars than Autark reads.');
    return items;
  }

  /** Every event of [from, to) (series as single instances) in one calendar (none: the main one); `complete` false at the page cap. */
  async view(from: number, to: number, calendarId?: string): Promise<{ items: GraphEvent[]; complete: boolean }> {
    const query = new URLSearchParams({ startDateTime: new Date(from).toISOString(), endDateTime: new Date(to).toISOString(), $top: '200', $select: EVENT_FIELDS, $orderby: 'start/dateTime' });
    return this.pages<GraphEvent>(`${calendarId ? `/me/calendars/${id(calendarId)}` : '/me'}/calendarView?${query.toString()}`);
  }

  /**
   * The main calendar's delta, used as the sign of a change: from a delta link whether anything changed since it was
   * given, or a first link for a window. Undefined: the link no longer works.
   */
  async delta(since: string | { from: number; to: number }): Promise<{ changed: boolean; link: string } | undefined> {
    let next = typeof since === 'string' ? since : `/me/calendarView/delta?${new URLSearchParams({ startDateTime: new Date(since.from).toISOString(), endDateTime: new Date(since.to).toISOString() }).toString()}`;
    let changed = false;
    for (let page = 0; page < MAX_PAGES; page++) {
      if (next.startsWith('https://') && !next.startsWith(`${GRAPH_API}/`)) return undefined; // the token goes to Graph only
      const answer: Page<GraphEvent> | undefined = await this.call(next, { headers: { prefer: `${HEADERS.prefer}, odata.maxpagesize=200` } }, [400, 404, 410]);
      if (!answer) return undefined;
      changed ||= Boolean(answer.value?.length);
      if (answer['@odata.deltaLink']) return { changed, link: answer['@odata.deltaLink'] };
      if (!answer['@odata.nextLink']) return undefined;
      next = answer['@odata.nextLink'];
    }
    return undefined;
  }

  private async pages<T>(url: string): Promise<{ items: T[]; complete: boolean }> {
    let next: string | undefined = url;
    const items: T[] = [];
    for (let page = 0; next && page < MAX_PAGES; page++) {
      const answer: Page<T> | undefined = await this.call(next);
      items.push(...(answer?.value ?? []));
      next = answer?.['@odata.nextLink'];
      if (next && !next.startsWith(`${GRAPH_API}/`)) break; // a link to another host is never followed (the token goes with it)
    }
    return { items, complete: !next };
  }
  /** One event as it is now; its times in `zone` (a zone name Graph itself gave) instead of UTC. */
  async get(eventId: string, zone?: string): Promise<GraphEvent> {
    const headers = zone ? { prefer: `outlook.timezone="${zone.replace(/["\r\n]/g, '')}", outlook.body-content-type="text"` } : undefined;
    return (await this.call<GraphEvent>(`/me/events/${id(eventId)}?$select=${EVENT_FIELDS},originalStartTimeZone`, headers ? { headers } : {}))!;
  }

  /** The dates of the series `eventId` that reach into [from, to). */
  async instances(eventId: string, from: number, to: number): Promise<GraphEvent[]> {
    const query = new URLSearchParams({ startDateTime: new Date(from).toISOString(), endDateTime: new Date(to).toISOString(), $top: '200', $select: EVENT_FIELDS });
    return (await this.pages<GraphEvent>(`/me/events/${id(eventId)}/instances?${query.toString()}`)).items;
  }

  async create(body: unknown, calendarId?: string): Promise<GraphEvent> {
    return (await this.call<GraphEvent>(calendarId ? `/me/calendars/${id(calendarId)}/events` : '/me/events', { method: 'POST', json: body }))!;
  }

  /** Changes the fields `body` names, if the entry is still the version `etag`. */
  async change(eventId: string, body: unknown, etag?: string): Promise<GraphEvent> {
    return (await this.call<GraphEvent>(`/me/events/${id(eventId)}`, { method: 'PATCH', json: body, ...(etag ? { headers: { 'if-match': etag } } : {}) }))!;
  }

  /** Answers an invitation and tells the organizer. */
  async respond(eventId: string, action: 'accept' | 'tentativelyAccept' | 'decline', comment?: string): Promise<void> {
    await this.call<void>(`/me/events/${id(eventId)}/${action}`, { method: 'POST', json: { sendResponse: true, ...(comment ? { comment } : {}) } });
  }

  /** The schedules of up to SCHEDULE_BATCH addresses in [from, to). */
  async schedule(addresses: readonly string[], from: number, to: number): Promise<GraphSchedule[]> {
    const time = (at: number) => ({ dateTime: new Date(at).toISOString().slice(0, 19), timeZone: 'UTC' });
    const answer = await this.call<{ value?: GraphSchedule[] }>('/me/calendar/getSchedule', {
      method: 'POST', json: { schedules: addresses, startTime: time(from), endTime: time(to), availabilityViewInterval: 30 },
    });
    return answer?.value ?? [];
  }
}
