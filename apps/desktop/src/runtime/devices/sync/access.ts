// Who may have and who may change which unit (identity-sync §3.2/§3.5, P6) – decided by users, never by the device or the
// link: `mayHave(kind, unit, to)` – a CEO user everything; a member their chats (from their join, or the whole history when
// the chat shares it), their messages and tasks, every agent, the plans shared with the whole company (plan-peers.ts),
// and the names of users and devices (the numbers lists); a person's own devices the same as each other; the company's
// secrets, settings, data files and push subscriptions with their keys only CEO users' PCs (never a phone, never a
// member's device); the side pane a person's own PCs; plan readings and logins the PCs that share the plan (P6b: `beside`,
// one rule both ways). `inWindow`: a
// phone or browser keeps a window (recent lines, open tasks, people, devices) – older lines come by RPC (P8).
// `claimable`: a device that holds only part of what the receiver may have claims only its own sources ("with these you
// have everything I have" would hand the receiver an incomplete vector otherwise): a phone its own device's, a member's
// device its user's. `whole`: two CEO users' PCs, where a digest may stand for a state (digest.ts). `taken`: what arrives
// from a member's device is checked here like a line from their phone – their
// own lines, chats they started with company agents, their tasks (employee.ts takenFrom) – and a user or device entry
// only when it is new or the sender renames itself (§3.2 Authority: roles, managers and removals only from a CEO user).
// The person's perspective (people/perspective.ts: 'human' is the person there, the CEO is 'owner') is translated on the
// way to a member's device and back (employee.ts asPerson). Decision P6 (30.11.2026): that translation goes once the rows
// carry user numbers (P4's converter) – then every id means the same person on every device and there is nothing to
// translate; until then it is this one hook, and the rest of the sync never sees it.
// Owns: these rules. Never: versions, sending, or writing a unit (the engine and the kinds).

import type { RuntimeServices } from '../../contracts.ts';
import type { DeviceEntry, UserEntry } from '../../numbers/types.ts';
import { asPerson, fromEmployer, goesBack, heldStatus, markOrigin, noteSent, takenFrom, theirMaker, type StatusMove } from './employee.ts';
import { KvRepo } from '../../store/kv.ts';
import { DevicesRepo } from '../repo.ts';
import '../../contracts/numbers.ts'; // services.numbers (module augmentation)
import { TABLE } from './tables.ts';
import { planShared } from './plan-peers.ts';
import { deviceOfSource, userOfSource } from './vector.ts';
import { sourceOf } from '../../../shared/stamp.ts';
import type { Peer, State, Wire } from './kinds/kind.ts';

/** This device as the sync sees it. */
export interface Self { id: string; device: DeviceEntry; user: UserEntry }
type Side = Pick<Peer, 'device' | 'user'>;

/** A phone's window: lines and finished tasks younger than this travel to it (P8 refines). */
export const WINDOW_MS = 14 * 24 * 60 * 60_000;
/** Kinds whose origin a person's devices pass on to each other (employee.ts markOrigin). */
const ORIGIN_KINDS = new Set(['conversations', 'tasks', 'agents', 'accounts']);
/** Kinds only CEO users' PCs exchange (the company's secrets and setup). */
const CEO_PCS: ReadonlySet<string> = new Set(['secrets', 'settings', 'file', 'push', 'vapid']);

const ceo = (user: UserEntry) => user.role === 'ceo';
const same = (a: Side, b: Side) => a.user.n === b.user.n;
/** A phone or a browser: it keeps a window and forwards only its own entries. */
export const windowed = (device: DeviceEntry): boolean => device.kind !== 'pc';
/** A unit as employee.ts reads it (a row as it travels). */
interface RowUnit { t: string; id: string; row?: State; gone?: true }
const unit = (wire: Pick<Wire, 'k' | 'id' | 's'>): RowUnit => (wire.s ? { t: wire.k, id: wire.id, row: wire.s } : { t: wire.k, id: wire.id, gone: true });

/**
 * A whole link: two CEO users' PCs of one company – each holds every unit as it is (no window, no person's terms, no
 * origin marks, no other company's numbers). Only there may a digest stand for a unit's state (digest.ts).
 */
export function whole(a: Side, b: Peer | Side): boolean {
  return !windowed(a.device) && !windowed(b.device) && !(b as Peer).foreign && !(b as Peer).asMember && ceo(a.user) && ceo(b.user);
}

/** Which sources a claim from `from` to `to` may cover (see the header). */
export function claimable(from: Side, to: Side): (source: string) => boolean {
  if (windowed(from.device)) return (source) => deviceOfSource(source) === from.device.n;
  if (ceo(from.user) || same(from, to)) return () => true;
  return (source) => userOfSource(source) === from.user.n;
}

/** Whether a phone's window holds this unit (recent lines, open or recent tasks, no memory rows). */
export function inWindow(kind: string, state: State | null, now: number): boolean {
  if (!state) return true;
  if (kind === 'knowledge') return false;
  if (kind === 'messages') return Number(state.created_at ?? 0) >= now - WINDOW_MS;
  if (kind === 'tasks') return !['done', 'dropped', 'cancelled'].includes(String(state.status)) || Number(state.updated_at ?? 0) >= now - WINDOW_MS;
  return true;
}

/**
 * The kinds that are no table rows (identity-sync P6b): whether they go between `a` (this device) and `b` – the same rule
 * both ways; undefined for a table's rows. The company's secrets, settings, data files and push subscriptions with their
 * keys: between CEO users' PCs only; the side pane: a person's own PCs; plan readings and logins: the PCs that share the
 * plan (plan-peers.ts planShared).
 */
function beside(s: RuntimeServices, wire: Pick<Wire, 'k' | 'id'>, a: Side, b: Side): boolean | undefined {
  if (wire.k === 'reads') return same(a, b); // the owner's read marks: their own devices only (B-078)
  if (CEO_PCS.has(wire.k)) return ceo(a.user) && ceo(b.user) && !windowed(a.device) && !windowed(b.device);
  if (wire.k === 'tabs') return same(a, b) && !windowed(a.device) && !windowed(b.device);
  if (wire.k === 'readings' || wire.k === 'logins') return !windowed(a.device) && !windowed(b.device) && planShared(s.db, s.accounts.get(wire.id), a, b);
  return undefined;
}

/**
 * P6c, an agent's record entry (kinds/record.ts) between this device (`self`) and `other`, `out` toward it: between CEO users'
 * PCs and a person's own PCs every one; to a member's device only the record of an agent the company moved there (its row
 * names that device), and nothing back from it (what the agent learns there stays there); never a phone.
 */
function recordGoes(s: RuntimeServices, wire: Pick<Wire, 'id'>, self: Side, other: Peer, out: boolean): boolean {
  if (windowed(self.device) || windowed(other.device)) return false;
  if (same(self, other) || (ceo(self.user) && ceo(other.user))) return true;
  const agentId = wire.id.split('/')[0];
  if (out) return ceo(self.user) && s.org.get(agentId)?.deviceId === other.id;
  return ceo(other.user) && fromEmployer(s.db, agentId);
}

/** Whether `to`'s user may have this unit as this device holds it. */
export function mayHave(s: RuntimeServices, wire: Pick<Wire, 'k' | 'id' | 's'>, self: Self, to: Peer): boolean {
  if (windowed(to.device) && !inWindow(wire.k, wire.s, s.clock.now())) return false;
  if (wire.k === 'users' || wire.k === 'devices') return true;
  if (wire.k === 'record') return recordGoes(s, wire, self, to, true);
  const other = beside(s, wire, self, to);
  if (other !== undefined) return other;
  const table = TABLE.get(wire.k);
  if (!table) return false;
  if (same(self, to)) return true; // a person's own devices hold the same
  if (ceo(to.user)) return ceo(self.user) || (Boolean(table.employee) && goesBack(unit(wire), companyPeer(s, wire, to), s.db, s.clock.now())); // from a member's device: their own part
  if (!ceo(self.user) || !table.employee) return false;
  return wire.s === null || table.employee(wire.s, to.user.ref, s.db);
}

/**
 * On a member's device: the company device a unit came from (employee.ts origin marks) stands for every device of a CEO
 * user – one company per device's data now – so their own part goes to whichever company device is linked, not only to
 * the one that delivered the chat.
 */
function companyPeer(s: RuntimeServices, wire: Pick<Wire, 'k' | 'id' | 's'>, to: Peer): string {
  const key = wire.k === 'messages' && typeof wire.s?.conversation_id === 'string' ? `conversations/${wire.s.conversation_id}` : `${wire.k}/${wire.id}`;
  const origin = new KvRepo(s.db).get<string>('sync.origin', key);
  if (!origin || origin === to.id) return to.id;
  const publicKey = new DevicesRepo(s.db).get(origin)?.publicKey;
  const device = publicKey ? s.numbers?.deviceByKey(publicKey) : undefined;
  return device && s.numbers?.user(device.user)?.role === 'ceo' ? origin : to.id;
}

/** The unit as it goes to `to`: in the person's terms for a member's device, with its origin for a person's own device. */
export function shapeOut(s: RuntimeServices, wire: Wire, self: Self, to: Peer): Wire {
  if (!wire.s || !TABLE.has(wire.k)) return wire;
  if (!ceo(to.user) && !same(self, to)) {
    const shaped = asPerson(unit(wire), to.user.ref, true, to.id, (id) => s.org.instructions(id));
    return { ...wire, s: shaped.row ?? wire.s };
  }
  if (same(self, to) && !ceo(self.user) && ORIGIN_KINDS.has(wire.k)) {
    const origin = new KvRepo(s.db).get<string>('sync.origin', `${wire.k}/${wire.id}`);
    if (origin) return { ...wire, o: origin };
  }
  return wire;
}

/** What arrives from `from`, as this device takes it: the unit in this device's terms, or undefined (not taken). */
export interface Taken { wire: Wire; moves: StatusMove[]; scoped: boolean; person?: string }

/** Checks and shapes one arriving unit (see the header); `moves`: a person's task status changes to run here. */
export function taken(s: RuntimeServices, wire: Wire, self: Self, from: Peer): Taken | undefined {
  const moves: StatusMove[] = [];
  if (windowed(from.device) && deviceOfSource(sourceOf(wire.v) ?? '') !== from.device.n) return undefined; // a phone forwards only its own entries
  if (wire.k === 'users' || wire.k === 'devices') return entryTaken(s, wire, from) ? { wire, moves, scoped: false } : undefined;
  if (wire.k === 'record') return recordGoes(s, wire, self, from, false) ? { wire, moves, scoped: false } : undefined;
  const other = beside(s, wire, self, from);
  if (other !== undefined) return other ? { wire, moves, scoped: false } : undefined;
  const table = TABLE.get(wire.k);
  if (!table) return undefined;
  if (same(self, from)) {
    if (wire.o && wire.o !== self.id && ORIGIN_KINDS.has(wire.k)) markOrigin(s.db, unit(wire), wire.o, s.clock.now()); // from my other device, with the company it came from
    return { wire, moves, scoped: false };
  }
  if (ceo(self.user) && ceo(from.user)) return { wire, moves, scoped: false };
  if (ceo(from.user)) { // this is a member's device: the company's part, marked as the company's
    if (!table.employee) return undefined;
    markOrigin(s.db, unit(wire), from.id, s.clock.now());
    return { wire, moves, scoped: true };
  }
  if (!ceo(self.user)) return undefined; // two members' devices share nothing directly
  const person = from.user.ref;
  const back = asPerson(unit(wire), person, false);
  if (!takenFrom(back, person, s.db, from.id)) return undefined;
  const held = heldStatus(s.db, theirMaker(s.db, back, person), moves, from.id);
  return { wire: { ...wire, s: held.row ?? null }, moves, scoped: false, person };
}

/** §3.2 Authority for a user or device entry from a member's device: a new entry (Accept), or the sender renaming itself. */
function entryTaken(s: RuntimeServices, wire: Wire, from: Peer): boolean {
  if (ceo(from.user)) return true;
  const numbers = s.numbers;
  const n = Number(wire.id);
  const before = wire.k === 'users' ? numbers?.user(n) : numbers?.device(n);
  if (!before) return Boolean(wire.s);
  if (wire.k !== 'devices' || n !== from.device.n || !wire.s) return false;
  const { name: _name, ...rest } = wire.s;
  const { name: _before, ...kept } = JSON.parse(JSON.stringify(before)) as State;
  return JSON.stringify(Object.entries(rest).sort()) === JSON.stringify(Object.entries(kept).sort());
}

/** After a batch reached `to`: the task statuses a member's device has now (employee.ts heldStatus compares with them). */
export function reached(s: RuntimeServices, wires: readonly Wire[], self: Self, to: Peer): void {
  if (ceo(self.user) && !ceo(to.user) && !same(self, to)) noteSent(s.db, to.id, wires.map(unit), s.clock.now());
}
