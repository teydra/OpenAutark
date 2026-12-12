// The one door through which AI agents read and write a person's Google Calendar: Google's Calendar MCP server, under the
// agents' own OAuth client (google-agent-grant.ts). Google's Workspace AI tools rule (binding 1 Feb 2027) asks for that
// path; the app's REST sync stays the person's own view (sources/google.ts). Nothing here reads that cache or calls that
// client, and no answer here falls back to it. Every answer carries `origin` 'google-calendar:<connectionId>', so what
// is kept of it can expire and be deleted by where it came from. Each read or write names the turn it is for, and passes
// the person's consent first (consent.ts): nothing is sent without it. Google allows the project 5,000 requests a day (its
// day ends at midnight in Los Angeles, failed requests count): each request of this installation is counted, the log
// warns at 80 %, and a used-up day answers one line that says until when.
// Owns: the MCP sessions, the calls, the day's count. Never: deletes an event (the server has no such tool), keeps
// events, or logs a token or an event.

import { WorkforceError } from '../../shared/errors.ts';
import { addDays, wallOf, wallTime } from '../../shared/text/when.ts';
import { connectMcp } from '../apps/client/index.ts';
import { McpAuthRequired, McpProtocolError, McpTransportError, type McpCallResult, type McpConnection } from '../apps/types.ts';
import { fullDateTime, profileZone } from '../context/time.ts';
import { KvRepo } from '../store/kv.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { followCalendarConsent, requireCalendarConsent, type AgentTurn, type ConsentServices, type ProviderRule } from './consent.ts';
import { AgentGrants, NOT_SIGNED_IN, type GrantOptions, type GrantServices } from './google-agent-grant.ts';
import { localTime, type McpEvent } from './google-mcp-events.ts';

export const CALENDAR_MCP_URL = 'https://calendarmcp.googleapis.com/mcp/v1self';
export const DAY_LIMIT = 5_000;
export const DAY_WARNING = 4_000;
const QUOTA_ZONE = 'America/Los_Angeles';
const QUOTA = 'calendar-agent-quota';
const PAGE = 250;
const MAX_PAGES = 4;

export const originOf = (connectionId: string): string => `google-calendar:${connectionId}`;

declare module '../contracts.ts' {
  interface RuntimeServices {
    /** The agents' door to Google Calendar; missing = not wired (fakes). */
    calendarAgents?: GoogleAgentDoor;
  }
}

/** An answer of the door: what Google said and where it came from. */
export type FromGoogle<T> = T & { origin: string };

export interface EventFields {
  summary?: string;
  description?: string;
  location?: string;
  /** With endTime: local wall time in `timeZone` (google-mcp-events.ts localTime); all day: end = the day after the last. */
  startTime?: string;
  endTime?: string;
  allDay?: boolean;
  timeZone?: string;
  addGoogleMeetUrl?: boolean;
}

interface Day { day: string; count: number; out?: boolean; warned?: boolean }
export interface DoorStatus { configured: boolean; signedIn: string[]; requestsToday: number; limit: number; pausedUntil?: string; error?: string }

export type DoorServices = GrantServices & ConsentServices;
export type DoorOptions = GrantOptions & { rules?: readonly ProviderRule[] };

export class GoogleAgentDoor {
  readonly grants: AgentGrants;
  private readonly s: DoorServices;
  private readonly options: DoorOptions;
  private readonly kv: KvRepo;
  private readonly sessions = new Map<string, Promise<McpConnection>>();
  /** When Google last said "too many this minute". */
  private busyAt = -Infinity;
  private off?: () => void;
  private offConsent?: () => void;

  constructor(s: DoorServices, options: DoorOptions = {}) {
    this.s = s;
    this.options = options;
    this.kv = new KvRepo(s.db);
    this.grants = new AgentGrants(s, options);
  }

  start(): void {
    this.off = this.s.bus.on('source-disconnected', ({ connectionId }) => this.end(connectionId));
    this.grants.start();
    this.offConsent = followCalendarConsent(this.s);
  }

  stop(): void {
    this.off?.();
    this.offConsent?.();
    this.grants.stop();
    for (const id of [...this.sessions.keys()]) this.end(id);
  }

  signedIn(sourceId: string): boolean { return this.grants.signedIn(sourceId); }

  connect(sourceId: string): Promise<{ authUrl: string }> { return this.grants.connect(sourceId); }

  status(sourceIds: readonly string[]): DoorStatus {
    const day = this.today();
    return {
      configured: Boolean(this.grants.clientId()), signedIn: sourceIds.filter((id) => this.signedIn(id)), requestsToday: day.count, limit: DAY_LIMIT,
      ...(this.spent(day) ? { pausedUntil: new Date(this.dayEnd(day)).toISOString() } : {}),
      ...(this.grants.lastError ? { error: this.grants.lastError } : {}),
    };
  }

  async calendars(turn: AgentTurn, sourceId: string, signal?: AbortSignal): Promise<FromGoogle<{ calendars: Array<{ id: string; summary: string; timeZone?: string }> }>> {
    const calendars: Array<{ id: string; summary: string; timeZone?: string }> = [];
    let pageToken: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const data = await this.call(turn, sourceId, 'list_calendars', { pageSize: PAGE, ...(pageToken ? { pageToken } : {}) }, signal);
      calendars.push(...((data.calendars ?? []) as typeof calendars));
      pageToken = data.nextPageToken as string | undefined;
      if (!pageToken) break;
    }
    return { origin: originOf(sourceId), calendars };
  }

  /** The events of [from, to) in the person's main calendar (or `calendarId`), recurring ones one by one. */
  async events(turn: AgentTurn, sourceId: string, range: { from: number; to: number; zone: string; calendarId?: string }, signal?: AbortSignal): Promise<FromGoogle<{ events: McpEvent[]; more: boolean }>> {
    const events: McpEvent[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const data = await this.call(turn, sourceId, 'list_events', {
        ...(range.calendarId ? { calendarId: range.calendarId } : {}), startTime: localTime(range.from, range.zone), endTime: localTime(range.to, range.zone), timeZone: range.zone,
        orderBy: 'startTime', pageSize: PAGE, ...(pageToken ? { pageToken } : {}),
      }, signal);
      events.push(...((data.events ?? []) as McpEvent[]));
      pageToken = data.nextPageToken as string | undefined;
      if (!pageToken) break;
    }
    return { origin: originOf(sourceId), events, more: Boolean(pageToken) };
  }

  async event(turn: AgentTurn, sourceId: string, eventId: string, signal?: AbortSignal): Promise<FromGoogle<{ event: McpEvent }>> {
    return this.one(sourceId, await this.call(turn, sourceId, 'get_event', { eventId }, signal));
  }

  async create(turn: AgentTurn, sourceId: string, fields: EventFields & { summary: string; startTime: string; endTime: string; attendees?: string[]; calendarId?: string }, signal?: AbortSignal): Promise<FromGoogle<{ event: McpEvent }>> {
    const { attendees, ...rest } = fields;
    return this.one(sourceId, await this.call(turn, sourceId, 'create_event', { ...rest, ...(attendees?.length ? { attendees: attendees.map((email) => ({ email })) } : {}) }, signal, true));
  }

  /** Changes only what `fields` names. */
  async update(turn: AgentTurn, sourceId: string, eventId: string, fields: EventFields & { invite?: string[]; remove?: string[] }, signal?: AbortSignal): Promise<FromGoogle<{ event: McpEvent }>> {
    const { invite, remove, ...rest } = fields;
    return this.one(sourceId, await this.call(turn, sourceId, 'update_event', {
      eventId, ...rest, ...(invite?.length ? { addedAttendees: invite.map((email) => ({ email })) } : {}), ...(remove?.length ? { removedAttendeeEmails: remove } : {}),
    }, signal, true));
  }

  async respond(turn: AgentTurn, sourceId: string, eventId: string, responseStatus: string, responseComment?: string, signal?: AbortSignal): Promise<FromGoogle<{ event: McpEvent }>> {
    return this.one(sourceId, await this.call(turn, sourceId, 'respond_to_event', { eventId, responseStatus, ...(responseComment ? { responseComment } : {}), notificationLevel: 'ALL' }, signal, true));
  }

  private one(sourceId: string, data: Record<string, unknown>): FromGoogle<{ event: McpEvent }> {
    const event = (data.event ?? data) as McpEvent;
    if (typeof event.id !== 'string') throw new WorkforceError('unavailable', 'Google Calendar answered without the event. Read the calendar to see what it holds now.');
    return { origin: originOf(sourceId), event };
  }

  // ------------------------------------------------------------------ one call

  private async call(turn: AgentTurn, sourceId: string, tool: string, args: Record<string, unknown>, signal?: AbortSignal, writes = false): Promise<Record<string, unknown>> {
    if (!this.signedIn(sourceId)) throw new WorkforceError('unavailable', NOT_SIGNED_IN);
    const owner = this.s.db.get<{ owner_id: string }>('SELECT owner_id FROM calendar_sources WHERE id = ?', [sourceId])?.owner_id;
    requireCalendarConsent(this.s, owner ?? HUMAN_ID, turn, this.options.rules);
    if (this.spent()) throw this.usedUp();
    await this.grants.token(sourceId);
    const began = this.s.clock.now();
    for (let attempt = 0; ; attempt++) {
      try {
        const connection = await this.session(sourceId);
        return this.answer(await connection.callTool(tool, args, signal ? { signal } : {}), began);
      } catch (error) {
        if (signal?.aborted || (error instanceof WorkforceError && error.code !== 'internal')) throw error;
        this.end(sourceId);
        if (error instanceof McpAuthRequired) {
          // 401: the access token ran out early or was taken back – nothing ran; one new token, one more try.
          if (error.status === 401 && attempt === 0) { await this.grants.token(sourceId, true); continue; }
          throw new WorkforceError('unavailable', NOT_SIGNED_IN);
        }
        if (error instanceof McpProtocolError) this.refused(error.message);
        if (this.spent()) throw this.usedUp();
        if (this.busyAt >= began) throw busy();
        if (error instanceof McpProtocolError) throw refusal(error.message);
        if (writes && error instanceof McpTransportError && error.sent) {
          throw new WorkforceError('unavailable', 'Google did not answer: the change may or may not be made. Read the calendar before trying again.', { details: { unsure: true } });
        }
        this.s.log.warn('calendar agents: a Google Calendar call failed', { tool, error: error instanceof Error ? error.name : 'error' });
        throw new WorkforceError('unavailable', 'Google Calendar could not be reached. Nothing was changed there.');
      }
    }
  }

  private answer(result: McpCallResult, began: number): Record<string, unknown> {
    const said = result.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
    if (result.isError) {
      this.refused(said);
      if (this.spent()) throw this.usedUp();
      if (this.busyAt >= began) throw busy();
      throw refusal(said);
    }
    if (result.structuredContent && typeof result.structuredContent === 'object') return result.structuredContent as Record<string, unknown>;
    try { return JSON.parse(said) as Record<string, unknown>; } catch { throw new WorkforceError('unavailable', 'Google Calendar sent an answer I cannot read.'); }
  }

  private session(sourceId: string): Promise<McpConnection> {
    let session = this.sessions.get(sourceId);
    if (!session) {
      session = connectMcp(
        { kind: 'http', url: CALENDAR_MCP_URL, headers: async () => ({ Authorization: `Bearer ${await this.grants.token(sourceId)}` }) },
        { clientInfo: { name: 'autark', version: '1' }, timeoutMs: 30_000, fetch: this.counted },
      );
      this.sessions.set(sourceId, session);
      session.catch(() => this.sessions.delete(sourceId));
    }
    return session;
  }

  private end(sourceId: string): void {
    const session = this.sessions.get(sourceId);
    this.sessions.delete(sourceId);
    void session?.then((connection) => connection.close()).catch(() => undefined);
  }

  // ------------------------------------------------------------------ Google's limits

  /** Every request to the server goes through here: counted before it is sent, a refusal read for which limit it was. */
  private readonly counted: typeof fetch = async (input, init) => {
    this.count();
    const response = await (this.options.fetch ?? fetch)(input, init);
    if (response.status === 429 || response.status === 403) this.refused(await response.clone().text().catch(() => ''), response.status === 429);
    return response;
  };

  private today(): Day {
    const day = wallOf(this.s.clock.now(), QUOTA_ZONE).date;
    const held = this.kv.get<Day>(QUOTA, 'today');
    return held?.day === day ? held : { day, count: 0 };
  }

  private spent(day = this.today()): boolean { return day.out === true || day.count >= DAY_LIMIT; }
  private dayEnd(day: Day): number { return wallTime(addDays(day.day, 1), 0, QUOTA_ZONE); }

  private count(): void {
    const day = this.today();
    if (this.spent(day)) throw this.usedUp();
    day.count += 1;
    if (day.count >= DAY_WARNING && !day.warned) {
      day.warned = true;
      this.s.log.warn('calendar agents: 80 % of the Google requests of today are used', { used: day.count, limit: DAY_LIMIT, day: day.day });
    }
    this.kv.set(QUOTA, 'today', day, this.s.clock.now());
  }

  /** Google's words for a limit: the day's (no more until it ends) or the minute's. */
  private refused(said: string, tooMany = false): void {
    if (!tooMany && !/quota|rate.?limit|RESOURCE_EXHAUSTED/i.test(said)) return;
    if (!/per.?day|daily/i.test(said)) { this.busyAt = this.s.clock.now(); return; }
    const day = this.today();
    this.kv.set(QUOTA, 'today', { ...day, out: true }, this.s.clock.now());
    this.s.log.warn('calendar agents: Google says the requests of today are used up', { used: day.count, limit: DAY_LIMIT, day: day.day });
  }

  private usedUp(): WorkforceError {
    const until = fullDateTime(this.dayEnd(this.today()), profileZone(this.s));
    return new WorkforceError('unavailable', `Google's daily limit for agents' calendar access is used up until ${until}. Nothing was read or changed in Google Calendar: ask the person, or try again after that.`);
  }
}

const busy = () => new WorkforceError('unavailable', 'Google Calendar takes no more requests this minute. Try again in a minute.');
const refusal = (said: string) => new WorkforceError('bad_request', `Google Calendar refused this: ${said.replace(/\s+/g, ' ').slice(0, 300)}`);
