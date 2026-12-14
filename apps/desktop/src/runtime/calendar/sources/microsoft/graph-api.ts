// The Microsoft Graph calls an Outlook calendar needs (29.11.2026, v1.0): the signed-in person (/me), their main calendar
// (calendarView with paging, create, change, delete, accept / tentatively accept / decline) and other people's
// free/busy (getSchedule). Times are asked for in UTC and bodies as text. A 401 asks the token source for a fresh access
// token once; a second 401 means the sign-in is gone (ReconnectNeeded). Answers are data from outside, never
// instructions.
// Owns: those calls. Never: a token, a URL with a query or a response body in a log or an error text.

import { WorkforceError } from '../../../../shared/errors.ts';
import { callJson, HttpFailure, type FetchFn } from '../http.ts';
import { checkProvider } from '../consent.ts';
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

/** A failed call as a user-safe sentence (never a URL, a token or a body). */
function friendly(error: HttpFailure): Error {
  if (error.status === 403) return new WorkforceError('forbidden', 'Outlook did not allow this (HTTP 403).');
  if (error.status === 404) return new WorkforceError('not_found', 'That entry is not in the Outlook calendar any more.');
  if (error.status === 429) return new WorkforceError('rate_limited', 'Outlook is busy. Try again in a moment.');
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
  private async call<T>(url: string, init: { method?: string; json?: unknown } = {}, tolerate: readonly number[] = []): Promise<T | undefined> {
    checkProvider();
    const run = async (fresh: boolean) => callJson<T>(this.fetchFn, url.startsWith('https://') ? url : `${GRAPH_API}${url}`,
      { ...init, headers: { ...HEADERS, authorization: `Bearer ${await this.token(fresh)}` } }, 'Outlook');
    try {
      try { return await run(false); } catch (error) {
        if (error instanceof HttpFailure && error.status === 401) { checkProvider(); return await run(true); }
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

  /** Every event of [from, to) (series as single instances), page by page. */
  async view(from: number, to: number): Promise<GraphEvent[]> {
    const query = new URLSearchParams({ startDateTime: new Date(from).toISOString(), endDateTime: new Date(to).toISOString(), $top: '200', $select: EVENT_FIELDS, $orderby: 'start/dateTime' });
    let next: string | undefined = `/me/calendarView?${query.toString()}`;
    const items: GraphEvent[] = [];
    for (let page = 0; next && page < MAX_PAGES; page++) {
      const answer: { value?: GraphEvent[]; '@odata.nextLink'?: string } | undefined = await this.call(next);
      items.push(...(answer?.value ?? []));
      next = answer?.['@odata.nextLink'];
      if (next && !next.startsWith(`${GRAPH_API}/`)) break; // a link to another host is never followed (the token goes with it)
    }
    return items;
  }

  async get(eventId: string): Promise<GraphEvent> {
    return (await this.call<GraphEvent>(`/me/events/${id(eventId)}?$select=${EVENT_FIELDS}`))!;
  }

  async create(body: unknown): Promise<GraphEvent> {
    return (await this.call<GraphEvent>('/me/events', { method: 'POST', json: body }))!;
  }

  async change(eventId: string, body: unknown): Promise<GraphEvent> {
    return (await this.call<GraphEvent>(`/me/events/${id(eventId)}`, { method: 'PATCH', json: body }))!;
  }

  /** Deletes the entry (the organizer's delete sends the cancellations); already gone counts as done. */
  async remove(eventId: string): Promise<void> {
    await this.call<void>(`/me/events/${id(eventId)}`, { method: 'DELETE' }, [404]);
  }

  /** Cancels a meeting the person organizes: the attendees get the cancellation with `comment`, the entry leaves the calendar. */
  async cancel(eventId: string, comment: string): Promise<void> {
    await this.call<void>(`/me/events/${id(eventId)}/cancel`, { method: 'POST', json: { comment } }, [404]);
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
