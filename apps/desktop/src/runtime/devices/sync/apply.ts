// What arrives from a linked device (identity-sync §3.5, P6): 'sync.have' (its vector at link-up – answered with this
// one's), 'sync.units' (units, and with the last call of a complete batch its claim) and 'sync.seen' (vectors passed on).
// Each unit is checked and shaped by access.ts, then applied in the fixed kind order when its version is newer than the
// one here (stamp.ts compareVersions: the larger logical time, then the newer `at`, then the larger stamp) – written with its stamp in one transaction,
// so its own service event finds nothing new and nothing echoes back – and passed on at once to the other linked devices.
// A removal is null, or – for a kind whose removal says what it removed (Kind.removal, a home file's vector) – a state that
// goes through the kind's write and is kept as a tombstone.
// A unit whose reference was not here is written again after the batch (it may have come in the same one). A unit that
// cannot be applied is never dropped silently: it is answered as failed (the sender logs it), and the claim raises that
// source only below it, so the next link-up brings it again. The claim raises this device's vector – only for the sources
// the sender may vouch for (access.ts claimable). The answer is this device's vector: the sender's receipt. While the
// first start's stamping runs, what arrives waits for it: a unit here has its version before another's is compared.
// Kept from the row sync: a member's line that arrives from their device is delivered here like a line from their phone, a line of the company's PC on a member's device likewise (line-wake.ts),
// their task status change runs the task service's path (follow-ups, wakes), the agent the company moved to their device
// takes its SYSTEM.md along (employee.ts takeSetup), and a device that joined retires its own untouched first-run Manager
// once the company's agents are here.
// Owns: receiving, applying and the claim. Never: sends (the engine pushes what won) or logs a unit's content.

import { WorkforceError } from '../../../shared/errors.ts';
import { compareVersions, isStamp, parseStamp, type Versioned } from '../../../shared/stamp.ts';
import { DevicesRepo } from '../repo.ts';
import { claimable, taken, type Taken } from './access.ts';
import { moveStatus, takeSetup } from './employee.ts';
import type { SyncEngine } from './engine.ts';
import { wakeOnLines } from './line-wake.ts';
import type { RefusedUnit } from './refusals.ts';
import { hashOf } from './units.ts';
import { only, vectorOf } from './vector.ts';
import { Refused, type Ctx, type Peer, type State, type Wire, type Written } from './kinds/kind.ts';

/** Units of one call at most (the sender's calls stay under ~1 MB). */
const MAX_UNITS = 20_000;
/** The longest key: an agent's id, ':' and a home project's path of at most 1024 characters (files/roots.ts). */
const MAX_KEY = 1100;

const errorText = (error: unknown) => String((error as Error)?.message ?? error);

/** A unit this device refused for good: logged once (its kind, key and name – never a value), kept out at this version, and no hole holds the claim below it, so the sender stops sending it until it changes. */
function refuse(engine: SyncEngine, wire: Wire, why: string, peer: string): void {
  const key = `${wire.k}/${wire.id}`;
  engine.holes.delete(key);
  engine.refused.set(key, wire.v);
  engine.s.log.warn('synced unit refused here – kept out until it is changed', { kind: wire.k, key: wire.id, ...(typeof wire.s?.label === 'string' ? { name: wire.s.label } : {}), peer, error: why });
}

function valid(engine: SyncEngine, raw: unknown): raw is Wire {
  const wire = raw as Wire;
  return Boolean(wire) && typeof wire.k === 'string' && engine.kinds.has(wire.k) && typeof wire.id === 'string' && wire.id.length > 0 && wire.id.length <= MAX_KEY
    && isStamp(wire.v) && typeof wire.at === 'number' && Number.isFinite(wire.at)
    && (wire.l === undefined || (Number.isSafeInteger(wire.l) && wire.l >= 0))
    && (wire.s === null || (Boolean(wire.s) && typeof wire.s === 'object' && !Array.isArray(wire.s)));
}

/** The device a call came from, or a refusal (unknown, removed, or without a number). */
function from(engine: SyncEngine, id: string): Peer {
  const peer = engine.peer(id);
  if (!peer) throw new WorkforceError('forbidden', 'This device takes no sync from that device.');
  return peer;
}

/** 'sync.have': the other side's vector at its link-up (and the vectors it knows); answered with this device's. */
export async function receiveHave(engine: SyncEngine, params: unknown, id: string): Promise<{ seen: Record<string, number>; all: Record<number, Record<string, number>>; caps: { draftLines: true } }> {
  const peer = from(engine, id);
  const value = (params ?? {}) as { seen?: unknown; all?: unknown };
  await engine.stamped; // what was here before the sync has its version before the other's is compared with it
  const self = engine.self();
  if (!self) throw new WorkforceError('unavailable', 'This device has no number yet.');
  const seen = vectorOf(value.seen);
  engine.gossip.mine(seen, self);
  if (engine.vectors.raise(peer.device.n, seen)) engine.gossip.grew();
  engine.gossip.merge(value.all, self);
  return { seen: engine.own(self), all: engine.vectors.all(), caps: { draftLines: true } };
}

/** 'sync.seen': vectors another device passed on. */
export function receiveSeen(engine: SyncEngine, params: unknown, id: string): { ok: true } {
  from(engine, id);
  engine.gossip.merge((params as { all?: unknown } | undefined)?.all);
  return { ok: true };
}

type Outcome = 'applied' | 'partial' | 'kept' | 'skipped';
const outcomeOf = (written: Written): Outcome => (written === 'kept' ? 'kept' : written ? 'partial' : 'applied');

/** 'sync.units': units (applied when they win, then passed on) and, with a complete batch, the sender's claim. */
export async function receiveUnits(engine: SyncEngine, params: unknown, id: string): Promise<{ seen: Record<string, number>; failed?: Array<{ k: string; id: string; why: string }>; refused?: RefusedUnit[] }> {
  const peer = from(engine, id);
  await engine.stamped;
  const self = engine.self();
  if (!self) throw new WorkforceError('unavailable', 'This device has no number yet.');
  const { s } = engine;
  const batch = (params ?? {}) as { units?: unknown; seen?: unknown };
  const raw = Array.isArray(batch.units) ? batch.units.slice(0, MAX_UNITS) : [];
  const rank = new Map(engine.order.map((name, index) => [name, index]));
  // In the kind order (what a unit names first), within a kind in the order they were made (a line's place here).
  const made = (wire: Wire) => (typeof wire.s?.created_at === 'number' ? wire.s.created_at : 0);
  const arrived = raw.filter((wire): wire is Wire => valid(engine, wire))
    .map((wire, index) => ({ wire, index })).sort((a, b) => (rank.get(a.wire.k)! - rank.get(b.wire.k)!) || made(a.wire) - made(b.wire) || a.index - b.index).map(({ wire }) => wire);
  const failed: Array<{ k: string; id: string; why: string }> = [];
  const fail = (wire: Wire, why: string) => {
    failed.push({ k: wire.k, id: wire.id, why });
    engine.holes.set(`${wire.k}/${wire.id}`, wire.v); // no claim passes it until it is here (or a newer version is)
    s.log.warn('synced unit not applied', { kind: wire.k, key: wire.id, peer: id, error: why });
  };
  const refusedNow: RefusedUnit[] = []; // the sender is told (refusals.ts): its person sees which entry was not copied
  const applied: Array<{ took: Taken; existed: boolean; ctx: Ctx }> = [];
  const partial: Array<{ took: Taken; ctx: Ctx }> = [];
  const kept: Wire[] = [];
  for (const wire of arrived) {
    let took: Taken | undefined;
    try { took = taken(s, wire, self, peer); } catch (error) { fail(wire, errorText(error)); continue; }
    if (!took) continue; // not this device's to take from there (access.ts) – its version stays the sender's business
    if (took.wire.k === 'files' && took.wire.d === 1) engine.drafts.note(took.wire);
    const local = engine.units.get(wire.k, wire.id);
    const ctx: Ctx = { s, first: took.wire.f === 1 && !took.person, from: peer, at: wire.at, ...(local ? { local: { v: local.v, at: local.at } } : {}) };
    const existed = engine.kinds.get(wire.k)!.has(wire.id);
    const outcome = await applyOne(engine, took.wire, ctx, existed);
    if (typeof outcome === 'object' && 'refused' in outcome) { refuse(engine, wire, outcome.refused, id); refusedNow.push({ k: wire.k, id: wire.id, v: wire.v }); continue; }
    if (typeof outcome === 'object') { fail(wire, outcome.failed); continue; }
    engine.holes.delete(`${wire.k}/${wire.id}`); // here now, or a version at least as new is
    if (outcome !== 'skipped') engine.refused.delete(`${wire.k}/${wire.id}`);
    if (outcome === 'skipped') continue;
    applied.push({ took, existed, ctx });
    if (outcome === 'partial') partial.push({ took, ctx });
    if (outcome === 'kept') kept.push(took.wire);
  }
  // A unit written without a reference that came later in the same batch is written again, once.
  for (const { took, ctx } of partial) {
    const kind = engine.kinds.get(took.wire.k)!;
    try { if (kind.async) await kind.write(took.wire.id, took.wire.s!, ctx, true); else s.db.tx(() => { void kind.write(took.wire.id, took.wire.s!, ctx, true); }); } catch (error) { s.log.warn('synced unit not completed', { kind: took.wire.k, key: took.wire.id, error: errorText(error) }); }
  }
  for (const { took, existed, ctx } of applied) announce(engine, took, existed, ctx, self.id);
  wakeOnLines(s, applied.filter(({ took, existed }) => took.scoped && took.wire.k === 'messages' && took.wire.s !== null && !existed).map(({ took }) => took.wire.id)); // the company's lines: delivered here (line-wake.ts)
  for (const { took } of applied) for (const move of took.moves) if (took.wire.k === 'tasks' && took.wire.id === move.id) moveStatus(s, move, took.person!);
  for (const { took } of applied) engine.push(took.wire, id);
  for (const wire of kept) engine.changed(wire.k, wire.id); // the merge kept something here: it goes back, to the sender too
  if (applied.some(({ took }) => took.wire.k === 'agents' && took.wire.f === 1 && peer.user.role === 'ceo')) retireSeed(engine, new DevicesRepo(s.db).get(id)?.pairedAt ?? s.clock.now());
  if (batch.seen !== undefined) {
    const claim = only(vectorOf(batch.seen), claimable(peer, self));
    for (const stamp of engine.holes.values()) { // a unit that failed here keeps its source below it, whoever claims
      const parts = parseStamp(stamp)!;
      const source = `${parts.user}.${parts.device}`;
      if (source in claim) claim[source] = Math.min(claim[source], parts.counter - 1);
    }
    if (engine.vectors.raise(self.device.n, claim)) engine.gossip.grew();
    for (const listener of engine.claims) { try { listener(id); } catch (error) { s.log.warn('claim listener failed', { peer: id, error: errorText(error) }); } }
  }
  return { seen: engine.own(self), ...(failed.length ? { failed } : {}), ...(refusedNow.length ? { refused: refusedNow } : {}) };
}

/**
 * The version order of an arriving change against the one here (> 0: it wins). Both from before the sync (at 0): the
 * version of the device that came first wins – the company's state over a joiner's, as "a fresh PC adopts the existing
 * setup" before; every device orders them the same, so they agree. Otherwise stamp.ts compareVersions.
 */
export function arrivingOrder(engine: Pick<SyncEngine, 'numbers'>, incoming: Versioned, local: Versioned): number {
  if (incoming.at !== 0 || local.at !== 0 || incoming.v === local.v) return compareVersions(incoming, local);
  const a = parseStamp(incoming.v);
  const b = parseStamp(local.v);
  if (!a || !b) return compareVersions(incoming, local);
  const age = (device: number) => engine.numbers.device(device)?.addedAt ?? Number.MAX_SAFE_INTEGER;
  return (age(b.device) - age(a.device)) || (b.device - a.device) || (b.user - a.user) || (b.counter - a.counter);
}

/** Writes one unit when it is newer than the version here; its index row in the same transaction (after the write for a kind read through the keychain). */
async function applyOne(engine: SyncEngine, wire: Wire, ctx: Ctx, existed: boolean): Promise<Outcome | { failed: string } | { refused: string }> {
  const local = engine.units.get(wire.k, wire.id);
  const kind = engine.kinds.get(wire.k)!;
  const hash = (state: State) => hashOf(kind.compared ? kind.compared(state) : state);
  const isGone = (state: State | null) => state === null || Boolean(kind.removal?.(state)); // a removal, plain or with its state (Kind.removal)
  if (local && arrivingOrder(engine, wire, local) <= 0) return 'skipped'; // here already, or older than the one here
  const key = `${wire.k}/${wire.id}`;
  if (engine.refused.get(key) === wire.v) return 'skipped'; // refused at this very version before (Refused)
  if (local && (isGone(wire.s) ? local.gone : !local.gone && local.h === hash(wire.s!))) { // the same state under another version (both held it before the sync): only the version moves
    engine.units.put(wire.k, wire.id, { v: wire.v, at: wire.at, l: wire.l, gone: local.gone, h: local.h });
    return 'skipped';
  }
  const v = wire.v;
  const keep = (state: State | undefined, gone: boolean) => { engine.units.put(wire.k, wire.id, { v, at: wire.at, l: wire.l, gone, h: state ? hash(state) : '' }); };
  engine.quiet.add(key);
  try {
    // 'kept': the version kept is the one that came – what is here now differs from it and goes back as this device's change.
    if (kind.async) {
      if (wire.s === null) { if (existed) await kind.drop(wire.id, ctx); keep(undefined, true); return 'applied'; }
      const written = await kind.write(wire.id, wire.s, ctx, existed);
      const state = written === 'kept' ? wire.s : (await kind.read(wire.id)) ?? wire.s;
      keep(state, isGone(state));
      return outcomeOf(written);
    }
    return engine.s.db.tx(() => {
      if (wire.s === null) {
        if (existed) void kind.drop(wire.id, ctx);
        keep(undefined, true);
        return 'applied' as const;
      }
      const written = kind.write(wire.id, wire.s, ctx, existed) as Written;
      const state = written === 'kept' ? wire.s! : (kind.read(wire.id) as State | undefined) ?? wire.s!;
      keep(state, isGone(state));
      return outcomeOf(written);
    });
  } catch (error) {
    return error instanceof Refused ? { refused: errorText(error) } : { failed: errorText(error) };
  } finally {
    engine.quiet.delete(key);
  }
}
/** The service event of an applied unit, and what follows from it here (see the header). */
function announce(engine: SyncEngine, took: Taken, existed: boolean, ctx: Ctx, self: string): void {
  const { s } = engine;
  const wire = took.wire;
  if (wire.s === null) return;
  try {
    if (took.scoped) takeSetup(s, { t: wire.k, id: wire.id, row: wire.s }, self); // the agent the company moved here: its SYSTEM.md (never throws)
    engine.kinds.get(wire.k)!.emit(wire.id, ctx, existed);
    // Written on a member's device, where no agent of this company runs: delivered here, like a line from their phone.
    if (took.person && wire.k === 'messages' && !existed) { const message = s.chats.message(wire.id); if (message) s.delivery.onMessage(message); }
  } catch (error) {
    s.log.warn('synced unit not announced', { kind: wire.k, key: wire.id, error: errorText(error) });
  }
}

/**
 * This device joined the company and its agents are here: its own first-run Manager, untouched (made here before the
 * link, template 'manager', no message from a person in its chats), is archived and its own chats removed – both travel
 * like any change – so the company keeps one chief of staff.
 */
function retireSeed(engine: SyncEngine, linkedAt: number): void {
  const { s } = engine;
  const db = s.db;
  const seed = db.get<{ id: string }>(
    `SELECT a.id FROM agents a WHERE a.device_id IS NULL AND a.archived_at IS NULL AND a.template = 'manager' AND a.created_at < ?
       AND NOT EXISTS (SELECT 1 FROM members x JOIN messages m ON m.conversation_id = x.conversation_id WHERE x.member_id = a.id AND m.author_kind = 'human')
     ORDER BY a.created_at LIMIT 1`, [linkedAt])?.id;
  if (!seed || !db.get('SELECT 1 FROM agents WHERE archived_at IS NULL AND id <> ?', [seed])) return;
  try {
    const chats = db.all<{ id: string }>(
      `SELECT conversation_id AS id FROM members WHERE member_id = ?
         AND conversation_id NOT IN (SELECT conversation_id FROM members WHERE kind = 'agent' AND member_id <> ?)`, [seed, seed]);
    s.org.archive(seed);
    for (const chat of chats) s.chats.remove(chat.id);
    s.log.info('own first-run Manager retired', { agentId: seed, chats: chats.length });
  } catch (error) {
    s.log.warn('own first-run Manager not retired', { agentId: seed, error: errorText(error) });
  }
}
