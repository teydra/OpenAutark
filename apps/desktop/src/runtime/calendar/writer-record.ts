// The synced record that says which one PC writes to a person's Google account (task 24.4.85): every PC of the owner
// keeps ONE unit per (owner, Google account, PC) – a unit is written only by its own PC, so two PCs that choose a writer
// at the same time leave two units, never one that silently beats the other (the sync's newest-wins rule only ever
// compares versions of one writer's own unit). A unit holds this PC's proposal (writer, nonce, time, the old writers the
// person confirmed cut off), its ack (the nonce it saw and accepts), the nonces it cleared by choosing again (only ones a
// unit still holds) and – when the PC dropped its Google connection – a tombstone. The account is a hash of the owner and
// Google's stable account id, never an address.
// `rev` counts the unit's own changes: a unit with a lower rev than the one here never replaces it, whatever its sync
// version or clock, so a stale copy cannot bring back what a removal ended. Tokens and calendar contents never go in a unit;
// only the Google id of the app calendar the PC writes to, so a PC that becomes the writer writes into the same one (Google
// lists an account's calendars only to a scope Autark does not ask for).
// Owns: the unit's shape, its kv storage (kv 'calendar-writer', the sync kind reads and writes through here), the merge rule
// and the confirmation rule (summarize). Never: decides who may write now (writer.ts), sends or stamps a unit.

import { createHash } from 'node:crypto';
import type { RuntimeServices } from '../contracts.ts';
import { KvRepo } from '../store/kv.ts';

const NS = 'calendar-writer';
/** Most nonces and PC keys one unit may hold (a bound for what arrives; a unit keeps only nonces some unit still holds). */
const MAX_LIST = 100;
const MAX_TEXT = 400;

/** `released`: PCs (public keys) that wrote before, are not linked any more and that the person confirmed cut off from the account. */
export interface Proposal { writer: string; nonce: string; at: number; released?: string[] }
/** One PC's part of the record for one Google account; `device` is that PC's public key. */
export interface WriterUnit {
  owner: string;
  identity: string;
  device: string;
  rev: number;
  proposal?: Proposal;
  ack?: string;
  cleared?: string[];
  /** This PC dropped its Google connection. */
  removed?: { at: number };
  /** The Google id of the app calendar "Autark" this PC wrote to for the account. */
  calendar?: string;
}

/** What the units of one account say, seen from a PC that knows the `required` PCs (public keys). */
export type Summary =
  | { state: 'none' }
  | { state: 'conflict'; nonces: string[] }
  | { state: 'gone'; writer: string }
  | { state: 'handover'; writer: string; old: string[] }
  | { state: 'unconfirmed'; writer: string; nonce: string; missing: string[] }
  | { state: 'confirmed'; writer: string; nonce: string };

/** The canonical identity of a Google connection: a hash of the owner and Google's stable account id (`sub`); undefined: not known. */
export function accountKeyOf(owner: string, subject: string | undefined): string | undefined {
  return subject ? createHash('sha256').update(`calendar-writer:${owner}\n${subject}`).digest('hex').slice(0, 32) : undefined;
}

const enc = (part: string) => encodeURIComponent(part);
const dec = (part: string) => { try { return decodeURIComponent(part); } catch { return part; } };
export const unitKey = (owner: string, identity: string, device: string): string => [owner, identity, device].map(enc).join('/');
const prefixOf = (owner: string, identity: string): string => `${enc(owner)}/${enc(identity)}/`;
/** The (owner, identity, device) a key names. */
export function parseKey(key: string): { owner: string; identity: string; device: string } | undefined {
  const parts = key.split('/');
  return parts.length === 3 && parts.every(Boolean) ? { owner: dec(parts[0]), identity: dec(parts[1]), device: dec(parts[2]) } : undefined;
}

const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** A unit as it came, or an Error when anything in it is not a unit of `key`. */
export function unitOf(key: string, state: Record<string, unknown>): WriterUnit {
  const named = parseKey(key);
  const proposal = state.proposal as Proposal | undefined;
  const removed = state.removed as WriterUnit['removed'];
  const cleared = state.cleared as unknown;
  const ok = named && state.owner === named.owner && state.identity === named.identity && state.device === named.device && Number.isSafeInteger(state.rev) && (state.rev as number) >= 0
    && (proposal === undefined || (text(proposal.writer) && text(proposal.nonce) && finite(proposal.at) && (proposal.released === undefined || (Array.isArray(proposal.released) && proposal.released.length <= MAX_LIST && proposal.released.every(text)))))
    && (state.ack === undefined || text(state.ack))
    && (cleared === undefined || (Array.isArray(cleared) && cleared.length <= MAX_LIST && cleared.every(text)))
    && (removed === undefined || finite(removed.at))
    && (state.calendar === undefined || text(state.calendar));
  if (!ok) throw new Error('not a calendar writer unit');
  return {
    owner: named.owner, identity: named.identity, device: named.device, rev: state.rev as number,
    ...(proposal ? { proposal: { writer: proposal.writer, nonce: proposal.nonce, at: proposal.at, ...(proposal.released?.length ? { released: [...proposal.released] } : {}) } } : {}),
    ...(state.ack !== undefined ? { ack: state.ack as string } : {}),
    ...(cleared ? { cleared: [...(cleared as string[])] } : {}),
    ...(removed ? { removed: { at: removed.at } } : {}),
    ...(state.calendar !== undefined ? { calendar: state.calendar as string } : {}),
  };
}

/** The proposals nobody cleared: one writer's choice each. */
export function activeProposals(units: readonly WriterUnit[]): Proposal[] {
  const cleared = new Set(units.flatMap((unit) => unit.cleared ?? []));
  return units.flatMap((unit) => (unit.removed || !unit.proposal || cleared.has(unit.proposal.nonce) ? [] : [unit.proposal]));
}

/** The PCs (public keys) any unit's proposal names as writer, cleared or not, that are not in `required` and that the active proposal did not release: they must hand over or be cut off. */
export function unlinkedWriters(units: readonly WriterUnit[], required: readonly string[], released: readonly string[] = []): string[] {
  const named = units.flatMap((unit) => (unit.removed || !unit.proposal ? [] : [unit.proposal.writer]));
  return [...new Set(named)].filter((device) => !required.includes(device) && !released.includes(device));
}

/**
 * Whether the account's writer is settled: exactly one proposal nonce nobody cleared, its writer one of the `required`
 * PCs, every required PC (but one that dropped its connection) has acked that nonce, and no PC that is not linked any more
 * still stands as a writer in a held proposal unless the person confirmed it cut off (`handover`). Two nonces: a conflict.
 */
export function summarize(units: readonly WriterUnit[], required: readonly string[]): Summary {
  const found = activeProposals(units);
  const nonces = [...new Set(found.map((proposal) => proposal.nonce))];
  if (!nonces.length) return { state: 'none' };
  if (nonces.length > 1) return { state: 'conflict', nonces };
  const proposal = found[0];
  if (!required.includes(proposal.writer)) return { state: 'gone', writer: proposal.writer };
  const old = unlinkedWriters(units, required, proposal.released);
  if (old.length) return { state: 'handover', writer: proposal.writer, old };
  const byDevice = new Map(units.map((unit) => [unit.device, unit]));
  const missing = required.filter((device) => { const unit = byDevice.get(device); return !unit?.removed && unit?.ack !== proposal.nonce; });
  return missing.length ? { state: 'unconfirmed', writer: proposal.writer, nonce: proposal.nonce, missing } : { state: 'confirmed', writer: proposal.writer, nonce: proposal.nonce };
}

type Listener = (key: string) => void;
type WriterServices = Pick<RuntimeServices, 'db' | 'clock'> & Partial<Pick<RuntimeServices, 'log'>>;
const listeners = new WeakMap<object, Set<Listener>>();

/** A local change of a unit (the sync kind stamps and sends it); returns the off switch. */
export function onUnitChange(db: object, listener: Listener): () => void {
  let set = listeners.get(db);
  if (!set) listeners.set(db, (set = new Set()));
  set.add(listener);
  return () => { set!.delete(listener); };
}

export class WriterRecord {
  private readonly kv: KvRepo;
  private readonly s: WriterServices;
  constructor(s: WriterServices) { this.s = s; this.kv = new KvRepo(s.db); }

  get(key: string): WriterUnit | undefined { return this.kv.get<WriterUnit>(NS, key); }
  has(key: string): boolean { return this.kv.has(NS, key); }
  keys(): string[] { return this.kv.list(NS, '').map(({ key }) => key); }
  units(owner: string, identity: string): WriterUnit[] { return this.kv.list<WriterUnit>(NS, prefixOf(owner, identity)).map(({ value }) => value); }
  /** Every account that has a unit here. */
  accounts(): Array<{ owner: string; identity: string }> {
    const seen = new Map<string, { owner: string; identity: string }>();
    for (const key of this.keys()) { const named = parseKey(key); if (named) seen.set(`${named.owner}/${named.identity}`, { owner: named.owner, identity: named.identity }); }
    return [...seen.values()];
  }

  /**
   * A unit that arrived: kept when its rev is above the one here. A lower or equal rev changes nothing (false) – a removal
   * stands against a stale copy of what came before it.
   */
  take(key: string, state: Record<string, unknown>): boolean {
    const incoming = unitOf(key, state);
    const local = this.get(key);
    if (local && local.rev >= incoming.rev) return false;
    this.kv.set(NS, key, incoming, this.s.clock.now());
    return true;
  }

  /** This PC's own unit, changed by `change` (rev up by one) and announced for the sync. */
  private mine(owner: string, identity: string, device: string, change: (unit: WriterUnit) => WriterUnit, afterCommit?: Array<() => void>): WriterUnit {
    const key = unitKey(owner, identity, device);
    const before = this.get(key) ?? { owner, identity, device, rev: 0 };
    const next = { ...change({ ...before }), rev: before.rev + 1 };
    const held = new Set([...this.units(owner, identity).filter((unit) => unit.device !== device), next].flatMap((unit) => (unit.proposal ? [unit.proposal.nonce] : [])));
    const cleared = (next.cleared ?? []).filter((nonce) => held.has(nonce)); // a cleared nonce no unit holds cannot come back
    if (cleared.length) next.cleared = cleared; else delete next.cleared;
    this.kv.set(NS, key, next, this.s.clock.now());
    for (const listener of listeners.get(this.s.db) ?? []) {
      if (!afterCommit) listener(key);
      else afterCommit.push(() => {
        // Deletion has committed. A failed sync listener must not prevent vault cleanup or other notifications.
        try { listener(key); } catch { this.s.log?.warn('calendar writer withdrawal listener failed'); }
      });
    }
    return next;
  }

  /**
   * This PC chooses `writer` (a PC's key) for the account: every proposal it can see is cleared, its own ack is the new nonce.
   * `released`: old writers (not linked any more) the person confirmed cut off; those of the proposals it replaces carry on.
   */
  propose(owner: string, identity: string, device: string, writer: string, nonce: string, released: readonly string[] = []): WriterUnit {
    const seen = activeProposals(this.units(owner, identity));
    const waived = [...new Set([...seen.flatMap((proposal) => proposal.released ?? []), ...released])];
    return this.mine(owner, identity, device, ({ removed: _removed, proposal: _old, ...unit }) => ({
      ...unit, proposal: { writer, nonce, at: this.s.clock.now(), ...(waived.length ? { released: waived } : {}) }, ack: nonce, cleared: [...new Set([...(unit.cleared ?? []), ...seen.map((proposal) => proposal.nonce)])],
    }));
  }

  /**
   * This PC acks the one proposal it sees (nothing when it sees none or two, already acked it, or dropped its connection). A
   * proposal of its own for another nonce goes with it: the old writer hands over by acking, and no longer names itself.
   */
  ack(owner: string, identity: string, device: string): boolean {
    const nonces = [...new Set(activeProposals(this.units(owner, identity)).map((proposal) => proposal.nonce))];
    const own = this.get(unitKey(owner, identity, device));
    const stale = own?.proposal !== undefined && own.proposal.nonce !== nonces[0];
    if (nonces.length !== 1 || own?.removed || (own?.ack === nonces[0] && !stale)) return false;
    this.mine(owner, identity, device, ({ proposal: old, ...unit }) => ({ ...unit, ...(old && old.nonce === nonces[0] ? { proposal: old } : {}), ack: nonces[0] }));
    return true;
  }

  /** This PC dropped its Google connection: its proposal and ack go, a tombstone stays. */
  withdraw(owner: string, identity: string, device: string, afterCommit: Array<() => void>): WriterUnit {
    return this.mine(owner, identity, device, ({ proposal: _proposal, ack: _ack, ...unit }) => ({ ...unit, removed: { at: this.s.clock.now() } }), afterCommit);
  }

  /** The app calendars the account's units name, this PC's first. */
  calendars(owner: string, identity: string, device: string): string[] {
    const units = this.units(owner, identity).sort((a, b) => Number(b.device === device) - Number(a.device === device));
    return [...new Set(units.flatMap((unit) => (unit.calendar ? [unit.calendar] : [])))];
  }

  /** This PC writes into the app calendar `calendar` (its unit says so when it said otherwise). */
  useCalendar(owner: string, identity: string, device: string, calendar: string): boolean {
    if (this.get(unitKey(owner, identity, device))?.calendar === calendar) return false;
    this.mine(owner, identity, device, (unit) => ({ ...unit, calendar }));
    return true;
  }

  /** This PC connected the account again: its tombstone ends (it acks the proposal it sees next). */
  reinstate(owner: string, identity: string, device: string): boolean {
    const own = this.get(unitKey(owner, identity, device));
    if (!own?.removed) return false;
    this.mine(owner, identity, device, ({ removed: _removed, ...unit }) => unit);
    return true;
  }
}
