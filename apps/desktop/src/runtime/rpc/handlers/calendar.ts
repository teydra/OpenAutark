// calendar.* (B-041, the Tasks page's calendar, shared/api/methods-calendar.ts): the owner's calendar rows for the window and phones
// holding 'todo' (list, add, move, remove – a To-do-only phone plans its day), the connected calendars for
// 'settings' (read) and 'settings' on a secure transport (add, change, remove, sync, Google, Microsoft, CalDAV – the owner's own phone
// reaches every setting, 16.11.2026; Google's consent then opens in this PC's pane, side.open). Everything delegates to services.calendar /
// services.calendarSources and answers 'unavailable' while one is missing. Devices act as the owner ('human').
// People (B-078 D20, owner 06.11.: "bei den Mitarbeitern, die sollen einfach ihren eigenen Kalender connecten"): the same
// calendar.sources, addIcs and removeSource serve a colleague's own calendars (point 22, one handler) – only theirs listed
// and removed, no room (rooms are the owner's to connect), so the head of staff's free/busy sees their real appointments;
// external agents have none. B-078 (D20): calendar.person (owner) – a person's
// next days for their page, from their own linked PC (calendar.ask) or their rows here.
// calendar.view and calendar.sync are the person's own (refused to every agent): they reach the person's door of the
// connected calendars (sources/index.ts humanCalendar), the only way besides the schedule to Google's REST API. What that
// door brought is the person's to see (calendar/agent-view.ts agentRows; Google's rule: an agent reads Google live through
// Google's MCP, never from our cache): for an agent's session calendar.list leaves Google's rows out, calendar.move and
// calendar.remove do not find them, calendar.person is refused (and rpc/server.ts keeps their events from it), rows whose
// source is not known here are left out too (fail closed), and a Google calendar's label (the account's address) is
// never said to an agent's session. Source-wide changes (addIcs, updateSource, removeSource, like the tools' calendar.connect)
// pass the accounts switch for an agent's session – read from the session's scope, never from a parameter – and a Google
// calendar is changed by the person's own sessions only.
// Owns: parameter checks and scope rules. Never: calendar rules (runtime/calendar/*), or a source's address or
// token in an answer or an error.

import { HUMAN_ID } from '../../../shared/ids.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import '../../../shared/api/methods-calendar.ts'; // the method shapes (module augmentation)
import { CALENDAR_ADD_KINDS, type CalendarSource } from '../../../shared/model/calendar.ts';
import '../../contracts/calendar.ts';
import type { CalendarService, CalendarSources } from '../../contracts/calendar.ts';
import { bad, id, input, num, onlyKeys, optBool, optId, optNum, optOneOf, optText, text, type Obj } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';
import { isPersonId, OWNER_ALIAS } from '../../../shared/model/people.ts';
import '../../contracts/people.ts';
import { isPersonScope } from '../../security/rpc-guard.ts';
import { humanCalendar, type HumanCalendar } from '../../calendar/sources/index.ts';
import { resolveMember, roomId } from '../../calendar/members.ts';
import { personCalendar } from '../../calendar/team.ts';
import { personOf } from '../actor.ts';
import { AGENT_GOOGLE_CHANGE, agentGoogleState, agentMayRead, agentMaySource, agentMustNotChange, agentRows, agentSource } from '../../calendar/agent-view.ts';

const DAY_MS = 24 * 60 * 60_000;
/** The widest window calendar.list answers (a month view plus its edges). */
export const MAX_LIST_RANGE_MS = 62 * DAY_MS;
/** The longest row a person adds or moves to (an all-day event of a few days stays possible). */
const MAX_SPAN_MS = 14 * DAY_MS;
/** The widest window of a person's page calendar. */
const MAX_PERSON_RANGE_MS = 14 * DAY_MS;

function calendarOf(ctx: HandlerContext): CalendarService {
  const service = ctx.services.calendar;
  if (!service) throw new WorkforceError('unavailable', 'The calendar is not available yet.', { details: { service: 'calendar' } });
  return service;
}

function sourcesOf(ctx: HandlerContext): CalendarSources {
  const service = ctx.services.calendarSources;
  if (!service) throw new WorkforceError('unavailable', 'Connected calendars are not available yet.', { details: { service: 'calendarSources' } });
  return service;
}

/** The person's own door to their connected calendars – only behind methods an agent is refused. */
function personDoor(ctx: HandlerContext): HumanCalendar {
  const door = humanCalendar(ctx.services.calendarSources);
  if (!door) throw new WorkforceError('unavailable', 'Connected calendars are not available yet.', { details: { service: 'calendarSources' } });
  return door;
}

/** The person's own change goes on into Google at once; an agent's waits for the next read (no agent makes a Google call). */
async function saved<T>(ctx: HandlerContext, change: T | Promise<T>): Promise<T> {
  const result = await change;
  if (isPersonScope(ctx.scope)) humanCalendar(ctx.services.calendarSources)?.saved();
  return result;
}

/** A human's own session: the person (their window, phone) or a person of the organisation – not an agent's `wf` nor runtime.json's token. The scope comes from the server's token check, never from a parameter. */
const humanSession = (ctx: HandlerContext): boolean => ctx.scope.kind === 'person' || isPersonScope(ctx.scope);

/** A connected calendar as this session may see it: an agent's session never gets a Google account's label. */
const seen = <T extends { kind: CalendarSource['kind']; label: string }>(ctx: HandlerContext, source: T): T => (humanSession(ctx) ? source : agentSource(source));

/** An agent's session does not change or remove a Google calendar (or one of a kind it cannot name). */
function refuseAgentGoogle(ctx: HandlerContext, sourceId: string): void {
  if (!humanSession(ctx) && agentMustNotChange(ctx.services.db, sourceId)) throw new WorkforceError('forbidden', AGENT_GOOGLE_CHANGE);
}

/** A row an agent's session may not have is not there for it either: a change would answer with it. */
function findable(ctx: HandlerContext, rowId: string): string {
  if (isPersonScope(ctx.scope)) return rowId;
  const row = ctx.services.calendarSources?.row(rowId);
  if (row && !agentMayRead(ctx.services.db, row)) throw new WorkforceError('not_found', 'Calendar entry not found.', { details: { id: rowId } });
  return rowId;
}

/** An end after `start` within MAX_SPAN_MS. */
function endAfter(o: Obj, key: string, start: number, required: boolean): number | undefined {
  const end = required ? num(o, key, { min: 0 }) : optNum(o, key, { min: 0 });
  if (end !== undefined && (end <= start || end - start > MAX_SPAN_MS)) bad(key, 'a time after startAt (at most 14 days later)');
  return end;
}

/** An ICS address: http(s) or webcal, no credentials in it (the vault binds it to its host). */
/** An ICS address from `url` (https, http or webcal; no user:password in it). */
function icsUrl(o: Obj): string {
  const value = text(o, 'url', { max: 2000 }).trim();
  let url: URL;
  try { url = new URL(value); } catch { bad('url', 'an ICS address (https://… or webcal://…)'); }
  if (!['https:', 'http:', 'webcal:'].includes(url.protocol) || url.username || url.password) bad('url', 'an ICS address (https://… or webcal://…)');
  return value;
}

const label = (o: Obj) => optText(o, 'label', { max: 80 })?.trim() || undefined;

export function register(table: HandlerTable): void {
  /** The connections whose calendar is on screen: one that closes takes its view with it. */
  const watched = new WeakSet<AbortSignal>();

  table.add('calendar.view', { agent: 'person', params: {
    type: 'object',
    description: 'the person\'s window or phone says what its calendar shows: `visible` with [from, to) (at most 62 days), `front` when it just came to the front. While it is visible the connected calendars are read every 2 minutes instead of 15, and dates outside the usual window are read once.',
    properties: {
      visible: { type: ['boolean', 'null'] },
      from: { type: ['integer', 'null'], minimum: 0 },
      to: { type: ['integer', 'null'], minimum: 0 },
      front: { type: ['boolean', 'null'] },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    let range: { from: number; to: number } | null = null;
    if (optBool(o, 'visible')) {
      const from = num(o, 'from', { min: 0 });
      const to = num(o, 'to', { min: 0 });
      if (to <= from || to - from > MAX_LIST_RANGE_MS) bad('to', 'a time after from (at most 62 days later)');
      range = { from, to };
    }
    const door = personDoor(ctx);
    const viewer = ctx.signal;
    if (range && !watched.has(viewer)) {
      watched.add(viewer);
      viewer.addEventListener('abort', () => door.view(viewer, null, false), { once: true });
    }
    door.view(viewer, viewer.aborted ? null : range, optBool(o, 'front') === true);
  });

  table.add('calendar.list', { agent: 'open', params: {
    type: 'object',
    description: 'the owner\'s rows overlapping [from, to) (at most 62 days) – events, their to-dos with a time, done ones at the time they were done, the agents\' to-dos on the AI lane – with the tasks those rows show, the agents\' runs, the zone and…',
    properties: {
      from: { type: ['integer', 'null'], minimum: 0 },
      to: { type: ['integer', 'null'], minimum: 0 },
      agentId: { type: ['string', 'null'], maxLength: 128 },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const from = num(o, 'from', { min: 0 });
    const to = num(o, 'to', { min: 0 });
    const agentId = optId(o, 'agentId');
    if (to <= from || to - from > MAX_LIST_RANGE_MS) bad('to', 'a time after from (at most 62 days later)');
    const list = agentId === undefined ? calendarOf(ctx).list(HUMAN_ID, from, to) : calendarOf(ctx).list(HUMAN_ID, from, to, agentId);
    return isPersonScope(ctx.scope) ? list : { ...list, events: agentRows(ctx.services.db, list.events), staleSources: list.staleSources.filter((sourceId) => agentMaySource(ctx.services.db, sourceId)) };
  });

  table.add('calendar.add', { agent: 'open', params: {
    type: 'object',
    description: 'a click into a free slot – \'auto\' lets the text decide; a to-do is the person\'s line at that time (tasks/quick.ts quickCreate\'s flow).',
    properties: {
      text: { type: ['string', 'null'], maxLength: 2000 },
      startAt: { type: ['integer', 'null'], minimum: 0 },
      endAt: { type: ['number', 'null'] },
      kind: { type: 'string', enum: ['todo', 'auto', 'event', null] },
      clientId: { type: ['string', 'null'], maxLength: 100 },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const startAt = num(o, 'startAt', { min: 0 });
    return saved(ctx, calendarOf(ctx).add({
      text: text(o, 'text', { max: 2000, multiline: true }), startAt, endAt: endAfter(o, 'endAt', startAt, false),
      kind: optOneOf(o, 'kind', CALENDAR_ADD_KINDS), clientId: optText(o, 'clientId', { max: 100 }),
    }, HUMAN_ID));
  });

  table.add('calendar.move', { agent: 'open', params: {
    type: 'object',
    description: 'moves a row made on `rev` (\'conflict\' when it changed since): an event becomes the person\'s (pinned), a to-do gets that time.',
    properties: {
      id: { type: ['string', 'null'], maxLength: 128 },
      startAt: { type: ['integer', 'null'], minimum: 0 },
      endAt: { type: ['number', 'null'] },
      rev: { type: ['integer', 'null'], minimum: 0 },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const startAt = num(o, 'startAt', { min: 0 });
    return saved(ctx, calendarOf(ctx).move(findable(ctx, id(o)), startAt, endAfter(o, 'endAt', startAt, true)!, num(o, 'rev', { min: 0 }), HUMAN_ID));
  });

  table.add('calendar.remove', { agent: 'open', params: {
    type: 'object',
    description: 'removes an event; a to-do only loses its time (the to-do stays).',
    properties: { id: { type: ['string', 'null'], maxLength: 128 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return saved(ctx, calendarOf(ctx).remove(findable(ctx, id(o)), HUMAN_ID));
  });

  // B-078 (D20): the owner opens a person's page and sees their next days (calendar/team.ts personCalendar).
  table.add('calendar.person', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'Owner: a person\'s (per_…) calendar for [from, to) (at most 14 days) – asked on their own PC when it is linked here.',
    properties: {
      id: { type: ['string', 'null'], maxLength: 128 },
      from: { type: ['integer', 'null'], minimum: 0 },
      to: { type: ['integer', 'null'], minimum: 0 },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const who = id(o);
    if (!isPersonId(who) && who !== OWNER_ALIAS) bad('id', "a person's id (per_…)");
    const from = num(o, 'from', { min: 0 });
    const to = num(o, 'to', { min: 0 });
    if (to <= from || to - from > MAX_PERSON_RANGE_MS) bad('to', 'a time after from (at most 14 days later)');
    calendarOf(ctx);
    const s = ctx.services;
    const member = resolveMember(s, who, (person) => s.people?.nameOf(person) ?? person);
    return personCalendar(s, member, from, to, ctx.signal);
  });

  table.add('calendar.sources', { agent: 'open', person: 'member', params: { type: 'object', description: 'the connected calendars (no addresses, no tokens).', properties: {}, additionalProperties: false } }, (params, ctx) => {
    const person = personOf(ctx); // a person: only their own calendars
    const list = person ? sourcesOf(ctx).list(person.id) : sourcesOf(ctx).listWithRooms(HUMAN_ID); // B-078: the rooms' calendars too, so each has its Remove
    return list.map((source) => seen(ctx, source));
  });

  table.add('calendar.addIcs', { agent: 'accounts', secure: true, person: 'member', params: {
    type: 'object',
    description: 'Owner: a read-only calendar by its ICS address (stored in the vault, bound to its host); `room` (a room\'s name or room:… id): it belongs to that room. A person: one of their own (no room).',
    properties: { url: { type: ['string', 'null'] }, label: { type: ['string', 'null'] }, room: { type: ['string', 'null'], maxLength: 80 } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const person = personOf(ctx);
    const o = input(params);
    if (person) onlyKeys(o, ['url', 'label']); // rooms are the owner's to connect
    // B-078 (D20): `room` – a room's name or room:… id; the calendar then belongs to that room (calendar/members.ts roomId)
    const named = optText(o, 'room', { max: 80 })?.trim();
    const room = named ? roomId(named) : undefined;
    if (named && !room) bad('room', 'a room name with letters or digits ("Meeting room 2")');
    // a room's name labels the calendar; a bare room:… id leaves the label to the calendar's own name
    const roomName = named && !named.toLowerCase().startsWith('room:') ? named : undefined;
    return seen(ctx, await sourcesOf(ctx).addIcs({ url: icsUrl(o), label: label(o) ?? roomName, ...(room ? { room } : {}) }, person?.id ?? HUMAN_ID));
  });

  table.add('calendar.updateSource', { agent: 'accounts', secure: true, params: {
    type: 'object',
    description: 'Owner: a source\'s label, visibility or colour.',
    properties: {
      id: { type: ['string', 'null'], maxLength: 128 },
      label: { type: ['string', 'null'] },
      visible: { type: ['boolean', 'null'] },
      color: { type: ['string', 'null'], maxLength: 32 },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const color = optText(o, 'color', { max: 32 });
    if (color !== undefined && !/^[#A-Za-z0-9_-]{1,32}$/.test(color)) bad('color', 'a colour name or #hex value');
    const sourceId = id(o);
    refuseAgentGoogle(ctx, sourceId);
    return seen(ctx, sourcesOf(ctx).update(sourceId, { label: label(o), visible: optBool(o, 'visible'), color }, HUMAN_ID));
  });

  table.add('calendar.removeSource', { agent: 'accounts', secure: true, person: 'member', params: {
    type: 'object',
    description: 'Owner: removes a source and its mirrored rows. A person: one of their own.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const person = personOf(ctx);
    const sourceId = id(input(params));
    const sources = sourcesOf(ctx);
    refuseAgentGoogle(ctx, sourceId);
    if (person && !sources.list(person.id).some((source) => source.id === sourceId)) throw new WorkforceError('not_found', 'Calendar not found.', { details: { id: sourceId } });
    await sources.remove(sourceId, person?.id ?? HUMAN_ID);
  });

  table.add('calendar.sync', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'Owner: syncs one source now (or all), Google too – the person\'s own button.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return personDoor(ctx).sync(optId(o, 'id'));
  });

  table.add('calendar.google', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'Owner: Google configured / connected; `waiting` while the consent is open, `error` the last connect failure.',
    properties: {},
    additionalProperties: false,
  } }, (params, ctx) => {
    const state = sourcesOf(ctx).google();
    return humanSession(ctx) ? state : agentGoogleState(state);
  });

  table.add('calendar.connectGoogle', { agent: 'accounts', secure: true, params: {
    type: 'object',
    description: 'Owner: starts the Google consent in the system browser (loopback + PKCE); the source appears once it completes.',
    properties: { clientId: { type: ['string', 'null'], maxLength: 200 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const clientId = optText(o, 'clientId', { max: 200 })?.trim();
    if (clientId !== undefined && !/^[A-Za-z0-9._-]{1,200}$/.test(clientId)) bad('clientId', 'a Google OAuth client id');
    return sourcesOf(ctx).connectGoogle(clientId || undefined);
  });

  table.add('calendar.microsoft', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'Owner: Outlook.com / Microsoft 365 (Teams meetings) configured / connected, like calendar.google.',
    properties: {},
    additionalProperties: false,
  } }, (params, ctx) => {
    return sourcesOf(ctx).microsoft();
  });

  table.add('calendar.connectMicrosoft', { agent: 'accounts', secure: true, params: {
    type: 'object',
    description: 'Owner: starts the Microsoft sign-in in the system browser (loopback + PKCE); clientId = the person\'s own Microsoft app (a public client, no secret).',
    properties: { clientId: { type: ['string', 'null'], maxLength: 80 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const clientId = optText(o, 'clientId', { max: 80 })?.trim();
    if (clientId !== undefined && !/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(clientId)) bad('clientId', 'a Microsoft app (client) id, a GUID');
    return sourcesOf(ctx).connectMicrosoft(clientId || undefined);
  });

  // The password goes to the vault inside addCaldav; this handler never logs, keeps or returns it (the server logs no params).
  table.add('calendar.addCaldav', { agent: 'accounts', secure: true, params: {
    type: 'object',
    description: 'Owner: a CalDAV calendar (iCloud, Fastmail, Nextcloud, GMX, web.de, Posteo, mailbox.org …) by address and app password (the password goes into the vault and never comes back); server when the address does not tell it.',
    properties: {
      address: { type: ['string', 'null'], maxLength: 254 },
      password: { type: ['string', 'null'], maxLength: 500 },
      server: { type: ['string', 'null'], maxLength: 500 },
      user: { type: ['string', 'null'], maxLength: 254 },
      label: { type: ['string', 'null'] },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    for (const key of ['server', 'user', 'label']) if (o[key] === '') delete o[key]; // an empty field is none
    const address = text(o, 'address', { max: 254 }).trim();
    if (address.length < 3) bad('address', 'an e-mail address or login name (at least 3 characters)');
    const server = optText(o, 'server', { max: 500 })?.trim();
    if (server) {
      let url: URL | undefined;
      try { url = new URL(server); } catch { /* refused below */ }
      if (!url || url.protocol !== 'https:' || url.username || url.password) bad('server', 'the server address (https://…)');
    }
    const user = optText(o, 'user', { max: 254 })?.trim();
    return sourcesOf(ctx).addCaldav({
      address, password: text(o, 'password', { max: 500 }),
      ...(server ? { server } : {}), ...(user ? { user } : {}), ...(label(o) ? { label: label(o) } : {}),
    }, HUMAN_ID);
  });
}
