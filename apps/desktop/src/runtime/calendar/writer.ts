// The one rule for who may change a person's Google Calendar (task 24.4.85): `canWrite(source)` answers {ok} on the one PC
// the owner's PCs confirmed – and only there – else {ok:false, reason} in one plain line. Every Google mutation goes
// through it: GoogleApi enters it before each POST, PUT, PATCH and DELETE and leaves it after (sources/google-api.ts; a PC
// does not ack a new writer while a change of its own is still in flight), the mirror and the AI's writes ask it for the
// sentence (google-mirror.ts, google.ts cannotWrite). Reading never asks.
// The record behind it (writer-record.ts, synced between the owner's PCs as kind 'calendar-writer'): confirmed on this PC =
// one proposal nobody cleared, acked by every linked PC of the owner. Unknown, unconfirmed, two proposals, or this PC not
// the writer: read only. No PC takes over, designates itself offline or counts as writer for being home, first online or
// first to arrive; only `choose` (the person or an agent, every PC on) proposes again – except the owner's only PC, which
// is the writer of its own accounts once it knows the account.
// A writer that is not linked any more stays named in the held units: choosing again then needs the person's word that
// that PC is cut off (Autark's access removed in the Google account, or the PC wiped) – else it could still write.
// Owns: the rule, the PC list it reads (numbers + devices), the choose/withdraw steps. Never: tokens, calendar data, a send.

import { randomUUID } from 'node:crypto';
import { WorkforceError } from '../../shared/errors.ts';
import type { WriterPc, WriterStatus } from '../../shared/model/calendar.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { DeviceRecord } from '../devices/repo.ts';
import type { SourceRecord, SourcesRepo } from './sources/repo.ts';
import { accountKeyOf, activeProposals, summarize, unlinkedWriters, WriterRecord } from './writer-record.ts';

export type WriteCheck = { ok: true } | { ok: false; reason: string };

/** A Google change that was refused before anything was sent: this PC is not the confirmed writer (its message is the reason). */
export class WriteRefused extends WorkforceError {
  constructor(reason: string) { super('unavailable', reason); }
}

export type WriterDeps = Pick<RuntimeServices, 'db' | 'clock'> & Partial<Pick<RuntimeServices, 'numbers' | 'devices' | 'bus' | 'log'>>;

export type { WriterPc, WriterStatus };

export const waiting = (names: readonly string[]): string => `Waiting for ${names.join(', ') || 'your other PC'} to confirm which PC writes to Google Calendar. Open Autark there.`;
export const CONFLICT = 'Two PCs chose a writer at once – choose the writer again.';
const NONE = 'No PC is chosen yet to write to Google Calendar. Choose one PC (calendar.connect, action writer).';
/** What the person does before another PC may write when the old writer is not linked any more (the rule's way out; the tool says it too). */
export const CUT_OFF = "A PC that wrote to Google Calendar before is not linked any more and has not handed over. First cut it off: remove Autark's access in your Google account (myaccount.google.com/permissions) or wipe that PC. Then choose the writer again and confirm that (cutOff). Removing Autark's access in Google also ends the new writer's sign-in, so that PC has to connect Google Calendar again before it writes (the same Google account: nothing else changes).";
const GONE = `The PC chosen to write to Google Calendar is not linked any more. ${CUT_OFF}`;
const UNKNOWN_ACCOUNT = 'Autark does not know which Google account this is. Connect Google Calendar again once (calendar.connect, action google).';
export const CONNECT_ONCE = 'Connect Google again once so Autark can learn which Google account to sync.';
const UNKNOWN_PCS = 'This PC cannot tell which of your PCs writes to Google Calendar yet, so it only reads.';

interface Pcs { self: WriterPc; all: WriterPc[] }

/** The owner's linked PCs as this PC knows them (the numbers list), self included; undefined before this PC has a number. */
export function linkedPcs(s: WriterDeps): Pcs | undefined {
  const numbers = s.numbers;
  const me = numbers?.self();
  const mine = me ? numbers!.device(me.device) : undefined;
  if (!numbers || !me || !mine) return undefined;
  const records = (s.devices?.list() ?? []) as DeviceRecord[];
  const online = (key: string): boolean => {
    const record = records.find((one) => one.publicKey === key);
    return Boolean(record && !record.self && s.devices?.online(record.id));
  };
  const make = (entry: { key: string; name: string }): WriterPc => ({ key: entry.key, name: entry.name, self: entry.key === mine.key, online: entry.key === mine.key || online(entry.key) });
  const all = numbers.devices().filter((entry) => entry.kind === 'pc' && entry.user === me.user && entry.removedAt === undefined).map(make);
  if (!all.some((pc) => pc.self)) all.push(make(mine));
  return { self: all.find((pc) => pc.self)!, all };
}

/** Google changes of each account that are on their way (by the account's key): the old writer's ack waits for them. */
const flights = new WeakMap<object, Map<string, number>>();
const inFlight = (s: WriterDeps, identity: string): number => flights.get(s.db)?.get(identity) ?? 0;

/** The one place this PC acks a proposal: not while a change of its own to the account is in flight (the ack would hand the writing over). */
function ackOwn(s: WriterDeps, record: WriterRecord, self: string, owner: string, identity: string): boolean {
  return inFlight(s, identity) === 0 && record.ack(owner, identity, self);
}

/** Acks the one proposal this PC sees for each account it has units of (a unit arrived, or this PC came up); not while a change of its own to that account is in flight. */
export function ackSeen(s: WriterDeps): number {
  const pcs = linkedPcs(s);
  if (!pcs) return 0;
  const record = new WriterRecord(s);
  let acked = 0;
  for (const { owner, identity } of record.accounts()) {
    if (ackOwn(s, record, pcs.self.key, owner, identity)) { acked++; s.bus?.emit('calendar.sources', { ownerId: owner }); }
  }
  return acked;
}

export class CalendarWriter {
  private readonly s: WriterDeps;
  private readonly repo: Pick<SourcesRepo, 'state' | 'get'>;
  readonly record: WriterRecord;

  constructor(s: WriterDeps, repo: Pick<SourcesRepo, 'state' | 'get'>) {
    this.s = s;
    this.repo = repo;
    this.record = new WriterRecord(s);
  }

  /** The account a source is: a hash of its owner and Google's account id, taken at connect (undefined: not known). */
  identity(source: SourceRecord): string | undefined {
    return accountKeyOf(source.ownerId, this.repo.state(source.id).account);
  }

  /** Whether this PC may change the Google account of `source` now – the rule every Google write asks. */
  canWrite(source: SourceRecord): WriteCheck {
    const status = this.status(source);
    return status.canWrite ? { ok: true } : { ok: false, reason: status.reason ?? UNKNOWN_PCS };
  }

  status(given: SourceRecord): WriterStatus {
    const source = this.repo.get(given.id) ?? given;
    const pcs = linkedPcs(this.s);
    const identity = this.identity(source);
    const refuse = (state: WriterStatus['state'], reason: string, writer?: WriterPc): WriterStatus => ({ state, canWrite: false, reason, pcs: pcs?.all ?? [], ...(writer ? { writer } : {}) });
    if (source.kind !== 'google') return refuse('unknown', 'This is not a Google calendar.');
    if (!pcs) return refuse('unknown', UNKNOWN_PCS);
    if (!identity) return refuse('unknown', UNKNOWN_ACCOUNT);
    const summary = summarize(this.record.units(source.ownerId, identity), pcs.all.map((pc) => pc.key));
    if (summary.state === 'none') return refuse('none', NONE);
    if (summary.state === 'conflict') return refuse('conflict', CONFLICT);
    if (summary.state === 'gone') return refuse('gone', GONE);
    const writer = pcs.all.find((pc) => pc.key === summary.writer)!;
    if (summary.state === 'handover') return refuse('handover', CUT_OFF, writer);
    if (summary.state === 'unconfirmed') return refuse('unconfirmed', waiting(summary.missing.map((key) => pcs.all.find((pc) => pc.key === key)?.name ?? 'a PC')), writer);
    if (writer.self) return { state: 'confirmed', writer, canWrite: true, pcs: pcs.all };
    return refuse('confirmed', writer.online ? `Calendar changes run on ${writer.name}. Reading still works.` : `Calendar changes run on ${writer.name}, which is off right now. Reading still works.`, writer);
  }

  /**
   * The person or an agent chooses the PC that writes (default: this one): a proposal, cleared against every older one. Needs
   * every linked PC on, so each can ack it; the other PCs ack by themselves when it reaches them. A PC that wrote before and
   * is not linked any more must be cut off first: `cutOff` is the person's word that it is (it can never hand over).
   */
  choose(source: SourceRecord, writerKey?: string, cutOff = false): WriterStatus {
    const pcs = linkedPcs(this.s);
    const identity = this.identity(source);
    if (source.kind !== 'google') throw new WorkforceError('bad_request', 'Only a Google calendar has a writer PC.');
    if (!pcs) throw new WorkforceError('unavailable', UNKNOWN_PCS);
    if (!identity) throw new WorkforceError('unavailable', UNKNOWN_ACCOUNT);
    if (inFlight(this.s, identity)) throw new WorkforceError('unavailable', 'A change is still on its way, try again.'); // choosing acks the new writer at once
    const writer = writerKey ? pcs.all.find((pc) => pc.key === writerKey || pc.name === writerKey) : pcs.self;
    if (!writer) throw new WorkforceError('bad_request', `No linked PC of yours is called "${writerKey}".`);
    const off = pcs.all.filter((pc) => !pc.online);
    if (off.length) throw new WorkforceError('unavailable', `Choose the writer while all your PCs are on – ${off.map((pc) => pc.name).join(', ')} ${off.length > 1 ? 'are' : 'is'} off. Reading still works.`);
    const units = this.record.units(source.ownerId, identity);
    const required = pcs.all.map((pc) => pc.key);
    const gone = unlinkedWriters(units, required, activeProposals(units).flatMap((proposal) => proposal.released ?? []));
    if (gone.length && !cutOff) throw new WorkforceError('unavailable', CUT_OFF);
    this.record.propose(source.ownerId, identity, pcs.self.key, writer.key, randomUUID(), cutOff ? gone : []);
    if (cutOff && gone.length) this.s.log?.info('calendar writer: cut-off confirmed', { released: gone.length });
    this.s.log?.info('calendar writer chosen', { sourceId: source.id });
    return this.status(source);
  }

  /**
   * After a source read: the account is known – this PC ends its tombstone (a reconnect), acks what it sees and, as the
   * owner's only PC, is the writer of an account nobody chose a writer for.
   */
  settle(source: SourceRecord): void {
    const identity = this.identity(source);
    const pcs = linkedPcs(this.s);
    if (source.kind !== 'google' || !identity || !pcs) return;
    this.record.reinstate(source.ownerId, identity, pcs.self.key);
    if (pcs.all.length === 1 && summarize(this.record.units(source.ownerId, identity), [pcs.self.key]).state === 'none') this.record.propose(source.ownerId, identity, pcs.self.key, pcs.self.key, randomUUID());
    ackOwn(this.s, this.record, pcs.self.key, source.ownerId, identity);
  }

  /** Throws WriteRefused when this PC may not change the Google account of `source`. */
  assertWrite(source: SourceRecord): void {
    const check = this.canWrite(source);
    if (!check.ok) throw new WriteRefused(check.reason);
  }

  /**
   * The guard every Google change of `source` runs: refuses (WriteRefused) or lets the change go and returns the call to make
   * when it ended. While a change is in flight this PC does not ack another writer; the last one ending acks what waits.
   */
  enter(source: SourceRecord): () => void {
    this.assertWrite(source);
    const identity = this.identity(source)!;
    const count = flights.get(this.s.db) ?? new Map<string, number>();
    flights.set(this.s.db, count);
    count.set(identity, (count.get(identity) ?? 0) + 1);
    return () => {
      const left = (count.get(identity) ?? 1) - 1;
      if (left > 0) count.set(identity, left); else { count.delete(identity); ackSeen(this.s); }
    };
  }

  /** The app calendars the owner's PCs wrote to for the account of `source` (synced with the record), this PC's first. */
  appCalendars(source: SourceRecord): string[] {
    const identity = this.identity(source);
    const pcs = linkedPcs(this.s);
    return source.kind === 'google' && identity && pcs ? this.record.calendars(source.ownerId, identity, pcs.self.key) : [];
  }

  /** This PC writes the account of `source` into the app calendar `calendarId`: its unit tells the owner's other PCs. */
  useCalendar(source: SourceRecord, calendarId: string): void {
    const identity = this.identity(source);
    const pcs = linkedPcs(this.s);
    if (source.kind === 'google' && identity && pcs) this.record.useCalendar(source.ownerId, identity, pcs.self.key, calendarId);
  }

  /** This PC dropped the connection: a tombstone against any stale copy. */
  withdraw(source: SourceRecord, afterCommit: Array<() => void>): void {
    const identity = this.identity(source);
    const pcs = linkedPcs(this.s);
    if (source.kind === 'google' && identity && pcs) this.record.withdraw(source.ownerId, identity, pcs.self.key, afterCommit);
  }
}
