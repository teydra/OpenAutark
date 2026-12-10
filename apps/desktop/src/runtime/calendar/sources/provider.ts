// One kind of connected calendar (29.11.2026, owner: "nicht nur Google Calendar, sondern alle möglichen Kalender"): the
// one seam between the sync (sources/index.ts) and a kind of account – ICS links (sources/ics.ts), Google
// (sources/google.ts), Microsoft = Outlook.com, Microsoft 365 and Teams meetings (sources/microsoft/), CalDAV = iCloud,
// Fastmail, Nextcloud, mailbox.org, Posteo, GMX, web.de and any other CalDAV server (sources/caldav/). A provider reads
// the sync window; when it can write it puts an entry into the person's main calendar, removes one, answers an
// invitation and reads other people's free/busy. Every write answers with the entry as the calendar has it now, which
// becomes the source's row at once (sources/apply.ts change) – the calendar stays the one source, the row its copy.
// A sign-in provider (Google, Microsoft) also opens its browser consent (sources/oauth-account.ts AccountConsent).
// Every provider gets the same ProviderDeps from the sources service and is built as `new X(deps)`.
// Owns: this seam and its shapes. Never: behaviour.

import type { CalendarEvent, FreeBusy, MeetingInput, MeetingReply } from '../../../shared/model/calendar.ts';
import type { Timers } from '../../../shared/flow/timers.ts';
import type { LoopbackServerFactory } from '../../apps/oauth/loopback.ts';
import type { CalendarWriter } from '../writer.ts';
import type { SourceOccurrence, SourceRows } from './apply.ts';
import type { FetchFn } from './http.ts';
import type { SourcesDeps } from './index.ts';
import type { SourceRecord, SourcesRepo } from './repo.ts';

/** [from, to) the sync reads (−7 … +60 days around today, local midnights). */
export interface SyncWindow { from: number; to: number }

/**
 * A read: the window's whole content (the rows become exactly it), or the changes since the last read (sync tokens).
 * `keep`: what the provider stores of this read (its next sync token) – run only once the rows are written, so a read
 * whose rows did not land is read again.
 */
export type ReadResult = ({ full: SourceOccurrence[] } | { upserts: SourceOccurrence[]; removals: string[] }) & { keep?: () => void };

export type { FreeBusy };

export interface Provider {
  /** Reads the window. Throws ReconnectNeeded (oauth-account.ts) when the sign-in is gone, a WorkforceError with a user-safe sentence otherwise. */
  read(source: SourceRecord, window: SyncWindow, zone: string): Promise<ReadResult>;
  /** Why `source` takes no writes now (a scope not granted, another PC writes …); undefined when put/remove/reply work. */
  cannotWrite?(source: SourceRecord): string | undefined;
  /**
   * Creates an entry in the person's main calendar (no `row`), or changes the one `row` is the copy of (an entry the person
   * organizes). With attendees the calendar sends the invitations / updates. Answers the entry as the calendar has it now.
   */
  put?(source: SourceRecord, input: MeetingInput, row?: CalendarEvent): Promise<SourceOccurrence>;
  /** Removes the entry `row` is the copy of (the organizer's removal cancels it for everyone; `reason` goes with it where the calendar takes one – Microsoft). */
  remove?(source: SourceRecord, row: CalendarEvent, reason?: string): Promise<void>;
  /** Answers an invitation; the entry as it is now, or undefined when it left the calendar (a decline). */
  reply?(source: SourceRecord, row: CalendarEvent, answer: MeetingReply, comment?: string): Promise<SourceOccurrence | undefined>;
  /** Other people's busy times by address in [from, to) (Microsoft getSchedule; undefined: not offered). */
  freeBusy?(source: SourceRecord, addresses: readonly string[], from: number, to: number): Promise<FreeBusy[]>;
  /** The source is being removed: drop its sign-in (best effort, never throws). True: the provider confirmed the token revoked (Google). */
  disconnect?(source: SourceRecord): Promise<boolean | void>;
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
  /** This PC's id. */
  selfPc(): string;
  /** The one rule for who may change a Google account (calendar/writer.ts): every Google change asks it. */
  writer: CalendarWriter;
  /** The profile zone all day math uses. */
  zone(): string;
  /** A source changed (status, rows, a new one): tell the owner's views. */
  changed(): void;
  /** A consent finished: the new or renewed source syncs now. */
  connected(sourceId: string): void;
}
