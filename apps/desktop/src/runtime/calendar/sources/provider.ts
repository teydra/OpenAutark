// One kind of connected calendar (29.11.2026, owner: "nicht nur Google Calendar, sondern alle möglichen Kalender"): the
// one seam between the sync (sources/index.ts) and a kind of account – ICS links (sources/ics-provider.ts), Google
// (sources/google.ts), Microsoft = Outlook.com, Microsoft 365 and Teams meetings (sources/microsoft/), CalDAV = iCloud,
// Fastmail, Nextcloud, mailbox.org, Posteo, GMX, web.de and any other CalDAV server (sources/caldav/).
// A read answers per calendar of the account (rebuild C): what the calendar is (the list), and for each one a stream –
// the window's whole content, the changes since its cursor, or "nothing changed" – with the window it covers. A read of
// the kept window ('home') goes with cursors; a read of another window the person looks at ('range') reads once and
// leaves cursors alone. sources/apply.ts turns the answer into rows, cursor and rows in one transaction.
// A write goes to the provider first, conditional on the version the editor saw (row.etag): a changed entry is refused
// ('conflict'), never overwritten. Only what the edit changes is sent (edit.ts entryChanges), so what Autark does not show
// stays. A repeating entry changes as this date or as the whole series; a whole series keeps its day (its repeat rule is
// the provider's). It answers with what is there now (a Landing), which becomes the rows at once – the calendar stays the
// one source, the row its copy.
// A sign-in provider (Google, Microsoft) also opens its browser consent (sources/oauth-account.ts AccountConsent).
// Every provider gets the same ProviderDeps from the sources service and is built as `new X(deps)`.
// Owns: this seam and its shapes. Never: behaviour.

import type { CalendarEvent, FreeBusy, MeetingInput, MeetingReply, SeriesScope, SourceCalendar } from '../../../shared/model/calendar.ts';
import type { Timers } from '../../../shared/flow/timers.ts';
import type { LoopbackServerFactory } from '../../apps/oauth/loopback.ts';
import type { CalendarWriter } from '../writer.ts';
import type { SourceOccurrence, SourceRows } from './apply.ts';
import type { FetchFn } from './http.ts';
import type { SourcesDeps } from './index.ts';
import type { SourceRecord, SourcesRepo } from './repo.ts';

/** [from, to) of a read, local midnights. */
export interface SyncWindow { from: number; to: number }

/** 'home': the window Autark keeps, read with cursors. 'range': a window the person looks at, read once, no cursor. */
export type ReadMode = 'home' | 'range';
export interface ProviderRead { window: SyncWindow; zone: string; mode: ReadMode }

/**
 * What one calendar's read found. `covers`: the window the cursor answers for (a provider may read some days more than
 * asked, so a daily roll needs no full read). `query` names the provider's request and its version: a stored cursor of
 * another query is not used.
 */
export type CalendarStream = { calendarId: string; query: string; covers: SyncWindow; cursor?: string } & (
  /** The covered window's content. `complete` false (a page cap, a partial answer): nothing is removed, no cursor is kept. */
  | { kind: 'snapshot'; items: SourceOccurrence[]; complete: boolean }
  /** Since the last cursor. `removals`: external ids or series ids that are gone; `rebuilt`: series whose rows become exactly their upserts. */
  | { kind: 'changes'; upserts: SourceOccurrence[]; removals: string[]; rebuilt?: string[] }
  | { kind: 'unchanged' }
);

export interface ReadResult {
  /** The account's calendars, listed whole – a stored one missing here is gone. Absent: not listed in this read. */
  calendars?: SourceCalendar[];
  streams: CalendarStream[];
  /** Calendars that could not be read; their rows stay as they are. */
  failed?: Array<{ calendarId: string; error: unknown }>;
  /** What the provider keeps of this read beside the rows – run inside the same transaction. */
  keep?: () => void;
}

/** What a write left at the provider: the rows to add or change and to drop in one calendar (after a series change: the edited date, read back); `reread`: more changed than that, read the source again. */
export interface Landing {
  calendarId: string;
  upserts: SourceOccurrence[];
  removals: string[];
  rebuilt?: string[];
  reread?: boolean;
}

export interface WriteOptions {
  /** A repeating entry: only this occurrence (default) or the whole series. */
  scope?: SeriesScope;
}
export interface PutOptions extends WriteOptions {
  /** A new entry's calendar (default: the account's main writable one). */
  calendarId?: string;
  /** A new entry's stable id: the same id never makes a second entry. */
  clientId?: string;
}

export type { FreeBusy };

export interface Provider {
  /** Reads. Throws ReconnectNeeded (oauth-account.ts) when the sign-in is gone, a throttle's HttpFailure or WorkforceError('rate_limited'), else a WorkforceError with a user-safe sentence. */
  read(source: SourceRecord, request: ProviderRead): Promise<ReadResult>;
  /** Why `source` takes no writes now (a scope not granted, another PC writes …); undefined when put/remove/reply work. */
  cannotWrite?(source: SourceRecord): string | undefined;
  /**
   * Creates an entry (no `row`), or changes the one `row` is the copy of if it is still the version `row.etag` names.
   * With attendees the calendar sends the invitations / updates.
   */
  put?(source: SourceRecord, input: MeetingInput, row?: CalendarEvent, options?: PutOptions): Promise<Landing>;
  /** Removes the entry `row` is the copy of, if unchanged (the organizer's removal cancels it for everyone; `reason` goes with it only where the provider supports conditional cancellation). */
  remove?(source: SourceRecord, row: CalendarEvent, options?: WriteOptions & { reason?: string }): Promise<Landing>;
  /** Answers an invitation (`scope` 'all': every date of it); a declined entry that left the calendar is in `removals`. */
  reply?(source: SourceRecord, row: CalendarEvent, answer: MeetingReply, comment?: string, options?: WriteOptions): Promise<Landing>;
  /** Other people's busy times by address in [from, to) (Microsoft getSchedule; undefined: not offered). */
  freeBusy?(source: SourceRecord, addresses: readonly string[], from: number, to: number): Promise<FreeBusy[]>;
  /** The source is being removed: drop its sign-in (best effort, never throws). */
  disconnect?(source: SourceRecord): Promise<void>;
}

/** A provider whose account connects through the system browser (Google, Microsoft). */
export interface SignInProvider extends Provider {
  /** The configured OAuth client id (undefined: none – the connect is refused with the way that works then). */
  clientId(): string | undefined;
  /** Opens the consent; the source appears (or is renewed) once the person agreed there. */
  connect(ownerId: string, clientId?: string): Promise<{ authUrl: string }>;
  /** A consent is open in the browser. */
  readonly waiting: boolean;
  /** The last consent's failure (a user-safe sentence), until the next one starts or succeeds. */
  readonly lastError?: string;
  stop(): void;
}

/** What every provider is built with (`new X(deps)`). */
export interface ProviderDeps {
  s: SourcesDeps;
  repo: SourcesRepo;
  rows: SourceRows;
  fetch: FetchFn;
  env: Readonly<Record<string, string | undefined>>;
  timers?: Timers;
  loopback?: LoopbackServerFactory;
  /** The one rule for who may change a Google account (calendar/writer.ts): every Google change asks it. */
  writer: CalendarWriter;
  /** The profile zone all day math uses. */
  zone(): string;
  /** A source changed (status, rows, a new one): tell the owner's views. */
  changed(): void;
  /** A consent finished: the new or renewed source syncs now. */
  connected(sourceId: string): void;
}
