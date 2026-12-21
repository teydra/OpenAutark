// The calendar's own rows mirrored into Google (B-041 track G): the person's to-do blocks and events made in the app, and
// the company calendar's entries (19.12.2026: every member sees those in the app; in Google they leave the time free, as in
// CalendarService.busy), go into the person's app calendar "Autark" (WORKFORCE_CALENDAR, created on first use). Every change of such a row, made
// here or arrived from another PC ('calendar.upserted' / 'calendar.removed'), queues its row id; one worker
// writes the row as it is then (gone or no longer a local row → its mirror is deleted), one call at a time. A sync
// reconciles the window (−7 … +60 days): missing or changed mirrors are written, mirrors of to-do blocks whose task went are
// deleted, those of events only when the change list says the row was removed (a row that is merely not here may not have
// arrived yet: its event stays) – so a write that failed offline is repaired at the next sync, never by a timer. Only the confirmed writer PC of
// the account writes (calendar/writer.ts canWrite – any other PC reads only), and only with the app-calendar scope.
// The calendar itself is made once: its create is journaled under the account's identity (never a source row id) before the
// POST, and the calendar made is remembered under that identity with its OAuth client, so a source removed and added again
// writes into the same calendar (checked with calendars.get), and the writer record carries its id to the owner's other
// PCs, so a PC that becomes the writer writes into it too. Google lists an account's calendars only to a calendarList
// scope Autark does not ask for (calendar.app.created does not cover calendarList.list, 20.12.2026: every sync answered 403),
// so a create whose answer was lost cannot be found: after CREATE_SETTLE_MS a new one is made. A mirror's id belongs to
// its row, not to a PC: when another PC becomes the writer, its first sync finds the same events and deletes any copy whose id
// is not the row's (what a former writer's older version made), so every row has exactly one event.
// Owns: the mirror of the app's rows in the app calendar "Autark" (its calendar id, its events). Never: an event in the
// person's own calendars – edits, deletions and replies there are google.ts (put/remove/reply) through writes.ts.

import { WorkforceError } from '../../../shared/errors.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { COMPANY_CALENDAR, type CalendarEvent } from '../../../shared/model/calendar.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { Feed } from '../../devices/sync/feed.ts';
import { CalendarRepo } from '../repo.ts';
import type { GoogleApi } from './google-api.ts';
import { HttpFailure } from './http.ts';
import { WriteRefused, type CalendarWriter } from '../writer.ts';
import { ReconnectNeeded } from './oauth-account.ts';
import { isMirror, mirrorBody, mirrored, mirrorId, sameMirror, WORKFORCE_CALENDAR, type GoogleEvent, type GoogleEventBody } from './google-events.ts';
import type { GoogleCalendar } from './google.ts';
import type { SyncWindow } from './provider.ts';
import type { SourceRecord, SourcesRepo } from './repo.ts';

/** How long a create whose answer was lost blocks a new insert (the claim keeps a second sync or a restart from inserting at once). */
export const CREATE_SETTLE_MS = 10 * 60_000;
const UNSURE = 'Google may have made the app calendar "Autark", but its answer was lost. Autark makes it again in a few minutes.';
/** The insert certainly made nothing: Google refused it with a 4xx (not 408, a timeout), or the sign-in has to be renewed first. */
const madeNothing = (error: unknown) => error instanceof ReconnectNeeded || (error instanceof HttpFailure && error.status >= 400 && error.status < 500 && error.status !== 408);

/** Whose rows go into the Google calendar of `ownerId`: their own and the company's – what they see in the app (CalendarService.list). */
const ownersFor = (ownerId: string): readonly string[] => [ownerId, COMPANY_CALENDAR];

export interface MirrorDeps {
  s: Pick<RuntimeServices, 'db' | 'clock'> & Partial<Pick<RuntimeServices, 'log' | 'tasks'>>;
  repo: SourcesRepo;
  writer: Pick<CalendarWriter, 'canWrite' | 'assertWrite' | 'appCalendars' | 'useCalendar'>;
  google: GoogleCalendar;
  zone(): string;
  /** A write found the sign-in gone. */
  reconnect(source: SourceRecord): void;
}

export class GoogleMirror {
  readonly d: MirrorDeps;
  private readonly calendar: CalendarRepo;
  private readonly feed: Feed;
  private readonly queue = new Set<string>();
  private running = false;
  private stopped = false;
  private readonly creates = new Map<string, Promise<string>>();

  constructor(d: MirrorDeps) {
    this.d = d;
    this.calendar = new CalendarRepo(d.s.db, () => d.zone()); // a day-only to-do goes to Google as an all-day event
    this.feed = new Feed(d.s.db, () => d.s.clock.now());
  }

  /** The owner's Google source this PC writes to (undefined: none, another PC writes or none is confirmed yet, or no app-calendar scope). */
  writer(ownerId = HUMAN_ID): SourceRecord | undefined {
    return this.d.repo.list(ownerId).find((source) => this.writes(source));
  }

  /** Whether this PC writes to-do blocks into `source`. */
  writes(source: SourceRecord): boolean {
    return source.kind === 'google' && source.status !== 'reconnect' && Boolean(source.secretId) && this.d.google.canWriteScope(source) && this.d.writer.canWrite(source).ok;
  }

  /** A row of the app changed or went: queues it (its mirror is written as the row is when its turn comes). */
  changed(row: { id: string; ownerId: string }): void {
    if (this.stopped || !ownersFor(HUMAN_ID).includes(row.ownerId)) return;
    this.queue.add(row.id);
    if (!this.writer()) { this.queue.clear(); return; } // nothing to write to: the next connect reconciles
    void this.drain();
  }

  start(): void {
    this.stopped = false;
  }

  stop(): void {
    this.stopped = true;
    this.queue.clear();
  }

  /** Writes the window's mirrors (called by the source's sync after reading). */
  async reconcile(source: SourceRecord, api: GoogleApi, window: SyncWindow): Promise<void> {
    if (!this.writes(source)) return;
    const calendarId = await this.calendarOf(source, api);
    const remote: GoogleEvent[] = (await api.listEvents(calendarId, { timeMin: new Date(window.from).toISOString(), timeMax: new Date(window.to).toISOString(), singleEvents: 'true' })).items;
    const byRow = new Map<string, GoogleEvent[]>(); // every mirror of the app, whichever PC made it
    for (const event of remote) {
      const rowId = event.extendedProperties?.private?.eventId;
      if (rowId && isMirror(event) && event.status !== 'cancelled') byRow.set(rowId, [...(byRow.get(rowId) ?? []), event]);
    }
    for (const row of ownersFor(source.ownerId).flatMap((ownerId) => this.calendar.inRange(ownerId, window.from, window.to))) {
      if (!mirrored(row)) continue;
      const body = this.bodyOf(row);
      const id = mirrorId(row.id);
      const events = byRow.get(row.id) ?? [];
      byRow.delete(row.id);
      if (!events.some((event) => event.id === id && sameMirror(event, body))) await api.putEvent(calendarId, id, body);
      for (const event of events) if (event.id !== id) await api.deleteEvent(calendarId, event.id); // a copy of a former writer
    }
    // Rows that went: a to-do block (it carries taskId) by its task. An event's row that is not here proves nothing – another PC may
    // have made it and not sent it yet –, only its line in the change list does: a removal here or on another PC leaves it as gone.
    for (const [rowId, events] of byRow) {
      const row = this.rowOf(source, rowId); // moved out of the window while nothing could be written
      const gone = this.feed.get('calendar_events', rowId)?.gone;
      for (const event of events) {
        if (row && event.id === mirrorId(rowId)) await api.putEvent(calendarId, event.id, this.bodyOf(row));
        else if (row || gone || event.extendedProperties?.private?.taskId) await api.deleteEvent(calendarId, event.id);
      }
    }
  }

  /** The row as it is now when it belongs into the Google calendar of `source`. */
  private rowOf(source: SourceRecord, rowId: string): CalendarEvent | undefined {
    const row = this.calendar.get(rowId);
    return row && mirrored(row) && ownersFor(source.ownerId).includes(row.ownerId) ? row : undefined;
  }

  private bodyOf(row: CalendarEvent): GoogleEventBody {
    const task = row.taskId ? this.d.s.tasks?.get(row.taskId) : undefined;
    return mirrorBody(row, { title: task?.title, zone: this.d.zone() });
  }

  /** The "Workforce" calendar's id (created when the source has none yet and no uncertain prior attempt). */
  private async calendarOf(source: SourceRecord, api: GoogleApi): Promise<string> {
    const live = this.d.repo.get(source.id);
    const generation = source.generation;
    if (!generation || !this.d.repo.current(source, live)) throw new WriteRefused('Calendar connection changed.');
    if (live?.writeCalendarId) { this.d.writer.useCalendar(live, live.writeCalendarId); return live.writeCalendarId; } // also one an older version made
    const pending = this.creates.get(generation);
    if (pending) return pending;
    const create = this.createCalendar(source, api);
    this.creates.set(generation, create);
    try { return await create; } finally { this.creates.delete(generation); }
  }

  /**
   * Makes the app calendar once per Google account. Order: this PC must be the confirmed writer; a calendar known for the
   * account – the one this PC made with this OAuth client (a source removed and added again), then the ones the owner's
   * other PCs wrote to (the writer record) – is taken when Google still has it and this client may use it; only without
   * one, and no claim younger than CREATE_SETTLE_MS, a claim is journaled under the account's identity and the insert is sent.
   */
  private async createCalendar(source: SourceRecord, api: GoogleApi): Promise<string> {
    this.d.writer.assertWrite(source);
    const key = this.d.repo.mirrorKey(source);
    if (!key) throw new WriteRefused('Autark does not know yet which Google account this is, so it only reads for now.');
    const made = this.d.repo.madeCalendar(source, key);
    for (const known of [...new Set([...(made ? [made] : []), ...this.d.writer.appCalendars(source)])]) {
      const exists = await api.calendarExists(known);
      if (!this.d.repo.current(source)) throw new WriteRefused('Calendar connection changed.');
      if (exists) return this.take(source, key, known);
      if (known === made) this.d.repo.forgetMadeCalendar(key); // deleted in Google: a new one is made
    }
    const now = this.d.s.clock.now();
    const claimed = this.d.repo.mirrorCreateAt(key);
    if (claimed !== undefined) {
      if (now - claimed < CREATE_SETTLE_MS) throw new WorkforceError('unavailable', UNSURE);
      this.d.repo.clearMirrorCreate(key); // no answer long after the claim: a new calendar is made (Google lists none to Autark)
    }
    if (!this.d.repo.beginMirrorCreate(key, now)) throw new WorkforceError('unavailable', UNSURE);
    try {
      return this.take(source, key, await api.createCalendar(WORKFORCE_CALENDAR, this.d.zone()));
    } catch (error) {
      // Nothing was made: refused before it was sent, or Google answered and refused it. The claim goes and the real cause shows.
      if (error instanceof WriteRefused || madeNothing(error)) { this.d.repo.clearMirrorCreate(key); throw error; }
      throw new WorkforceError('unavailable', UNSURE, { cause: error }); // no answer, a 5xx or 408: it may exist – its sentence is what the calendar shows
    }
  }

  /** The source writes into `calendarId` from now on; this PC remembers it and its writer unit tells the owner's other PCs. */
  private take(source: SourceRecord, key: string, calendarId: string): string {
    this.d.repo.finishMirrorCreate(source, key, calendarId, this.d.s.clock.now());
    this.d.writer.useCalendar(source, calendarId);
    return calendarId;
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.size && !this.stopped) {
        const id = this.queue.values().next().value as string;
        this.queue.delete(id);
        const source = this.writer();
        if (!source) { this.queue.clear(); break; }
        try { await this.write(source, id); } catch (error) {
          if (error instanceof ReconnectNeeded) { this.d.reconnect(source); this.queue.clear(); break; }
          this.d.s.log?.warn('google calendar: a to-do block was not written (the next sync repairs it)', { error: error instanceof Error ? error.message.slice(0, 120) : 'error' });
        }
      }
    } finally { this.running = false; }
  }

  private async write(source: SourceRecord, rowId: string): Promise<void> {
    const api = this.d.google.api(source);
    const calendarId = await this.calendarOf(source, api);
    const row = this.rowOf(source, rowId);
    const eventId = mirrorId(rowId);
    if (!row) { await api.deleteEvent(calendarId, eventId); return; }
    await api.putEvent(calendarId, eventId, this.bodyOf(row));
  }
}
