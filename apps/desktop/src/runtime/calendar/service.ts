// CalendarService: each person's private calendar and the company's – appointments (stored rows) and the person's to-dos
// with a time, read from their tasks (calendar/repo.ts todoRow) –, slot clicks (calendar/add.ts: an appointment, or the
// person's line as a to-do at that time), moves (rev-checked; an event moved by a person is pinned: setBy 'person'; a
// to-do row moved moves the to-do's `at`/`minutes`), removal (an event goes; a to-do only loses its time), busy spans,
// the zone and the sources not synced for > 24 h. Every change of a row – a to-do's time too (a task.upserted
// listener) and a meeting's (conversation.upserted, calendar/meetings.ts) – is sent as 'calendar.upserted' /
// 'calendar.removed' (the Google mirror follows them too, meetings excepted).
// Owns: calendar rows and their events. Never: task text copies (a to-do row has no title), writes a read-only source's
// row, or polls.

import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID, newId } from '../../shared/ids.ts';
import { isPersonId } from '../../shared/model/people.ts';
import { COMPANY_CALENDAR, LOCAL_SOURCE_ID, type CalendarAddInput, type CalendarEvent, type CalendarList, type CalendarSetBy } from '../../shared/model/calendar.ts';
import type { Task, TaskView } from '../../shared/model/tasks.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { CalendarService, LocalEntry, MovePatch } from '../contracts/calendar.ts';
import { addFromSlot } from './add.ts';
import { calendarOwners, meetingRow, meetingRowId, timedMeeting, timedMeetings, type TimedMeeting } from './meetings.ts';
import { CalendarRepo, todoOwner, todoRow } from './repo.ts';
import { busySpans, conflicts, setByOf, type Span } from './rules.ts';

export type CalendarDeps = Pick<RuntimeServices, 'db' | 'bus' | 'clock' | 'settings' | 'tasks'>
  & Partial<Pick<RuntimeServices, 'log' | 'scheduler' | 'org' | 'chats' | 'wakes'>>;

const STALE_MS = 24 * 60 * 60_000;
const MIN = 60_000;
/** Done to-dos older than this are no longer followed for their removal (the mirror's window looks back 7 days). */
const FOLLOW_DONE_MS = 60 * 24 * 60 * 60_000;

/** The profile zone all day math uses (the process zone when settings cannot be read). */
export function profileZone(s: Pick<RuntimeServices, 'settings'>): string {
  const fallback = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  try { return s.settings.get().profile.timezone || fallback; } catch { return fallback; }
}

/** What a meeting's rows say, per calendar: a chat changes with every line, its rows only with these. */
const sentRows = (meeting: TimedMeeting): Map<string, string> =>
  new Map(calendarOwners(meeting).map((ownerId) => [ownerId, JSON.stringify([meeting.title, meeting.start, meeting.end])]));

export class CalendarServiceImpl implements CalendarService {
  readonly s: CalendarDeps;
  readonly repo: CalendarRepo;
  /** The to-dos that have a row now, with whose calendar it is in (their row's going is sent as removed). */
  private readonly shown = new Map<string, string>();
  /** The meetings that have rows now: by chat id, each calendar's row as last sent. */
  private readonly meetings = new Map<string, Map<string, string>>();
  /** Events made from a slot click lately, by `<by>:<clientId>` (calendar/add.ts: a resend answers the same row). */
  readonly recentEvents = new Map<string, string>();
  private offs: Array<() => void> = [];

  constructor(s: CalendarDeps) {
    this.s = s;
    this.repo = new CalendarRepo(s.db, () => profileZone(s)); // a day-only to-do's row spans the person's day
  }

  /** Follows the to-dos' times (called once by compose/calendar.ts). */
  start(): void {
    if (this.offs.length) return;
    try {
      const since = this.s.clock.now() - FOLLOW_DONE_MS;
      for (const row of this.s.db.all<{ id: string; assignee_kind: string; assignee_id: string | null }>(
        `SELECT id, assignee_kind, assignee_id FROM tasks WHERE kind = 'todo' AND (("at" IS NOT NULL AND status IN ('open', 'waiting')) OR (status = 'done' AND completed_at > ?))`, [since])) {
        const owner = todoOwner({ assigneeKind: row.assignee_kind as Task['assigneeKind'], ...(row.assignee_id ? { assigneeId: row.assignee_id } : {}) });
        if (owner) this.shown.set(row.id, owner);
      }
    } catch (error) { this.s.log?.warn('calendar: the to-dos with a time were not read', { error: String(error) }); }
    try {
      for (const meeting of timedMeetings(this.s.db, this.s.clock.now() - FOLLOW_DONE_MS)) this.meetings.set(meeting.id, sentRows(meeting));
    } catch (error) { this.s.log?.warn('calendar: the meetings with a time were not read', { error: String(error) }); }
    this.offs = [
      this.s.bus.on('task.upserted', (task) => this.todoChanged(task)),
      this.s.bus.on('conversation.upserted', (chat) => { if (chat.settings.when || this.meetings.has(chat.id)) this.meetingChanged(chat.id); }),
      this.s.bus.on('conversation.removed', ({ id }) => { if (this.meetings.has(id)) this.meetingChanged(id); }),
      this.s.bus.on('task.removed', ({ id }) => { const owner = this.shown.get(id); if (owner) { this.shown.delete(id); this.removed(id, owner, id); } }),
    ];
  }

  stop(): void {
    for (const off of this.offs) off();
    this.offs = [];
  }

  /** The owner's rows and the company calendar's, with the tasks the to-do rows show. */
  list(ownerId: string, from: number, to: number): CalendarList {
    const events = [...this.repo.inRange(ownerId, from, to), ...this.repo.inRange(COMPANY_CALENDAR, from, to)]
      .sort((a, b) => a.startAt - b.startAt || a.id.localeCompare(b.id));
    const tasks = events.flatMap((row) => (row.kind === 'todo' ? this.s.tasks.get(row.id) ?? [] : []));
    return { events, tasks, tz: profileZone(this.s), staleSources: this.repo.staleSources(ownerId, this.s.clock.now() - STALE_MS) };
  }

  create(entry: LocalEntry, by: string): CalendarEvent {
    const { ownerId, title, notes, startAt, endAt, allDay } = entry;
    return this.insert({ ...this.fresh(ownerId, 'event', setByOf(by), by, startAt, endAt), title, ...(notes ? { notes } : {}), ...(allDay ? { allDay } : {}) });
  }

  add(input: CalendarAddInput, by: string, readOn?: string): Promise<{ event: CalendarEvent; task?: TaskView }> {
    try { return addFromSlot(this, input, by, readOn); } catch (error) { return Promise.reject(error); }
  }

  move(id: string, startAt: number, endAt: number, rev: number, by: string, patch: MovePatch = {}): CalendarEvent {
    if (!(endAt > startAt)) throw new WorkforceError('bad_request', 'An entry ends after it starts.');
    const row = this.writable(id, by);
    if (row.rev !== rev) throw new WorkforceError('conflict', 'This entry changed meanwhile. Reload and try again.', { details: { id, rev: row.rev } });
    if (row.kind === 'todo') {
      if (row.state === 'done') throw new WorkforceError('bad_request', 'A done to-do stays at the time it was done.');
      const minutes = (patch.allDay ?? row.allDay) ? null : Math.max(1, Math.round((endAt - startAt) / MIN)); // a day-only to-do stays without a length
      const task = this.s.tasks.update(id, { at: startAt, minutes }, by, rev);
      return todoRow(task, this.zone()) ?? row;
    }
    const next: CalendarEvent = { ...row, startAt, endAt, setBy: setByOf(by), rev: row.rev + 1, updatedAt: this.s.clock.now() };
    if (patch.title !== undefined) next.title = patch.title;
    if (patch.notes !== undefined) next.notes = patch.notes;
    if (patch.allDay !== undefined) next.allDay = patch.allDay;
    return this.save(next, rev);
  }

  remove(id: string, by: string): void {
    const row = this.writable(id, by);
    if (row.kind === 'todo') { this.s.tasks.update(id, { at: null }, by); return; } // the to-do stays, without its time
    this.drop(row);
  }

  busy(ownerId: string, from: number, to: number): Array<{ startAt: number; endAt: number }> {
    return busySpans(this.repo.inRange(ownerId, from, to).filter((row) => row.state !== 'done'));
  }

  // ------------------------------------------------------------- shared by add.ts and the agent tools

  /** The zone all day math uses. */
  zone(): string { return profileZone(this.s); }

  /** A new local event row (not stored). */
  fresh(ownerId: string, kind: CalendarEvent['kind'], setBy: CalendarSetBy, createdBy: string, startAt: number, endAt: number): CalendarEvent {
    const now = this.s.clock.now();
    return {
      id: newId('cev', now), ownerId, kind, startAt, endAt, tz: this.zone(), sourceId: LOCAL_SOURCE_ID, setBy, state: 'planned', createdBy, rev: 0,
      createdAt: now, updatedAt: now,
    };
  }

  /** Refuses `span` when it covers a timed event or a to-do the person placed ('conflict', with the first one's time). */
  refuseFixed(ownerId: string, span: Span, taskId?: string): void {
    const hit = conflicts(this.repo.inRange(ownerId, span.startAt, span.endAt).filter((row) => row.state !== 'done'), span, taskId)[0];
    if (hit) {
      throw new WorkforceError('conflict', hit.kind === 'event' ? 'That time is taken by an appointment in the calendar.' : 'That time is taken by a to-do the person placed.',
        { details: { eventId: hit.id, startAt: hit.startAt, endAt: hit.endAt } });
    }
  }

  insert(event: CalendarEvent): CalendarEvent {
    this.repo.insert(event);
    return this.changed(event);
  }

  save(event: CalendarEvent, rev: number): CalendarEvent {
    if (!this.repo.save(event, rev)) throw new WorkforceError('conflict', 'This entry changed meanwhile. Reload and try again.', { details: { id: event.id } });
    return this.changed(event);
  }

  drop(row: CalendarEvent): void {
    this.repo.delete(row.id);
    this.removed(row.id, row.ownerId);
  }

  // ------------------------------------------------------------- internals

  /** A row `by` may move or remove: their own or the company's, and not from a read-only source. */
  private writable(id: string, by: string): CalendarEvent {
    const row = this.repo.get(id);
    // another person's calendar is private: the same answer as for a row that is not there (agents act for the owner)
    const mine = isPersonId(by) ? by : HUMAN_ID;
    if (!row || (row.ownerId !== mine && row.ownerId !== COMPANY_CALENDAR)) {
      throw new WorkforceError('not_found', 'Calendar entry not found.', { details: { id } });
    }
    if (row.meetingId) throw new WorkforceError('bad_request', 'This is a meeting. Its time is changed in the meeting.', { details: { id, meetingId: row.meetingId } });
    if (row.readOnly) throw new WorkforceError('bad_request', 'This entry comes from a connected calendar that is read-only. Change it there.');
    return row;
  }

  /** A task changed: its row (new, moved, done) or its going is sent. */
  private todoChanged(task: Task): void {
    const row = todoRow(task, this.zone());
    if (row) { this.shown.set(task.id, row.ownerId); this.changed(row); return; }
    const owner = this.shown.get(task.id);
    if (!owner) return;
    this.shown.delete(task.id);
    this.removed(task.id, owner, task.id);
  }

  /** A meeting's chat changed: each calendar gets its row where it differs, and loses the one that is no longer theirs. */
  private meetingChanged(meetingId: string): void {
    const before = this.meetings.get(meetingId) ?? new Map<string, string>();
    const meeting = timedMeeting(this.s.db, meetingId);
    const now = meeting ? sentRows(meeting) : new Map<string, string>();
    if (now.size) this.meetings.set(meetingId, now); else this.meetings.delete(meetingId);
    // The local person's row id alone cannot distinguish this from a private appointment at the RPC boundary.
    for (const ownerId of before.keys()) if (!now.has(ownerId)) {
      this.s.bus.emit('calendar.removed', { id: meetingRowId(meetingId, ownerId), ownerId, meetingId });
    }
    for (const [ownerId, row] of now) if (before.get(ownerId) !== row) this.changed(meetingRow(meeting!, ownerId));
  }

  private changed(event: CalendarEvent): CalendarEvent {
    this.s.bus.emit('calendar.upserted', event);
    return event;
  }

  private removed(id: string, ownerId: string, taskId?: string): void {
    this.s.bus.emit('calendar.removed', taskId ? { id, ownerId, taskId } : { id, ownerId });
  }
}
