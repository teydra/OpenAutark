// The AI's writes into connected calendars (round Kalender, 29.11.2026; tools/builtin/calendar.ts calendar.meeting):
// an entry goes into the first calendar of the person that can write now (or the one named) – a calendar added by
// link never –, with invitations sent by that calendar; a change, a cancellation or an answer goes to the calendar the
// row is a copy of. Every entry is checked before anything is sent (title, times, addresses). The calendar's answer
// becomes that source's row at once (apply.ts change) – the calendar stays the one source, the next sync renews the
// row. A sign-in that expired marks the source 'reconnect'; every failure is a user-safe refusal. Other people's
// free/busy goes through the first calendar that can tell it (Microsoft).
// Owns: choosing the calendar, checking the entry, landing the answer. Never: a provider's protocol, a retry (the
// agent sees the refusal and decides), or a write into the app's own calendar.

import { WorkforceError } from '../../../shared/errors.ts';
import { MEETING_LIMITS, WRITABLE_CALENDARS, type CalendarEvent, type CalendarSource, type CalendarSourceKind, type FreeBusy, type MeetingInput, type MeetingReply } from '../../../shared/model/calendar.ts';
import type { Logger } from '../../contracts.ts';
import type { SourceOccurrence, SourceRows } from './apply.ts';
import { providerCall, requireCurrent, type Current } from './consent.ts';
import { googleFailureText } from './google-api.ts';
import { HttpFailure } from './http.ts';
import { ReconnectNeeded } from './oauth-account.ts';
import type { Provider } from './provider.ts';
import { sourceName, type SourceRecord, type SourcesRepo } from './repo.ts';

const DAY_MS = 86_400_000;
/** The longest entry the AI writes (a vacation, a fair). */
const LONGEST_DAYS = 31;
const ADDRESS = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/;
/** The way out of every "cannot write here": said where that is decided (whyNot, writer), never worked out again by a caller. */
export const CONNECT_TO_WRITE = `Connect ${WRITABLE_CALENDARS} first: calendar.connect with google, microsoft or caldav.`;
const NO_FREE_BUSY = 'No connected calendar here tells other people\'s free/busy (Outlook / Microsoft 365 does).';

/** How each kind is named in a user-safe sentence. */
const NAMES: Readonly<Record<CalendarSourceKind, string>> = { ics: 'The calendar link', google: 'Google Calendar', microsoft: 'Outlook', caldav: 'The calendar server' };
const nameOf = (kind: string): string => NAMES[kind as CalendarSourceKind] ?? 'The calendar';

/** The sentence of an expired sign-in of `kind`. */
export const signInExpired = (kind: string): string => `${kind === 'microsoft' ? 'Microsoft' : kind === 'google' ? 'Google' : 'The calendar'} sign-in expired. Connect again.`;

/** A user-safe sentence for a failed sync or write (never a URL, a token or a response body). */
export function failureText(error: unknown, kind: string, doing: 'read' | 'written'): string {
  if (error instanceof WorkforceError) return error.message;
  if (error instanceof HttpFailure) return kind === 'google' ? googleFailureText(error) : `${nameOf(kind)} answered with HTTP ${error.status}.`;
  return `${nameOf(kind)} could not be ${doing}.`;
}

const clip = (text: string | undefined, max: number): string | undefined => {
  const value = text?.trim();
  return value ? value.slice(0, max) : undefined;
};

/** The AI's entry checked and trimmed (a refusal names what is wrong). */
export function cleanMeeting(input: MeetingInput): MeetingInput {
  const title = clip(input.title, MEETING_LIMITS.title);
  if (!title) throw new WorkforceError('bad_request', 'Give the entry a title.');
  if (!Number.isFinite(input.startAt) || !Number.isFinite(input.endAt) || input.endAt <= input.startAt) throw new WorkforceError('bad_request', 'The end must be after the start.');
  if (input.endAt - input.startAt > LONGEST_DAYS * DAY_MS) throw new WorkforceError('bad_request', `An entry is at most ${LONGEST_DAYS} days long.`);
  const out: MeetingInput = { title, startAt: input.startAt, endAt: input.endAt };
  if (input.allDay) out.allDay = true;
  const notes = clip(input.notes, MEETING_LIMITS.notes);
  if (notes) out.notes = notes;
  const location = clip(input.location, MEETING_LIMITS.location);
  if (location) out.location = location;
  if (input.attendees) {
    const attendees = [...new Set(input.attendees.map((address) => address.trim().toLowerCase()).filter(Boolean))];
    const wrong = attendees.find((address) => address.length > MEETING_LIMITS.address || !ADDRESS.test(address));
    if (wrong) throw new WorkforceError('bad_request', `"${wrong.slice(0, 80)}" is no e-mail address.`);
    if (attendees.length > MEETING_LIMITS.attendees) throw new WorkforceError('bad_request', `At most ${MEETING_LIMITS.attendees} people per entry.`);
    out.attendees = attendees;
  }
  if (input.online) out.online = input.online.slice(0, MEETING_LIMITS.joinUrl);
  return out;
}

export interface WritesDeps {
  repo: SourcesRepo;
  rows: SourceRows;
  providers: Readonly<Record<CalendarSourceKind, Provider>>;
  log?: Logger;
  /** The public shape of a source. */
  view(record: SourceRecord): CalendarSource;
  /** A sign-in expired: the source shows 'reconnect'. */
  needsReconnect(source: SourceRecord): void;
  /** A sync of the source now (an answer to a series changes its other entries too). */
  resync(sourceId: string): void;
}

export class SourceWrites {
  private readonly d: WritesDeps;
  constructor(d: WritesDeps) { this.d = d; }

  /** A stored row by id (a connected calendar's copy, the app's own event, or a to-do's row). */
  row(rowId: string): CalendarEvent | undefined {
    return this.d.rows.calendar.get(rowId);
  }

  /** Why the AI's entries cannot go into `record` now (undefined: they can). */
  whyNot(record: SourceRecord): string | undefined {
    const provider = this.d.providers[record.kind];
    if (!provider) return `${sourceName(record)} is a kind of calendar this version does not know.`;
    if (!provider.put) return `${sourceName(record)} is read only (added by link). ${CONNECT_TO_WRITE}`;
    if (record.status === 'reconnect') return record.error ?? signInExpired(record.kind); // the source's own line: an expired sign-in, or a connection that must name its account once
    return provider.cannotWrite?.(record);
  }

  writer(ownerId: string, sourceId?: string): { source: CalendarSource } | { reason: string } {
    const records = sourceId ? this.d.repo.list(ownerId).filter((record) => record.id === sourceId) : this.d.repo.list(ownerId);
    if (sourceId && !records.length) return { reason: 'No connected calendar with this id (calendar.connect list shows them).' };
    const reasons: Array<{ kind: string; why: string }> = [];
    for (const record of records) {
      const why = this.whyNot(record);
      if (!why) return { source: this.d.view(record) };
      reasons.push({ kind: record.kind, why });
    }
    const why = (reasons.find((one) => one.kind !== 'ics') ?? reasons[0])?.why; // a calendar that could write says more than a link
    return { reason: why ?? `No calendar can take appointments yet. ${CONNECT_TO_WRITE}` };
  }

  async put(ownerId: string, input: MeetingInput, options: { rowId?: string; sourceId?: string } = {}, current?: Current): Promise<CalendarEvent> {
    const clean = cleanMeeting(input);
    let record: SourceRecord;
    let row: CalendarEvent | undefined;
    if (options.rowId) {
      row = this.requireRow(options.rowId);
      if (row.ownerId !== ownerId) throw new WorkforceError('forbidden', 'This entry is in someone else\'s calendar.');
      record = this.sourceOf(row);
    } else {
      const chosen = this.writer(ownerId, options.sourceId);
      if ('reason' in chosen) throw new WorkforceError('bad_request', chosen.reason);
      record = this.sourceOf({ sourceId: chosen.source.id });
    }
    const provider = this.provider(record, 'put');
    const written = await this.writing(record, () => provider.put!(record, clean, row), current);
    return this.landed(record, written, row, current);
  }

  async remove(rowId: string, reason?: string, current?: Current): Promise<void> {
    const row = this.requireRow(rowId);
    const record = this.sourceOf(row);
    const provider = this.provider(record, 'remove');
    await this.writing(record, () => provider.remove!(record, row, reason?.trim().slice(0, 500) || undefined), current);
    if (row.externalId) this.d.rows.change(record, [], [row.externalId], { current });
  }

  async reply(rowId: string, answer: MeetingReply, comment?: string, current?: Current): Promise<CalendarEvent | undefined> {
    const row = this.requireRow(rowId);
    const record = this.sourceOf(row);
    const provider = this.provider(record, 'reply');
    const after = await this.writing(record, () => provider.reply!(record, row, answer, comment?.trim().slice(0, 500) || undefined), current);
    requireCurrent(current);
    this.d.resync(record.id);
    if (!after) {
      if (row.externalId) this.d.rows.change(record, [], [row.externalId], { current });
      return undefined;
    }
    return this.landed(record, after, row, current);
  }

  async freeBusy(ownerId: string, addresses: readonly string[], from: number, to: number): Promise<FreeBusy[]> {
    const record = this.d.repo.list(ownerId).find((one) => this.d.providers[one.kind]?.freeBusy && one.status !== 'reconnect');
    if (!record) return addresses.map((address) => ({ address, unknown: NO_FREE_BUSY }));
    try {
      return await this.d.providers[record.kind].freeBusy!(record, addresses, from, to);
    } catch (error) {
      if (error instanceof ReconnectNeeded) this.d.needsReconnect(record);
      const why = error instanceof ReconnectNeeded ? signInExpired(record.kind) : failureText(error, record.kind, 'read');
      return addresses.map((address) => ({ address, unknown: why }));
    }
  }

  // ------------------------------------------------------------- internals

  /** The provider of `record` when it takes this write now; else a refusal with the reason. */
  private provider(record: SourceRecord, op: 'put' | 'remove' | 'reply'): Provider {
    const why = this.whyNot(record);
    if (why) throw new WorkforceError('bad_request', why);
    const provider = this.d.providers[record.kind];
    if (!provider[op]) throw new WorkforceError('bad_request', `${sourceName(record)} cannot do that.`);
    return provider;
  }

  /** Runs a write; a sign-in that expired marks the source, every failure becomes a user-safe refusal. */
  private async writing<T>(record: SourceRecord, write: () => Promise<T>, current?: Current): Promise<T> {
    try {
      const answer = await providerCall(current, write);
      requireCurrent(current);
      if (record.kind === 'google' && !this.d.repo.current(record)) throw new WorkforceError('conflict', 'Calendar connection changed.');
      return answer;
    } catch (error) {
      requireCurrent(current);
      this.d.log?.warn('calendar entry not written', { sourceId: record.id, kind: record.kind, code: error instanceof WorkforceError ? error.code : error instanceof HttpFailure ? error.status : 'error' });
      if (error instanceof ReconnectNeeded) { this.d.needsReconnect(record); throw new WorkforceError('unavailable', signInExpired(record.kind)); }
      if (error instanceof WorkforceError) throw error;
      throw new WorkforceError('unavailable', failureText(error, record.kind, 'written'));
    }
  }

  /** The calendar's answer to a write becomes the source's row now; the row as stored. */
  private landed(record: SourceRecord, written: SourceOccurrence, before?: CalendarEvent, current?: Current): CalendarEvent {
    const gone = before?.externalId && before.externalId !== written.externalId ? [before.externalId] : [];
    this.d.rows.change(record, [written], gone, { current });
    const row = this.d.rows.calendar.byExternal(record.id, written.externalId);
    if (!row) throw new WorkforceError('conflict', 'The calendar was removed meanwhile.');
    return row;
  }

  private requireRow(rowId: string): CalendarEvent {
    const row = this.d.rows.calendar.get(rowId);
    if (!row) throw new WorkforceError('not_found', 'No calendar entry with this id.');
    return row;
  }

  /** The connected calendar a row is a copy of (the app's own rows have none). */
  private sourceOf(row: Pick<CalendarEvent, 'sourceId'>): SourceRecord {
    const record = this.d.repo.get(row.sourceId);
    if (!record) throw new WorkforceError('bad_request', 'This entry is in Autark\'s own calendar, not in a connected one.');
    return record;
  }
}
