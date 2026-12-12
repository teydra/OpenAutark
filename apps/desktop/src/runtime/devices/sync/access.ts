// Who may have and who may change which unit (identity-sync §3.2/§3.5, P6) – decided by users, never by the device or the
// link: `mayHave(kind, unit, to)` – a CEO user everything; a member their chats (from their join, or the whole history when
// the chat shares it), their messages and tasks, every agent, the plans shared with the whole company (plan-peers.ts),
// and the names of users and devices (the numbers lists); a person's own devices the same as each other; the company's
// secrets, settings, data files and push subscriptions with their keys only CEO users' PCs (never a phone, never a
// member's device); the side pane a person's own PCs; plan readings and logins the PCs that share the plan; an agent's
// home project and browser sign-ins only its homes (P6b, 02.12.2026: `beside`, one rule both ways). A phone or browser keeps a window (recent lines, open tasks, people, devices – shared/window.ts, the
// one rule the phone's own store keeps too) – older lines come by RPC (P8).
// `claimable`: a device that holds only part of what the receiver may have claims only its own sources ("with these you
// have everything I have" would hand the receiver an incomplete vector otherwise): a phone its own device's, a member's
// device its user's. `whole`: two CEO users' PCs, where a digest may stand for a state (digest.ts). `taken`: what arrives
// from a member's device is checked here like a line from their phone – their
// own lines, chats they started with company agents, their tasks (employee.ts takenFrom) – and a user or device entry
// only when it is new or the sender renames itself (§3.2 Authority: roles, managers and removals only from a CEO user).
// The person's perspective (people/perspective.ts: 'human' is the person there, the CEO is 'owner') is swapped on the way
// to a member's device and back (employee.ts asPerson). P6 meant it to go "once the rows carry user numbers"; decided
// 02.12.2026 (one company): it stays, because they never will – P4 keeps every id for ever, and in a row 'human' is the
// person of the device that holds it: the runtime reads it so in 141 files (wakes, to-dos, My day, notifications), the UI
// in 60, agents' memory files say it (4 on company-4). Dropping the swap means renumbering 'human' and the person's id in
// every member device's rows and files (company-4 alone: 66 lines, 12 chats, 30 memberships, its tasks) – the second id
// P4 refused – or teaching each of those places who "me" is. It is no table: one pure pair (viewId/realId) at the two
// places a person meets another person's data – this hook and a person's session on another user's device (rpc/actor.ts).
// The users and devices lists are the one place in company terms on every device (numbers/entries.ts reads them so).
// Owns: these rules. Never: versions, sending, or writing a unit (the engine and the kinds).

import type { RuntimeServices } from '../../contracts.ts';
import type { DeviceEntry, UserEntry } from '../../numbers/types.ts';
import { asPerson, fromEmployer, goesBack, heldStatus, markOrigin, noteSent, takenFrom, theirMaker, type StatusMove } from './employee.ts';
import { KvRepo } from '../../store/kv.ts';
import { DevicesRepo } from '../repo.ts';
import '../../contracts/numbers.ts'; // services.numbers (module augmentation)
import { TABLE } from './tables.ts';
import { planShared } from './plan-peers.ts';
import { homePeers } from '../files/index.ts';
import { deviceOfSource, userOfSource } from './vector.ts';
import { sourceOf } from '../../../shared/stamp.ts';
import { inWindow } from '../../../shared/window.ts';
import type { Peer, State, Wire } from './kinds/kind.ts';

/** This device as the sync sees it. */
export interface Self { id: string; device: DeviceEntry; user: UserEntry }
type Side = Pick<Peer, 'device' | 'user'>;

/** Kinds whose origin a person's devices pass on to each other (employee.ts markOrigin). */
const ORIGIN_KINDS = new Set(['conversations', 'tasks', 'agents', 'accounts']);
/** Kinds only CEO users' PCs exchange (the company's secrets and setup). */
const CEO_PCS: ReadonlySet<string> = new Set(['secrets', 'settings', 'file', 'push', 'vapid']);
/** Kinds only an agent's homes exchange: its home project and its browser sign-ins (key '<agent>…'). */
const HOMES: ReadonlySet<string> = new Set(['home', 'browser']);

const ceo = (user: UserEntry) => user.role === 'ceo';
const same = (a: Side, b: Side) => a.user.n === b.user.n;
/** A phone or a browser: it keeps a window and forwards only its own entries. */
export const windowed = (device: DeviceEntry): boolean => device.kind !== 'pc';
/** A unit as employee.ts reads it (a row as it travels). */
interface RowUnit { t: string; id: string; row?: State; gone?: true }
const unit = (wire: Pick<Wire, 'k' | 'id' | 's'>): RowUnit => (wire.s ? { t: wire.k, id: wire.id, row: wire.s } : { t: wire.k, id: wire.id, gone: true });

/**
 * A whole link: two CEO users' PCs of one company – each holds every unit as it is (no window, no person's terms, no
 * origin marks). Only there may a digest stand for a unit's state (digest.ts).
 */
export function whole(a: Side, b: Side): boolean {
  return !windowed(a.device) && !windowed(b.device) && ceo(a.user) && ceo(b.user);
}

/** Which sources a claim from `from` to `to` may cover (see the header). */
export function claimable(from: Side, to: Side): (source: string) => boolean {
  if (windowed(from.device)) return (source) => deviceOfSource(source) === from.device.n;
  if (ceo(from.user) || same(from, to)) return () => true;
  return (source) => userOfSource(source) === from.user.n;
}

/**
 * The kinds that are no table rows (identity-sync P6b): whether they go between `a` (this device) and `b` – the same rule
 * both ways; undefined for a table's rows. The company's secrets, settings, data files and push subscriptions with their
 * keys: between CEO users' PCs only; the side pane: a person's own PCs; plan readings and logins: the PCs that share the
 * plan (plan-peers.ts planShared).
 */
function beside(s: RuntimeServices, wire: Pick<Wire, 'k' | 'id'>, a: Side, b: Peer): boolean | undefined {
  if (wire.k === 'reads') return same(a, b); // the owner's read marks: their own devices only (B-078)
  if (HOMES.has(wire.k)) return !windowed(a.device) && !windowed(b.device) && homePeers(s, wire.id.split(/[:@]/)[0]).includes(b.id); // an agent's homes, both ways (files/roots.ts)
  if (CEO_PCS.has(wire.k)) return ceo(a.user) && ceo(b.user) && !windowed(a.device) && !windowed(b.device);
  if (wire.k === 'tabs' || wire.k === 'calendar_writer') return same(a, b) && !windowed(a.device) && !windowed(b.device); // the calendar's writer record: the person's own PCs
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

/**
 * What a peer's `sync.have` answer says it knows, kept on its device row: a phone's page has no other way to say it
 * (ui/pwa/units.ts), and a PC just updated is known before the first unit goes (its DeviceCaps say it too, mesh.ts).
 */
export function heardCaps(s: RuntimeServices, peerId: string, caps: unknown): void {
  if ((caps as { draftLines?: unknown } | undefined)?.draftLines !== true) return;
  const devices = new DevicesRepo(s.db);
  const known = devices.get(peerId);
  if (known && !known.caps.draftLines) devices.patch(peerId, { caps: { ...known.caps, draftLines: true } });
}

/** Whether the peer `to` – a PC or a phone – said it knows the draft task state (caps.draftLines; an older one never does; unknown yet: no). */
const knowsDrafts = (s: RuntimeServices, to: Peer): boolean => new DevicesRepo(s.db).get(to.id)?.caps.draftLines === true;

/** Whether `to`'s user may have this unit as this device holds it. */
export function mayHave(s: RuntimeServices, wire: Pick<Wire, 'k' | 'id' | 's'>, self: Self, to: Peer): boolean {
  if (windowed(to.device) && !inWindow(wire.k, wire.s, s.clock.now())) return false;
  if (wire.k === 'tasks' && wire.s?.status === 'draft' && !knowsDrafts(s, to)) return false; // a peer before 0.3.56 would store a draft as a task and show it (a PC's router would read it); it gets the line at Send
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

/**
 * §3.2 Authority for a user or device entry from a member's device: a new entry (Accept – a new user only as a member,
 * roles come from a CEO user), or the sender renaming itself.
 */
function entryTaken(s: RuntimeServices, wire: Wire, from: Peer): boolean {
  if (ceo(from.user)) return true;
  const numbers = s.numbers;
  const n = Number(wire.id);
  const before = wire.k === 'users' ? numbers?.user(n) : numbers?.device(n);
  if (!before) return Boolean(wire.s) && (wire.k !== 'users' || wire.s!.role === 'member');
  if (wire.k !== 'devices' || n !== from.device.n || !wire.s) return false;
  const { name: _name, ...rest } = wire.s;
  const { name: _before, ...kept } = JSON.parse(JSON.stringify(before)) as State;
  return JSON.stringify(Object.entries(rest).sort()) === JSON.stringify(Object.entries(kept).sort());
}

/** After a batch reached `to`: the task statuses a member's device has now (employee.ts heldStatus compares with them). */
export function reached(s: RuntimeServices, wires: readonly Wire[], self: Self, to: Peer): void {
  if (ceo(self.user) && !ceo(to.user) && !same(self, to)) noteSent(s.db, to.id, wires.map(unit), s.clock.now());
}
