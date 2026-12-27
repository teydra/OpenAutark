// calendar.* (the Tasks page's calendar, shared/api/methods-calendar.ts): the caller's own rows and the company calendar's
// (list, add, move, remove – the owner, their phones and people of the organisation), the connected calendars for
// 'settings' (read) and 'settings' on a secure transport (add, change, remove, sync, Google, Microsoft, CalDAV). A person
// connects and removes their own calendars the same way. Everything delegates to services.calendar /
// services.calendarSources and answers 'unavailable' while one is missing. Devices act as the owner ('human').
// Owns: parameter checks and scope rules. Never: calendar rules (runtime/calendar/*), or a source's address or
// token in an answer or an error.

import { isSeat } from '../../devices/sync/home.ts';
import { meetingRows, timedMeetings } from '../../calendar/meetings.ts';
import { ownChats } from '../../chat/own-pair.ts';
import { personalCalendar } from '../../calendar/personal.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import '../../../shared/api/methods-calendar.ts'; // the method shapes (module augmentation)
import { CALENDAR_ADD_KINDS } from '../../../shared/model/calendar.ts';
import '../../contracts/calendar.ts';
import type { CalendarService, CalendarSources } from '../../contracts/calendar.ts';
import { bad, id, input, num, optBool, optId, optNum, optOneOf, optText, text, type Obj } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';
import { showsPerson } from '../page-client.ts';
import { actorOf, personOf, readerDevice } from '../actor.ts';

const DAY_MS = 24 * 60 * 60_000;
/** The widest window calendar.list answers (a month view plus its edges). */
const MAX_LIST_RANGE_MS = 62 * DAY_MS;
/** The longest row a person adds or moves to (an all-day event of a few days stays possible). */
const MAX_SPAN_MS = 14 * DAY_MS;

// Device scope alone is not proof: two different CEOs also have that scope in one company.
function ownCalendar({ scope, services }: HandlerContext): boolean {
  if (scope.kind === 'owner') return scope.desktop === true;
  if (scope.kind !== 'device' || !scope.secure) return false;
  const phone = services.numbers?.deviceByRef(scope.deviceId);
  return phone?.kind === 'phone' && phone.removedAt === undefined && phone.user === services.numbers?.self()?.user;
}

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

/** An end after `start` within MAX_SPAN_MS. */
function endAfter(o: Obj, key: string, start: number, required: boolean): number | undefined {
  const end = required ? num(o, key, { min: 0 }) : optNum(o, key, { min: 0 });
  if (end !== undefined && (end <= start || end - start > MAX_SPAN_MS)) bad(key, 'a time after startAt (at most 14 days later)');
  return end;
}

/** An ICS address from `url`: https, http or webcal, no user:password in it (the vault binds it to its host). */
function icsUrl(o: Obj): string {
  const value = text(o, 'url', { max: 2000 }).trim();
  let url: URL;
  try { url = new URL(value); } catch { bad('url', 'an ICS address (https://… or webcal://…)'); }
  if (!['https:', 'http:', 'webcal:'].includes(url.protocol) || url.username || url.password) bad('url', 'an ICS address (https://… or webcal://…)');
  return value;
}

const label = (o: Obj) => optText(o, 'label', { max: 80 })?.trim() || undefined;

export function register(table: HandlerTable): void {
  table.add('calendar.list', { agent: 'open', person: 'member', params: {
    type: 'object',
    description: 'the caller\'s own rows and the company calendar\'s overlapping [from, to) (at most 62 days), with the tasks the to-do rows show.',
    properties: {
      from: { type: ['integer', 'null'], minimum: 0 },
      to: { type: ['integer', 'null'], minimum: 0 },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const from = num(o, 'from', { min: 0 });
    const to = num(o, 'to', { min: 0 });
    if (to <= from || to - from > MAX_LIST_RANGE_MS) bad('to', 'a time after from (at most 62 days later)');
    const who = actorOf(ctx);
    const all = calendarOf(ctx).list(who.id, from, to);
    // Every CEO's local appointments belong to human. A restricted meeting's row id names the invited CEO
    // across PCs: a later CEO gets those by their own record, so a withdrawal removes the same row.
    const invitesOnly = new Set(showsPerson(ctx.scope) ? timedMeetings(ctx.services.db, from, to).filter((meeting) => meeting.access === 'restricted').map((meeting) => meeting.id) : []);
    const me = invitesOnly.size ? ownChats(ctx.services)?.me : undefined;
    const events = me && me !== HUMAN_ID ? [
      ...all.events.filter((row) => !row.meetingId || !invitesOnly.has(row.meetingId)),
      ...meetingRows(ctx.services.db, me, from, to).filter((row) => invitesOnly.has(row.meetingId!)).map((row) => ({ ...row, ownerId: HUMAN_ID })),
    ].sort((a, b) => a.startAt - b.startAt || a.id.localeCompare(b.id)) : all.events;
    const list = { ...all, events: events.filter((row) => !row.meetingId || !who.others(row.meetingId)) }; // an agent: no invite-only meeting it is not in
    return ownCalendar(ctx) && !isSeat(ctx.services.db, 'ever') ? personalCalendar(ctx.services.host.app, list, from, to) : list;
  });

  table.add('calendar.add', { agent: 'open', person: 'member', params: {
    type: 'object',
    description: 'a click into a free slot: an appointment (\'event\'; `company`: of the company calendar), else the caller\'s to-do at that time.',
    properties: {
      text: { type: ['string', 'null'], maxLength: 2000 },
      startAt: { type: ['integer', 'null'], minimum: 0 },
      endAt: { type: ['number', 'null'] },
      kind: { type: 'string', enum: ['todo', 'auto', 'event', null] },
      company: { type: ['boolean', 'null'] },
      allDay: { type: ['boolean', 'null'] },
      clientId: { type: ['string', 'null'], maxLength: 100 },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const startAt = num(o, 'startAt', { min: 0 });
    return calendarOf(ctx).add({
      text: text(o, 'text', { max: 2000, multiline: true }), startAt, endAt: endAfter(o, 'endAt', startAt, false),
      kind: optOneOf(o, 'kind', CALENDAR_ADD_KINDS), company: optBool(o, 'company'), allDay: optBool(o, 'allDay'), clientId: optText(o, 'clientId', { max: 100 }),
    }, actorOf(ctx).id, readerDevice(ctx));
  });

  table.add('calendar.move', { agent: 'open', person: 'member', params: {
    type: 'object',
    description: 'changes a row made on `rev` (\'conflict\' when it changed since): its time, an event\'s title and notes; a to-do gets that time.',
    properties: {
      id: { type: ['string', 'null'], maxLength: 128 },
      startAt: { type: ['integer', 'null'], minimum: 0 },
      endAt: { type: ['number', 'null'] },
      rev: { type: ['integer', 'null'], minimum: 0 },
      title: { type: ['string', 'null'], maxLength: 200 },
      notes: { type: ['string', 'null'], maxLength: 4000 },
      allDay: { type: ['boolean', 'null'] },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const startAt = num(o, 'startAt', { min: 0 });
    const patch = {
      title: optText(o, 'title', { max: 200 })?.trim() || undefined,
      notes: typeof o.notes === 'string' ? o.notes === '' ? '' : text(o, 'notes', { max: 4000, multiline: true }) : undefined,
      allDay: optBool(o, 'allDay'),
    };
    return calendarOf(ctx).move(id(o), startAt, endAfter(o, 'endAt', startAt, true)!, num(o, 'rev', { min: 0 }), actorOf(ctx).id, patch);
  });

  table.add('calendar.remove', { agent: 'open', person: 'member', params: {
    type: 'object',
    description: 'removes an event; a to-do only loses its time (the to-do stays).',
    properties: { id: { type: ['string', 'null'], maxLength: 128 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    calendarOf(ctx).remove(id(o), actorOf(ctx).id);
  });

  table.add('calendar.sources', { agent: 'open', person: 'member', params: { type: 'object', description: 'the connected calendars (no addresses, no tokens).', properties: {}, additionalProperties: false } }, (params, ctx) => {
    return sourcesOf(ctx).list(actorOf(ctx).id); // a person: only their own calendars
  });

  table.add('calendar.addIcs', { agent: 'open', secure: true, person: 'member', params: {
    type: 'object',
    description: 'a read-only calendar of the caller\'s by its ICS address (stored in the vault, bound to its host).',
    properties: { url: { type: ['string', 'null'] }, label: { type: ['string', 'null'] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return sourcesOf(ctx).addIcs({ url: icsUrl(o), label: label(o) }, actorOf(ctx).id);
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

  table.add('calendar.sync', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'Owner: syncs one source now (or all).',
    properties: { id: { type: ['string', 'null'], maxLength: 128 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return sourcesOf(ctx).sync(optId(o, 'id'), 'button');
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
