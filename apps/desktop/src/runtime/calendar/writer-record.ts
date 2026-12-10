// The synced record that says which one PC writes to a person's Google account (task 24.4.85): every PC of the owner
// keeps ONE unit per (owner, Google account, PC) – a unit is written only by its own PC, so two PCs that choose a writer
// at the same time leave two units, never one that silently beats the other (the sync's newest-wins rule only ever
// compares versions of one writer's own unit). A unit holds this PC's proposal (writer, nonce, time), its ack (the nonce it
// saw and accepts), the nonces it cleared by choosing again, and – when the PC dropped its Google connection – a tombstone.
// `rev` counts the unit's own changes: a unit with a lower rev than the one here never replaces it, whatever its sync
// version or clock, so a stale copy cannot bring back what a removal ended. Tokens and calendar data never go in a unit.
// Owns: the unit's shape, its kv storage (kv 'calendar-writer', the sync kind reads and writes through here), the merge rule
// and the confirmation rule (summarize). Never: decides who may write now (writer.ts), sends or stamps a unit.

import type { RuntimeServices } from '../contracts.ts';
import { KvRepo } from '../store/kv.ts';

const NS = 'calendar-writer';
/** Nonces a PC remembers having cleared (a re-choice clears every nonce it saw). */
const MAX_CLEARED = 20;
const MAX_TEXT = 400;

export interface Proposal { writer: string; nonce: string; at: number }
/** One PC's part of the record for one Google account; `device` is that PC's public key. */
export interface WriterUnit {
  owner: string;
  identity: string;
  device: string;
  rev: number;
  proposal?: Proposal;
  ack?: string;
  cleared?: string[];
  /** This PC dropped its Google connection (`revoked`: Google confirmed the access token is revoked). */
  removed?: { at: number; revoked: boolean };
}

/** What the units of one account say, seen from a PC that knows the `required` PCs (public keys). */
export type Summary =
  | { state: 'none' }
  | { state: 'conflict'; nonces: string[] }
  | { state: 'gone'; writer: string }
  | { state: 'unconfirmed'; writer: string; nonce: string; missing: string[] }
  | { state: 'confirmed'; writer: string; nonce: string };

/** The canonical identity of a Google connection: its account address as the connection stored it (lower case); undefined: not known. */
export function identityOf(address: string | undefined): string | undefined {
  const value = address?.trim().toLowerCase();
  return value && value.length <= 320 && /^[^\s@]+@[^\s@]+$/.test(value) ? value : undefined;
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
    && (proposal === undefined || (text(proposal.writer) && text(proposal.nonce) && finite(proposal.at)))
    && (state.ack === undefined || text(state.ack))
    && (cleared === undefined || (Array.isArray(cleared) && cleared.length <= MAX_CLEARED && cleared.every(text)))
    && (removed === undefined || (finite(removed.at) && typeof removed.revoked === 'boolean'));
  if (!ok) throw new Error('not a calendar writer unit');
  return {
    owner: named.owner, identity: named.identity, device: named.device, rev: state.rev as number,
    ...(proposal ? { proposal: { writer: proposal.writer, nonce: proposal.nonce, at: proposal.at } } : {}),
    ...(state.ack !== undefined ? { ack: state.ack as string } : {}),
    ...(cleared ? { cleared: [...(cleared as string[])] } : {}),
    ...(removed ? { removed: { at: removed.at, revoked: removed.revoked } } : {}),
  };
}

/** The proposals nobody cleared: one writer's choice each. */
export function activeProposals(units: readonly WriterUnit[]): Proposal[] {
  const cleared = new Set(units.flatMap((unit) => unit.cleared ?? []));
  return units.flatMap((unit) => (unit.removed || !unit.proposal || cleared.has(unit.proposal.nonce) ? [] : [unit.proposal]));
}

/**
 * Whether the account's writer is settled: exactly one proposal nonce nobody cleared, its writer one of the `required`
 * PCs, and every required PC (but one that dropped its connection) has acked that nonce. Two nonces: a conflict.
 */
export function summarize(units: readonly WriterUnit[], required: readonly string[]): Summary {
  const found = activeProposals(units);
  const nonces = [...new Set(found.map((proposal) => proposal.nonce))];
  if (!nonces.length) return { state: 'none' };
  if (nonces.length > 1) return { state: 'conflict', nonces };
  const proposal = found[0];
  if (!required.includes(proposal.writer)) return { state: 'gone', writer: proposal.writer };
  const byDevice = new Map(units.map((unit) => [unit.device, unit]));
  const missing = required.filter((device) => { const unit = byDevice.get(device); return !unit?.removed && unit?.ack !== proposal.nonce; });
  return missing.length ? { state: 'unconfirmed', writer: proposal.writer, nonce: proposal.nonce, missing } : { state: 'confirmed', writer: proposal.writer, nonce: proposal.nonce };
}

type Listener = (key: string) => void;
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
  private readonly s: Pick<RuntimeServices, 'db' | 'clock'>;
  constructor(s: Pick<RuntimeServices, 'db' | 'clock'>) { this.s = s; this.kv = new KvRepo(s.db); }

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
  private mine(owner: string, identity: string, device: string, change: (unit: WriterUnit) => WriterUnit): WriterUnit {
    const key = unitKey(owner, identity, device);
    const before = this.get(key) ?? { owner, identity, device, rev: 0 };
    const next = { ...change({ ...before }), rev: before.rev + 1 };
    this.kv.set(NS, key, next, this.s.clock.now());
    for (const listener of listeners.get(this.s.db) ?? []) listener(key);
    return next;
  }

  /** This PC chooses `writer` (a PC's key) for the account: every proposal it can see is cleared, its own ack is the new nonce. */
  propose(owner: string, identity: string, device: string, writer: string, nonce: string): WriterUnit {
    const seen = activeProposals(this.units(owner, identity)).map((proposal) => proposal.nonce);
    return this.mine(owner, identity, device, ({ removed: _removed, proposal: _old, ...unit }) => ({
      ...unit, proposal: { writer, nonce, at: this.s.clock.now() }, ack: nonce, cleared: [...new Set([...(unit.cleared ?? []), ...seen])].slice(-MAX_CLEARED),
    }));
  }

  /** This PC acks the one proposal it sees (nothing when it sees none or two, already acked it, or dropped its connection). */
  ack(owner: string, identity: string, device: string): boolean {
    const nonces = [...new Set(activeProposals(this.units(owner, identity)).map((proposal) => proposal.nonce))];
    const own = this.get(unitKey(owner, identity, device));
    if (nonces.length !== 1 || own?.removed || own?.ack === nonces[0]) return false;
    this.mine(owner, identity, device, (unit) => ({ ...unit, ack: nonces[0] }));
    return true;
  }

  /** This PC dropped its Google connection: its proposal and ack go, a tombstone stays (`revoked`: Google confirmed the token is revoked). */
  withdraw(owner: string, identity: string, device: string, revoked: boolean): WriterUnit {
    return this.mine(owner, identity, device, ({ proposal: _proposal, ack: _ack, ...unit }) => ({ ...unit, removed: { at: this.s.clock.now(), revoked } }));
  }

  /** This PC connected the account again: its tombstone ends (it acks the proposal it sees next). */
  reinstate(owner: string, identity: string, device: string): boolean {
    const own = this.get(unitKey(owner, identity, device));
    if (!own?.removed) return false;
    this.mine(owner, identity, device, ({ removed: _removed, ...unit }) => unit);
    return true;
  }
}
