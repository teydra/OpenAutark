// A connected calendar's rows on the Tasks page's calendar (B-041 track G; rebuild C): what a read or a write brought back
// becomes calendar_events rows of that source (kind 'event', setBy 'sync', readOnly – the person changes them through the
// provider, never the row itself –, owned by the source's member, keyed by the unique (source_id, calendar_id,
// external_id)): inserted, changed only when something differs, removed when they are gone – each read in one transaction
// together with the calendar's cursor, then announced as 'calendar.upserted' / 'calendar.removed' (only for shown rows).
// What is removed: a home read ('the kept window') prunes rows outside its window unless a range on screen holds them,
// and drops the rows its stream covers but no longer names; a range read (another window the person looks at) drops only
// rows of that window that lie outside the kept one, and never moves a cursor. A partial answer removes nothing.
// Showing or hiding a source announces its rows coming or going. Rows are written with calendar/repo.ts (track A1);
// these changes never reach the sources' mirror hook (they are not local).
// Owns: applying occurrences to rows. Never: touches a local row (source 'local') or a to-do block.

import { SYSTEM_ID, newId } from '../../../shared/ids.ts';
import type { CalendarEvent, MeetingInfo } from '../../../shared/model/calendar.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { CalendarRepo } from '../repo.ts';
import type { IcsOccurrence } from './ics.ts';
import type { CalendarStream, Landing, ReadMode, ReadResult, SyncWindow } from './provider.ts';
import type { SourceRecord, SourcesRepo } from './repo.ts';

/** An occurrence as a source reads it (Google, Microsoft and CalDAV add their etag; any may add what it knows of the meeting and the series). */
export type SourceOccurrence = IcsOccurrence & { etag?: string; meeting?: MeetingInfo };
export interface ApplyResult { added: number; changed: number; removed: number }
/** The read's request as far as applying needs it. `held`: other ranges on screen, whose rows a home read keeps. */
export interface ApplyRequest { window: SyncWindow; mode: ReadMode; held?: readonly SyncWindow[] }

const FIELDS = ['title', 'notes', 'startAt', 'endAt', 'tz', 'seriesId', 'seriesKey', 'etag'] as const;

/** A meeting with nothing in it is none. */
const meetingKey = (meeting: MeetingInfo | undefined): string => (meeting && Object.keys(meeting).length ? JSON.stringify(meeting) : '');

/** Whether an entry reaches into [from, to); an entry without length counts at its start. */
export function inWindow(item: { startAt: number; endAt: number }, window: SyncWindow): boolean {
  return item.endAt > item.startAt ? item.startAt < window.to && item.endAt > window.from : item.startAt >= window.from && item.startAt < window.to;
}

function differs(row: CalendarEvent, item: SourceOccurrence): boolean {
  return Boolean(row.allDay) !== Boolean(item.allDay) || FIELDS.some((key) => row[key] !== item[key]) || meetingKey(row.meeting) !== meetingKey(item.meeting);
}

type Announce = { kind: 'up'; event: CalendarEvent } | { kind: 'gone'; id: string; ownerId: string; calendarId: string };
interface Write { source: SourceRecord; out: Announce[]; result: ApplyResult }

export class SourceRows {
  readonly s: Pick<RuntimeServices, 'db' | 'bus' | 'clock'>;
  readonly sources: SourcesRepo;
  readonly calendar: CalendarRepo;

  constructor(s: Pick<RuntimeServices, 'db' | 'bus' | 'clock'>, sources: SourcesRepo) {
    this.s = s;
    this.sources = sources;
    this.calendar = new CalendarRepo(s.db);
  }

  /** What a read found lands: the calendar list, each calendar's rows and its cursor, and what the provider keeps of the read. */
  apply(source: SourceRecord, read: ReadResult, request: ApplyRequest): ApplyResult {
    return this.write(source, (write) => {
      if (read.calendars) this.listed(write, read.calendars);
      for (const stream of read.streams) this.stream(write, stream, request);
      read.keep?.();
    });
  }

  /** What a write left at the provider (the entry as it is now, the ones that went). */
  land(source: SourceRecord, landing: Landing): ApplyResult {
    return this.write(source, (write) => {
      const rows = this.rowsOf(source.id, landing.calendarId);
      this.changes(write, rows, landing.calendarId, landing, () => true);
    });
  }

  /** One calendar's rows become exactly `items` (a feed by link, read whole). */
  replace(source: SourceRecord, items: readonly SourceOccurrence[], calendarId = ''): ApplyResult {
    return this.write(source, (write) => {
      const rows = this.rowsOf(source.id, calendarId);
      const wanted = new Map(items.map((item) => [item.externalId, item]));
      for (const item of wanted.values()) this.upsert(write, rows, calendarId, item);
      for (const [externalId, row] of rows) if (!wanted.has(externalId)) this.drop(write, row);
    });
  }

  /** Removes every row of the source (it is being removed). */
  clear(source: SourceRecord): number {
    return this.write(source, (write) => { for (const row of this.calendar.bySource(source.id)) this.drop(write, row); }).removed;
  }

  /** The source was shown or hidden: its rows come into the views or leave them (the rows stay). */
  announce(source: SourceRecord, visible: boolean): void {
    const hidden = this.sources.hiddenCalendars(source.id);
    for (const row of this.calendar.bySource(source.id)) {
      if (hidden.has(row.calendarId ?? '')) continue;
      if (visible) this.s.bus.emit('calendar.upserted', row);
      else this.s.bus.emit('calendar.removed', { id: row.id, ownerId: row.ownerId });
    }
  }

  /** The account's calendars as listed now: a calendar no longer listed loses its rows, cursor and objects. */
  private listed(write: Write, calendars: NonNullable<ReadResult['calendars']>): void {
    const listed = new Set(calendars.map((calendar) => calendar.id));
    const before = this.sources.hiddenCalendars(write.source.id);
    this.sources.saveCalendars(write.source.id, calendars, this.s.clock.now());
    const hidden = this.sources.hiddenCalendars(write.source.id);
    for (const row of this.calendar.bySource(write.source.id)) {
      const calendarId = row.calendarId ?? '';
      if (!listed.has(calendarId)) this.drop(write, row);
      else if (before.has(calendarId) && !hidden.has(calendarId)) write.out.push({ kind: 'up', event: row });
      else if (!before.has(calendarId) && hidden.has(calendarId)) write.out.push({ kind: 'gone', id: row.id, ownerId: row.ownerId, calendarId: '' });
    }
  }

  private stream(write: Write, stream: CalendarStream, request: ApplyRequest): void {
    const { source } = write;
    const rows = this.rowsOf(source.id, stream.calendarId);
    const home = request.mode === 'home' ? request.window : this.sources.stream(source.id, stream.calendarId)?.covers;
    const held = request.held ?? [];
    // the kept window, plus the days past it the stream's cursor already covers
    const own = request.mode === 'home' ? { from: request.window.from, to: Math.max(request.window.to, stream.covers.to) } : request.window;
    const kept = (item: { startAt: number; endAt: number }) => request.mode === 'range' || inWindow(item, own) || held.some((window) => inWindow(item, window));

    if (stream.kind === 'snapshot') {
      const items = new Map(stream.items.map((item) => [item.externalId, item]));
      for (const item of items.values()) if (kept(item)) this.upsert(write, rows, stream.calendarId, item);
      if (stream.complete) {
        // gone at the provider: a row the read covers and does not name (a range read leaves the kept window to the home cursor)
        for (const [externalId, row] of rows) {
          if (items.has(externalId) || !inWindow(row, stream.covers)) continue;
          if (request.mode === 'range' && home && inWindow(row, home)) continue;
          this.forget(write, rows, externalId);
        }
      }
    } else if (stream.kind === 'changes') {
      this.changes(write, rows, stream.calendarId, stream, kept);
    }

    if (request.mode !== 'home') return;
    for (const [externalId, row] of rows) if (!kept(row)) this.forget(write, rows, externalId); // aged out of the kept window
    if (stream.kind === 'snapshot' && !stream.complete) this.sources.clearStream(source.id, stream.calendarId); // read whole again next time
    else this.sources.saveStream(source.id, stream.calendarId, { query: stream.query, covers: stream.covers, ...(stream.cursor ? { cursor: stream.cursor } : {}) }, this.s.clock.now());
  }

  private changes(write: Write, rows: Map<string, CalendarEvent>, calendarId: string, changes: { upserts: SourceOccurrence[]; removals: string[]; rebuilt?: string[] }, kept: (item: { startAt: number; endAt: number }) => boolean): void {
    const gone = new Set(changes.removals);
    const rebuilt = new Set(changes.rebuilt ?? []);
    const named = new Set(changes.upserts.map((item) => item.externalId));
    for (const [externalId, row] of rows) {
      const series = row.seriesId;
      if (gone.has(externalId) || (series !== undefined && gone.has(series))) this.forget(write, rows, externalId);
      else if (!named.has(externalId) && (rebuilt.has(externalId) || (series !== undefined && rebuilt.has(series)))) this.forget(write, rows, externalId);
    }
    for (const item of changes.upserts) {
      if (kept(item)) this.upsert(write, rows, calendarId, item);
      else this.forget(write, rows, item.externalId); // it moved out of the kept window
    }
  }

  private rowsOf(sourceId: string, calendarId: string): Map<string, CalendarEvent> {
    return new Map(this.calendar.byCalendar(sourceId, calendarId).map((row) => [row.externalId ?? row.id, row]));
  }

  private upsert(write: Write, rows: Map<string, CalendarEvent>, calendarId: string, item: SourceOccurrence): void {
    const row = rows.get(item.externalId);
    const next = row ? this.update(write, row, item) : this.add(write, calendarId, item);
    rows.set(item.externalId, next);
  }

  private forget(write: Write, rows: Map<string, CalendarEvent>, externalId: string): void {
    const row = rows.get(externalId);
    if (!row) return;
    rows.delete(externalId);
    this.drop(write, row);
  }

  private write(source: SourceRecord, run: (write: Write) => void): ApplyResult {
    const write: Write = { source, out: [], result: { added: 0, changed: 0, removed: 0 } };
    let hidden = new Set<string>();
    this.s.db.tx(() => {
      if (!this.sources.get(source.id)) return; // a source removed meanwhile gets no rows
      run(write);
      hidden = this.sources.hiddenCalendars(source.id);
    });
    if (source.visible) {
      for (const item of write.out) {
        if (item.kind === 'gone') this.s.bus.emit('calendar.removed', { id: item.id, ownerId: item.ownerId });
        else if (!hidden.has(item.event.calendarId ?? '')) this.s.bus.emit('calendar.upserted', item.event);
      }
    }
    return write.result;
  }

  private add(write: Write, calendarId: string, item: SourceOccurrence): CalendarEvent {
    const now = this.s.clock.now();
    const event: CalendarEvent = {
      id: newId('cev', now), ownerId: write.source.ownerId, kind: 'event', ...strip(item), sourceId: write.source.id, ...(calendarId ? { calendarId } : {}),
      setBy: 'sync', state: 'planned', readOnly: true, createdBy: SYSTEM_ID, rev: 0, createdAt: now, updatedAt: now,
    };
    this.calendar.insert(event);
    write.out.push({ kind: 'up', event });
    write.result.added++;
    return event;
  }

  private update(write: Write, row: CalendarEvent, item: SourceOccurrence): CalendarEvent {
    if (!differs(row, item)) return row;
    const next: CalendarEvent = { ...without(row), ...strip(item), rev: row.rev + 1, updatedAt: this.s.clock.now() };
    if (!this.calendar.save(next, row.rev)) return row; // changed meanwhile: the next sync looks again
    write.out.push({ kind: 'up', event: next });
    write.result.changed++;
    return next;
  }

  private drop(write: Write, row: CalendarEvent): void {
    if (!this.calendar.delete(row.id)) return;
    write.out.push({ kind: 'gone', id: row.id, ownerId: row.ownerId, calendarId: row.calendarId ?? '' });
    write.result.removed++;
  }
}

/** The occurrence's row fields (no undefined keys). */
function strip(item: SourceOccurrence): Partial<CalendarEvent> & Pick<CalendarEvent, 'startAt' | 'endAt'> {
  const out: Partial<CalendarEvent> & Pick<CalendarEvent, 'startAt' | 'endAt'> = { startAt: item.startAt, endAt: item.endAt, externalId: item.externalId };
  if (item.title !== undefined) out.title = item.title;
  if (item.notes !== undefined) out.notes = item.notes;
  if (item.allDay) out.allDay = true;
  if (item.tz !== undefined) out.tz = item.tz;
  if (item.seriesId !== undefined) out.seriesId = item.seriesId;
  if (item.seriesKey !== undefined) out.seriesKey = item.seriesKey;
  if (item.etag !== undefined) out.etag = item.etag;
  if (meetingKey(item.meeting)) out.meeting = item.meeting;
  return out;
}

/** A row without the fields an occurrence may leave out (so a dropped title, notes, series or meeting really go). */
function without(row: CalendarEvent): CalendarEvent {
  const { title: _title, notes: _notes, allDay: _allDay, tz: _tz, seriesId: _seriesId, seriesKey: _seriesKey, etag: _etag, meeting: _meeting, ...rest } = row;
  return rest;
}
