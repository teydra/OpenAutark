// The calendar's own rows mirrored into Google (B-041 track G, contract §5.6 "Sources mirror via onLocalChange"): the
// to-do blocks and events made in the app go into the person's "Workforce" calendar (created on first use). Every local change (CalendarService.onLocalChange) queues its row id; one worker
// writes the row as it is then (gone or no longer a local row → its mirror is deleted), one call at a time. A sync
// reconciles the window (−7 … +60 days): missing or changed mirrors are written, mirrors of to-do blocks whose task went are
// deleted (an event made in the app is another PC's local row, never deleted by a sync) – so a write that failed offline is repaired at the next sync, never by a timer. Only the confirmed writer PC of
// the account writes (calendar/writer.ts canWrite – any other PC reads only), and only with the app-calendar scope.
// The calendar itself is made once: its create is journaled under the account's identity (never a source row id) before the
// POST, and a lost answer is reconciled by listing the account's calendars before any new insert. A mirror's id belongs to
// its row, not to a PC: when another PC becomes the writer, its first sync finds the same events and deletes any copy whose id
// is not the row's (what a former writer's older version made), so every row has exactly one event.
// Owns: the write side of Google. Never: writes into the person's main calendar.

import { HUMAN_ID } from '../../../shared/ids.ts';
import type { CalendarEvent } from '../../../shared/model/calendar.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { CalendarRepo } from '../repo.ts';
import { checkProvider, providerCall, SharedProviderCalls, type Current } from './consent.ts';
import type { GoogleApi } from './google-api.ts';
import { WriteRefused, type CalendarWriter } from '../writer.ts';
import { ReconnectNeeded } from './google-auth.ts';
import { isMirror, mirrorBody, mirrored, mirrorId, sameMirror, WORKFORCE_CALENDAR, type GoogleEvent, type GoogleEventBody } from './google-events.ts';
import type { GoogleCalendar, SyncWindow } from './google.ts';
import type { SourceRecord, SourcesRepo } from './repo.ts';

/** How long a create whose answer was lost may still show up late in Google's calendar list before the claim is let go. */
export const CREATE_SETTLE_MS = 10 * 60_000;
const UNSURE = 'Google calendar creation may have succeeded. Autark looks for the app calendar in Google Calendar again later and makes none before it is sure.';

export interface MirrorDeps {
  s: Pick<RuntimeServices, 'db' | 'clock'> & Partial<Pick<RuntimeServices, 'log' | 'tasks'>>;
  repo: SourcesRepo;
  writer: Pick<CalendarWriter, 'canWrite' | 'assertWrite'>;
  google: GoogleCalendar;
  zone(): string;
  /** A write found the sign-in gone. */
  reconnect(source: SourceRecord): void;
}

export class GoogleMirror {
  readonly d: MirrorDeps;
  private readonly calendar: CalendarRepo;
  // The worker can outlive a sync and drain changes from different schedules and independent saves.
  private readonly queue = new Map<string, Current | undefined>();
  private running = false;
  private stopped = false;
  private readonly creates = new SharedProviderCalls<string>();

  constructor(d: MirrorDeps) {
    this.d = d;
    this.calendar = new CalendarRepo(d.s.db, () => d.zone()); // a day-only to-do goes to Google as an all-day event
  }

  /** The owner's Google source this PC writes to (undefined: none, another PC writes or none is confirmed yet, or no app-calendar scope). */
  writer(ownerId = HUMAN_ID): SourceRecord | undefined {
    return this.d.repo.list(ownerId).find((source) => this.writes(source));
  }

  /** Whether this PC writes to-do blocks into `source`. */
  writes(source: SourceRecord): boolean {
    return source.kind === 'google' && source.status !== 'reconnect' && Boolean(source.secretId) && this.d.google.canWriteScope(source) && this.d.writer.canWrite(source).ok;
  }

  /** onLocalChange: queues the row (its mirror is written as the row is when its turn comes). */
  changed(change: CalendarEvent | { removed: string }, current?: Current): void {
    if (this.stopped) return;
    if (!('removed' in change) && (!mirrored(change) || change.ownerId !== HUMAN_ID)) return;
    const id = 'removed' in change ? change.removed : change.id;
    this.queue.set(id, current);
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
    checkProvider();
    if (!this.writes(source)) return;
    const calendarId = await this.calendarOf(source, api);
    checkProvider();
    const remote: GoogleEvent[] = (await api.listEvents(calendarId, { timeMin: new Date(window.from).toISOString(), timeMax: new Date(window.to).toISOString(), singleEvents: 'true' })).items;
    checkProvider();
    const byRow = new Map<string, GoogleEvent[]>(); // every mirror of the app, whichever PC made it
    for (const event of remote) {
      const rowId = event.extendedProperties?.private?.eventId;
      if (rowId && isMirror(event) && event.status !== 'cancelled') byRow.set(rowId, [...(byRow.get(rowId) ?? []), event]);
    }
    for (const row of this.calendar.inRange(source.ownerId, window.from, window.to)) {
      if (!mirrored(row)) continue;
      const body = this.bodyOf(row);
      const id = mirrorId(row.id);
      const events = byRow.get(row.id) ?? [];
      byRow.delete(row.id);
      if (!events.some((event) => event.id === id && sameMirror(event, body))) await api.putEvent(calendarId, id, body);
      for (const event of events) if (event.id !== id) await api.deleteEvent(calendarId, event.id); // a copy of a former writer
    }
    // Rows that went: only a to-do block (it carries taskId) – tasks sync, so its row is gone on every PC. An event made in the app is
    // a local row of the PC that made it and is not synced: its absence here proves nothing, its own writer removes it (changed).
    for (const events of byRow.values()) for (const event of events) if (event.extendedProperties?.private?.taskId) await api.deleteEvent(calendarId, event.id);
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
    if (live?.writeCalendarId) return live.writeCalendarId;
    return this.creates.run(generation, () => this.createCalendar(source, api));
  }

  /**
   * Makes the app calendar once per Google account. Order: this PC must be the confirmed writer; the account's calendars are
   * listed and an existing app calendar is taken (also what a lost answer left behind); only with none, and no claim younger
   * than CREATE_SETTLE_MS, a claim is journaled under the account's identity and then the insert is sent.
   */
  private async createCalendar(source: SourceRecord, api: GoogleApi): Promise<string> {
    this.d.writer.assertWrite(source);
    const key = this.d.repo.mirrorKey(source);
    if (!key) throw new WriteRefused('Autark does not know yet which Google account this is, so it only reads for now.');
    const existing = await this.findCalendar(api);
    checkProvider();
    if (!this.d.repo.current(source)) throw new WriteRefused('Calendar connection changed.');
    if (existing) { this.d.repo.finishMirrorCreate(source, key, existing); return existing; }
    const now = this.d.s.clock.now();
    const claimed = this.d.repo.mirrorCreateAt(key);
    if (claimed !== undefined) {
      if (now - claimed < CREATE_SETTLE_MS) throw new Error(UNSURE);
      this.d.repo.clearMirrorCreate(key); // listed and not found long after the claim: the insert did not happen
    }
    if (!this.d.repo.beginMirrorCreate(key, now)) throw new Error(UNSURE);
    try {
      const id = await api.createCalendar(WORKFORCE_CALENDAR, this.d.zone());
      checkProvider(); // leave the claim for a later lookup if consent ended during the POST
      this.d.repo.finishMirrorCreate(source, key, id);
      return id;
    } catch (error) {
      checkProvider();
      if (error instanceof WriteRefused) { this.d.repo.clearMirrorCreate(key); throw error; } // refused before anything was sent
      throw new Error(UNSURE, { cause: error });
    }
  }

  /** The app calendar of the account as Google lists it (the lowest id when there are several); undefined: none. */
  private async findCalendar(api: GoogleApi): Promise<string | undefined> {
    const found = (await api.listCalendars()).filter((entry) => entry.summary === WORKFORCE_CALENDAR && (!entry.accessRole || entry.accessRole === 'owner'));
    return found.map((entry) => entry.id).sort()[0];
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.size && !this.stopped) {
        const [id, current] = this.queue.entries().next().value!;
        this.queue.delete(id);
        if (current && !current()) continue;
        const source = this.writer();
        if (!source) { this.queue.clear(); break; }
        try { await providerCall(current, () => this.write(source, id)); } catch (error) {
          if (current && !current()) continue;
          if (error instanceof ReconnectNeeded) { this.d.reconnect(source); this.queue.clear(); break; }
          this.d.s.log?.warn('google calendar: a to-do block was not written (the next sync repairs it)', { error: error instanceof Error ? error.message.slice(0, 120) : 'error' });
        }
      }
    } finally { this.running = false; }
  }

  private async write(source: SourceRecord, rowId: string): Promise<void> {
    const api = this.d.google.api(source);
    const calendarId = await this.calendarOf(source, api);
    checkProvider();
    const row = this.calendar.get(rowId);
    const eventId = mirrorId(rowId);
    if (!row || !mirrored(row) || row.ownerId !== source.ownerId) { await api.deleteEvent(calendarId, eventId); return; }
    await api.putEvent(calendarId, eventId, this.bodyOf(row));
  }
}
