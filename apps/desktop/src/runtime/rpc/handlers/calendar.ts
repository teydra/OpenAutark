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
// calendar.view, calendar.sync and the changes of connected entries (calendar.write, calendar.delete, calendar.reply) are
// the person's own (refused to every agent): they reach the person's door of the connected calendars (sources/index.ts
// humanCalendar), the only way besides the schedule to Google's REST API. What that
// door brought is the person's to see (calendar/agent-view.ts agentRows; Google's rule: an agent reads Google live through
// Google's MCP, never from our cache): for an agent's session calendar.list leaves Google's rows out, calendar.move and
// calendar.remove do not find them, calendar.person is refused (and rpc/server.ts keeps their events from it).
// Owns: parameter checks and scope rules. Never: calendar rules (runtime/calendar/*), or a source's address or
// token in an answer or an error.

import { HUMAN_ID } from '../../../shared/ids.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import '../../../shared/api/methods-calendar.ts'; // the method shapes (module augmentation)
import { CALENDAR_ADD_KINDS, MEETING_LIMITS, MEETING_REPLIES, type MeetingInput } from '../../../shared/model/calendar.ts';
import '../../contracts/calendar.ts';
import type { CalendarService, CalendarSources } from '../../contracts/calendar.ts';
import { bad, id, input, num, oneOf, onlyKeys, optBool, optId, optNum, optOneOf, optStrings, optText, text, type Obj } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';
import { isPersonId, OWNER_ALIAS } from '../../../shared/model/people.ts';
import '../../contracts/people.ts';
import { isPersonScope } from '../../security/rpc-guard.ts';
import { humanCalendar, type HumanCalendar } from '../../calendar/sources/index.ts';
import { resolveMember, roomId } from '../../calendar/members.ts';
import { personCalendar } from '../../calendar/team.ts';
import { personOf } from '../actor.ts';
import { agentMayRead, agentRows } from '../../calendar/agent-view.ts';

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

/** A repeating entry's scope and the version the editor saw. */
const choiceOf = (o: Obj) => {
  const scope = optOneOf(o, 'scope', ['this', 'all'] as const);
  const rev = optNum(o, 'rev', { min: 0 });
  return { ...(scope ? { scope } : {}), ...(rev !== undefined ? { rev } : {}) };
};

/** An entry of a connected calendar as the person typed it (a field left out stays, an empty one is cleared). */
function entryOf(o: Obj): MeetingInput {
  const notes = optText(o, 'notes', { max: MEETING_LIMITS.notes, allowEmpty: true, multiline: true });
  const location = optText(o, 'location', { max: MEETING_LIMITS.location, allowEmpty: true });
  const attendees = optStrings(o, 'attendees', { maxItems: MEETING_LIMITS.attendees, max: MEETING_LIMITS.address });
  const online = optText(o, 'online', { max: MEETING_LIMITS.joinUrl });
  return {
    title: text(o, 'title', { max: MEETING_LIMITS.title }), startAt: num(o, 'startAt', { min: 0 }), endAt: num(o, 'endAt', { min: 0 }),
    ...(optBool(o, 'allDay') ? { allDay: true } : {}), ...(notes !== undefined ? { notes } : {}), ...(location !== undefined ? { location } : {}),
    ...(attendees ? { attendees } : {}), ...(online ? { online } : {}),
  };
}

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
    return isPersonScope(ctx.scope) ? list : { ...list, events: agentRows(ctx.services.db, list.events) };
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

  table.add('calendar.write', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'Owner: creates an entry in a connected calendar (sourceId, calendarId, a stable clientId), or changes the one `id` names as it was at `rev` (\'conflict\' when it changed since); `scope` \'all\': the whole series.',
    properties: {
      id: { type: ['string', 'null'], maxLength: 128 }, sourceId: { type: ['string', 'null'], maxLength: 128 }, calendarId: { type: ['string', 'null'], maxLength: 1024 },
      clientId: { type: ['string', 'null'], maxLength: 100 }, scope: { type: 'string', enum: ['this', 'all', null] }, rev: { type: ['integer', 'null'], minimum: 0 },
      title: { type: ['string', 'null'], maxLength: MEETING_LIMITS.title }, startAt: { type: ['integer', 'null'], minimum: 0 }, endAt: { type: ['integer', 'null'], minimum: 0 },
      allDay: { type: ['boolean', 'null'] }, notes: { type: ['string', 'null'], maxLength: MEETING_LIMITS.notes }, location: { type: ['string', 'null'], maxLength: MEETING_LIMITS.location },
      attendees: { type: ['array', 'null'], items: { type: 'string' }, maxItems: MEETING_LIMITS.attendees }, online: { type: ['string', 'null'], maxLength: MEETING_LIMITS.joinUrl },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const rowId = optId(o, 'id');
    const sourceId = optId(o, 'sourceId');
    if (rowId) num(o, 'rev', { min: 0 });
    const calendarId = optText(o, 'calendarId', { max: 1024 });
    const clientId = optText(o, 'clientId', { max: 100 });
    return personDoor(ctx).put(HUMAN_ID, entryOf(o), { ...choiceOf(o), ...(rowId ? { rowId } : {}), ...(sourceId ? { sourceId } : {}), ...(calendarId ? { calendarId } : {}), ...(clientId ? { clientId } : {}) });
  });

  table.add('calendar.delete', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'Owner: deletes a connected calendar\'s entry as it was at `rev` (the organizer: cancels it, `reason` goes along where the calendar takes one); `scope` \'all\': the whole series.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 }, scope: { type: 'string', enum: ['this', 'all', null] }, rev: { type: ['integer', 'null'], minimum: 0 }, reason: { type: ['string', 'null'], maxLength: 500 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    num(o, 'rev', { min: 0 });
    return personDoor(ctx).remove(id(o), optText(o, 'reason', { max: 500, multiline: true }), choiceOf(o));
  });

  table.add('calendar.reply', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'Owner: answers an invitation of a connected calendar; `scope` \'all\': every date of the series.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 }, answer: { type: 'string', enum: [...MEETING_REPLIES, null] }, scope: { type: 'string', enum: ['this', 'all', null] }, comment: { type: ['string', 'null'], maxLength: 500 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return personDoor(ctx).reply(id(o), oneOf(o, 'answer', MEETING_REPLIES), optText(o, 'comment', { max: 500, multiline: true }), choiceOf(o));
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
    return person ? sourcesOf(ctx).list(person.id) : sourcesOf(ctx).listWithRooms(HUMAN_ID); // B-078: the rooms' calendars too, so each has its Remove
  });

  table.add('calendar.addIcs', { agent: 'open', secure: true, person: 'member', params: {
    type: 'object',
    description: 'Owner: a read-only calendar by its ICS address (stored in the vault, bound to its host); `room` (a room\'s name or room:… id): it belongs to that room. A person: one of their own (no room).',
    properties: { url: { type: ['string', 'null'] }, label: { type: ['string', 'null'] }, room: { type: ['string', 'null'], maxLength: 80 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const person = personOf(ctx);
    const o = input(params);
    if (person) onlyKeys(o, ['url', 'label']); // rooms are the owner's to connect
    // B-078 (D20): `room` – a room's name or room:… id; the calendar then belongs to that room (calendar/members.ts roomId)
    const named = optText(o, 'room', { max: 80 })?.trim();
    const room = named ? roomId(named) : undefined;
    if (named && !room) bad('room', 'a room name with letters or digits ("Meeting room 2")');
    // a room's name labels the calendar; a bare room:… id leaves the label to the calendar's own name
    const roomName = named && !named.toLowerCase().startsWith('room:') ? named : undefined;
    return sourcesOf(ctx).addIcs({ url: icsUrl(o), label: label(o) ?? roomName, ...(room ? { room } : {}) }, person?.id ?? HUMAN_ID);
  });

  table.add('calendar.updateSource', { agent: 'open', secure: true, params: {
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
    return sourcesOf(ctx).update(id(o), { label: label(o), visible: optBool(o, 'visible'), color }, HUMAN_ID);
  });

  table.add('calendar.removeSource', { agent: 'open', secure: true, person: 'member', params: {
    type: 'object',
    description: 'Owner: removes a source and its mirrored rows. A person: one of their own.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const person = personOf(ctx);
    const sourceId = id(input(params));
    const sources = sourcesOf(ctx);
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
    return sourcesOf(ctx).google();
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
