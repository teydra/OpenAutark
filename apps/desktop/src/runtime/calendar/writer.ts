// The one rule for who may change a person's Google Calendar (task 24.4.85): `canWrite(source)` answers {ok} on the one PC
// the owner's PCs confirmed – and only there – else {ok:false, reason} in one plain line. Every Google mutation goes
// through it: GoogleApi runs it before each POST, PUT, PATCH and DELETE (sources/google-api.ts), the mirror and the AI's
// writes ask it for the sentence (google-mirror.ts, google.ts cannotWrite). Reading never asks.
// The record behind it (writer-record.ts, synced between the owner's PCs as kind 'calendar-writer'): confirmed on this PC =
// one proposal nobody cleared, acked by every linked PC of the owner. Unknown, unconfirmed, two proposals, or this PC not
// the writer: read only. No PC takes over, designates itself offline or counts as writer for being home, first online or
// first to arrive; only `choose` (the person or an agent, every PC on) proposes again – except the owner's only PC, which
// is the writer of its own accounts once it knows the account.
// Owns: the rule, the PC list it reads (numbers + devices), the choose/withdraw steps. Never: tokens, calendar data, a send.

import { randomUUID } from 'node:crypto';
import { WorkforceError } from '../../shared/errors.ts';
import type { WriterPc, WriterStatus } from '../../shared/model/calendar.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { DeviceRecord } from '../devices/repo.ts';
import type { SourceRecord, SourcesRepo } from './sources/repo.ts';
import { identityOf, summarize, WriterRecord, type Summary } from './writer-record.ts';

export type WriteCheck = { ok: true } | { ok: false; reason: string };

/** A Google change that was refused before anything was sent: this PC is not the confirmed writer (its message is the reason). */
export class WriteRefused extends WorkforceError {
  constructor(reason: string) { super('unavailable', reason); }
}

export type WriterDeps = Pick<RuntimeServices, 'db' | 'clock'> & Partial<Pick<RuntimeServices, 'numbers' | 'devices' | 'bus' | 'log'>>;

export type { WriterPc, WriterStatus };

export const WAITING = 'Waiting for your other PC to confirm which one writes to Google Calendar.';
export const CONFLICT = 'Two PCs chose a writer at once – choose the writer again.';
const NONE = 'No PC is chosen yet to write to Google Calendar. Choose one PC (calendar.connect, action writer).';
const GONE = 'The PC chosen to write to Google Calendar is not linked any more. Choose the writer again.';
const UNKNOWN_ACCOUNT = 'Autark does not know yet which Google account this is, so it only reads for now. Sync once more.';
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

/** Acks the one proposal this PC sees for each account it has units of (a unit arrived, or this PC came up). */
export function ackSeen(s: WriterDeps): number {
  const pcs = linkedPcs(s);
  if (!pcs) return 0;
  const record = new WriterRecord(s);
  let acked = 0;
  for (const { owner, identity } of record.accounts()) if (record.ack(owner, identity, pcs.self.key)) { acked++; s.bus?.emit('calendar.sources', { ownerId: owner }); }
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

  /** The account a source is (undefined: not known yet). */
  identity(source: SourceRecord): string | undefined {
    return identityOf(this.repo.state(source.id).address);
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
    if (summary.state === 'unconfirmed') return refuse('unconfirmed', WAITING, writer);
    if (writer.self) return { state: 'confirmed', writer, canWrite: true, pcs: pcs.all };
    return refuse('confirmed', writer.online ? `Calendar changes run on ${writer.name}. Reading still works.` : `Calendar changes run on ${writer.name}, which is off right now. Reading still works.`, writer);
  }

  /**
   * The person or an agent chooses the PC that writes (default: this one): a proposal, cleared against every older one. Needs
   * every linked PC on, so each can ack it; the other PCs ack by themselves when it reaches them.
   */
  choose(source: SourceRecord, writerKey?: string): WriterStatus {
    const pcs = linkedPcs(this.s);
    const identity = this.identity(source);
    if (source.kind !== 'google') throw new WorkforceError('bad_request', 'Only a Google calendar has a writer PC.');
    if (!pcs) throw new WorkforceError('unavailable', UNKNOWN_PCS);
    if (!identity) throw new WorkforceError('unavailable', UNKNOWN_ACCOUNT);
    const writer = writerKey ? pcs.all.find((pc) => pc.key === writerKey || pc.name === writerKey) : pcs.self;
    if (!writer) throw new WorkforceError('bad_request', `No linked PC of yours is called "${writerKey}".`);
    const off = pcs.all.filter((pc) => !pc.online);
    if (off.length) throw new WorkforceError('unavailable', `Choose the writer while all your PCs are on – ${off.map((pc) => pc.name).join(', ')} ${off.length > 1 ? 'are' : 'is'} off. Reading still works.`);
    this.record.propose(source.ownerId, identity, pcs.self.key, writer.key, randomUUID());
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
    this.record.ack(source.ownerId, identity, pcs.self.key);
  }

  /** Throws WriteRefused when this PC may not change the Google account of `source` – the guard every Google call of that source runs. */
  assertWrite(source: SourceRecord): void {
    const check = this.canWrite(source);
    if (!check.ok) throw new WriteRefused(check.reason);
  }

  /**
   * The account is gone from every linked PC and Google confirmed each token revoked – the only time a removal may be called
   * done everywhere. Takes the account itself (owner + address), not a source row: the row is gone by then.
   */
  removedEverywhere(owner: string, address: string): boolean {
    const identity = identityOf(address);
    const pcs = linkedPcs(this.s);
    if (!identity || !pcs) return false;
    const units = this.record.units(owner, identity);
    return pcs.all.every((pc) => units.some((unit) => unit.device === pc.key && unit.removed?.revoked === true));
  }

  /** This PC dropped the connection: a tombstone against any stale copy; `revoked`: Google confirmed the token is revoked. */
  withdraw(source: SourceRecord, revoked: boolean): void {
    const identity = this.identity(source);
    const pcs = linkedPcs(this.s);
    if (source.kind === 'google' && identity && pcs) this.record.withdraw(source.ownerId, identity, pcs.self.key, revoked);
  }
}
