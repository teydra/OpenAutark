// Who may have and who may change which row (identity-sync §3.2/§3.5, P6) – decided by users, never by the device or the
// link: `mayHave(kind, row, to)` – a CEO user everything but another CEO's private tasks, own calendar and plans kept to themselves (plan-owner.ts); a member their chats (from their join, or the whole history when
// the chat shares it), their messages and tasks, every agent, the plans shared with the whole company (plan-peers.ts),
// and the names of users and devices (the numbers lists); a person's own devices the same as each other; the company's
// secrets, settings, data files and push subscriptions with their keys only CEO users' PCs (never a phone, never a
// member's device); the side pane a person's own PCs; plan readings and logins the PCs that share the plan; an agent's
// home project and browser sign-ins only its homes; who accepted the terms that person's PCs and the CEOs' (`beside`, one
// rule both ways). `taken`: what arrives from a member's
// device is checked here like a line from their phone – their own lines, chats they started with company agents, their
// tasks (employee.ts takenFrom) – and a user or device entry only when it is new (a device: company/rules.ts mayPlace, asked
// for a CEO's device too) or the sender changes its own name or its switch "Agents may work on this device" (removals, and
// what kinds/assigned.ts carries – whose a device is, roles, rights, managers – only from a CEO user; a member's device is told whose a device is and the roles; a member's PC's security is
// a CEO's word after its first, kept against its own later rows on a CEO's device). That a device is now a CEO's who has
// one already is that CEO's own word: only a device of theirs says it, that it goes to them or away from them (company/rules.ts mayMove).
// The person's perspective (people/perspective.ts: 'human' is the person there, the CEO is 'owner') is swapped on the way
// to a member's device and back (employee.ts asPerson): every id is kept for ever, and in a row 'human' is the person of
// the device that holds it. The users and devices lists are the one place in company terms on every device.
// A plugin runs on one person's PCs: what comes from another person's device names whose plugin an author is (employee.ts
// theirPlugins), so the same name here is no claim to it; between a person's own devices the id goes as it is.
// An order for a plugin and a PC's report about its plugins go by their own rules, the same on both sides (plugins/orders/rules.ts).
// On a member's PC the first meeting of the person's own company stays apart from the company's, both ways (own-room.ts).
// Owns: these rules. Never: versions, sending, or writing a row (pull.ts and the kinds).

import { pluginOwner } from '../../../shared/model/external-contacts.ts';
import { sameSecurity } from '../../../shared/model/security-settings.ts';
import { keptSince } from '../../company/contests.ts';
import { madeByOut } from '../../company/heard.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { parseStamp } from '../../../shared/stamp.ts';
import { pairedLater, samePairing } from '../../numbers/pairing.ts';
import type { DeviceEntry, Numbers, UserEntry } from '../../numbers/types.ts';
import { addTheirOwn, heldAs, liveDevice, mayMove, mayPlace, saysRemoved } from '../../company/rules.ts';
import { roleEnded } from '../../company/role-words.ts';
import { takenOut } from '../../company/state.ts';
import { asPerson, goesBack, heldStatus, markOrigin, noteSent, takenFrom, theirMaker, theirPlugins, wasSent, type StatusMove } from './employee.ts';
import { KvRepo } from '../../store/kv.ts';
import { DevicesRepo } from '../repo.ts';
import '../../contracts/numbers.ts'; // services.numbers (module augmentation)
import { areaIn, areaKey, areaOut, theirOwn } from './kinds/area.ts';
import { ASSIGNED, deviceOf, isRights, missesDevice } from './kinds/assigned.ts';
import { CALLS_CLEARED } from './kinds/calls-cleared.ts';
import { isWaiting, stillOn, stillWaits } from './hangs.ts';
import { aboutOwnRoom, fromBefore, otherRoom, withRoom } from './own-room.ts';
import { directIn, directOut } from './member-direct.ts';
import { TABLE } from './tables.ts';
import { rowKeptTo } from '../../accounts/only-me.ts';
import { rowPasses } from '../../plugins/orders/rules.ts';
import { changingHands, stillAway } from './plan-person.ts';
import { planBack } from './plan-owner.ts';
import { planShared } from './plan-peers.ts';
import { homePeers } from '../files/index.ts';
import type { Peer, State, Wire } from './kinds/kind.ts';

/** This device as the sync sees it. */
export interface Self { id: string; device: DeviceEntry; user: UserEntry }
type Side = Pick<Peer, 'device' | 'user'>;

/** Kinds whose origin a person's devices pass on to each other (employee.ts markOrigin). */
const ORIGIN_KINDS = new Set(['conversations', 'tasks', 'agents', 'accounts']);
/** Kinds only CEO users' PCs exchange (the company's secrets and setup). */
const CEO_PCS: ReadonlySet<string> = new Set(['secrets', 'settings', 'file', 'model_request', 'push', 'vapid', 'ringtoken']);
/** Kinds only an agent's homes exchange: its home project and its browser sign-ins (key '<agent>…'). */
const HOMES: ReadonlySet<string> = new Set(['home', 'browser']);

/** Kinds of the person's own PCs: the side pane, the calendar's writer record and notices, the synced folders, the calls taken out of their list. */
const OWN_PCS: ReadonlySet<string> = new Set(['tabs', 'calendar_writer', 'calendar_noticed', 'folders', 'folder_files', CALLS_CLEARED]);

const ceo = (user: UserEntry) => user.role === 'ceo';
const same = (a: Side, b: Side) => a.user.n === b.user.n;
/** A phone or a browser. */
export const windowed = (device: DeviceEntry): boolean => device.kind !== 'pc';
/** Two PCs of the company, of one CEO or of two. */
export const companyPcs = (a: Side, b: Side): boolean => ceo(a.user) && ceo(b.user) && !windowed(a.device) && !windowed(b.device);
/** A unit as employee.ts reads it (a row as it travels). */
interface RowUnit { t: string; id: string; row?: State; gone?: true }
const unit = (wire: Pick<Wire, 'k' | 'id' | 's'>): RowUnit => (wire.s ? { t: wire.k, id: wire.id, row: wire.s } : { t: wire.k, id: wire.id, gone: true });

/**
 * The kinds that are no table rows: whether they go between `a` (this device) and `b` – the same rule
 * both ways; undefined for a table's rows. The company's secrets, settings, data files and push subscriptions with their
 * keys: between CEO users' PCs only; the side pane: a person's own PCs; plan readings and logins: the PCs that share the
 * plan (plan-peers.ts planShared); a person's acceptance of the terms: their own PCs and the CEO users' PCs.
 */
function beside(s: RuntimeServices, wire: Pick<Wire, 'k' | 'id'>, a: Side, b: Peer): boolean | undefined {
  if (wire.k === 'reads') return same(a, b); // the owner's read marks: their own devices only (B-078)
  if (HOMES.has(wire.k)) return !windowed(a.device) && !windowed(b.device) && homePeers(s, wire.id.split(/[:@]/)[0]).includes(b.id); // an agent's homes, both ways (files/roots.ts)
  // An older PC keeps unknown settings units for later adoption. Never offer this note to another person's PC.
  if (wire.k === 'settings' && wire.id === 'profile.deviceUse') return same(a, b) && companyPcs(a, b);
  if (CEO_PCS.has(wire.k)) return companyPcs(a, b);
  if (OWN_PCS.has(wire.k)) return same(a, b) && !windowed(a.device) && !windowed(b.device);
  if (wire.k === 'terms') return [a, b].every((side) => !windowed(side.device) && (ceo(side.user) || side.user.ref === wire.id));
  if (wire.k === 'readings' || wire.k === 'logins') return !windowed(a.device) && !windowed(b.device) && planShared(s.db, s.accounts.get(wire.id), a, b, wire.id);
  return undefined;
}

/**
 * Before access and dependencies: withdraw a formerly shared plan, a to-do its person took back or one that is a member's no
 * longer, or wrap private work for relay. A deleted to-do that rested with the company as private work before it was shared goes
 * there twice, once as each.
 */
export function outgoing(s: RuntimeServices, wire: Wire, self: Self, to: Peer): Wire[] {
  if (wire.k === 'accounts' && wire.s?.this_pc_only && same(self, to) && (rowKeptTo(wire.s) ? rowKeptTo(wire.s) !== self.user.ref : changingHands(s.db, self.user))) return []; // a PC given away, before plan-person.ts
  if (wire.k === 'accounts' && wire.s?.this_pc_only && !same(self, to)) {
    if (!ceo(to.user)) return [{ ...wire, s: null }];
    const owner = ceo(self.user) ? rowKeptTo(wire.s) : undefined;
    if (owner !== undefined) return owner === self.user.ref ? [{ ...wire, s: null }] : []; // only its owner's PCs take it off another CEO's
  }
  if (!ceo(self.user) && ceo(to.user) && tookBack(wire) && wentThere(s, wire, self, companyPeer(s, wire, to))) {
    const rested = wire.s ? wire : areaOut(s, wire, self, to);
    return [{ ...wire, s: null }, ...(rested.k === 'area' ? [rested] : [])];
  }
  if (noLongerTheirs(s, wire, self, to)) return [{ ...wire, s: null }];
  return [areaOut(s, wire, self, to)];
}

/**
 * On a CEO's device: a to-do this one sent to a member's device and its person may not have any more, such as a step taken out of
 * their quest: only its removal goes there. The record stays, since an answer can get lost on the way. Not a quest: what hangs
 * on it there would go too, also what is the person's own. Nor one that waits for their private quest: there it still hangs.
 */
function noLongerTheirs(s: RuntimeServices, wire: Wire, self: Self, to: Peer): boolean {
  return wire.k === 'tasks' && Boolean(wire.s) && wire.s?.kind !== 'quest' && ceo(self.user) && !ceo(to.user)
    && wasSent(s.db, to.id, wire.id) && !isWaiting(s, wire) && !mayHave(s, wire, self, to);
}

/** On a member's device: a to-do that is deleted or private now. */
const tookBack = (wire: Pick<Wire, 'k' | 's'>): boolean => wire.k === 'tasks' && (!wire.s || Boolean(wire.s.private));

/**
 * Whether a task was made on a PC of `user`'s: its id says so (a stamp names the PC that made it), and no later change
 * moves an id. An id from before stamps (`task_…`) says nothing, so it is nobody's here.
 */
function madeOnPcOf(s: RuntimeServices, id: string, user: UserEntry): boolean {
  const made = parseStamp(id);
  const device = made && s.numbers?.device(made.device);
  return device?.kind === 'pc' && device.user === user.n;
}

/** Whether a task's id names a device of someone other than `user`. An id from before stamps names nobody. */
export function madeByOther(s: RuntimeServices, id: string, user: UserEntry): boolean {
  const made = parseStamp(id);
  const device = made && s.numbers?.device(made.device);
  return device !== undefined && device.user !== user.n;
}

/**
 * On a member's device: whether a task is a to-do of the person's own that went to their company (`company`: its PC, see
 * companyPeer) – from this PC, or from another one of theirs and came here from the company.
 */
function wentThere(s: RuntimeServices, wire: Pick<Wire, 'k' | 'id'>, self: Self, company: string): boolean {
  const kv = new KvRepo(s.db);
  const key = `tasks/${wire.id}`;
  return kv.get<string>('sync.own', key) === company || (kv.get<string>('sync.origin', key) === company && madeOnPcOf(s, wire.id, self.user));
}

/**
 * On a CEO's device: the member who may take this task off it – it was made on a PC of theirs, they are its maker here, or a
 * plugin of theirs is, and it is theirs to do. All three are what this device holds, never what the sender says: the company's
 * own tasks stay, also those an agent of the company made for them on that PC.
 */
function ownerOf(s: RuntimeServices, id: string, user: UserEntry | undefined): boolean {
  if (!user || ceo(user)) return false;
  const here = s.db.get<{ by: string; kind: string; to: string | null }>('SELECT created_by AS by, assignee_kind AS kind, assignee_id AS "to" FROM tasks WHERE id = ?', [id]);
  return here !== undefined && (here.by === user.ref || pluginOwner(here.by) === user.ref) && here.kind === 'human' && here.to === user.ref && madeOnPcOf(s, id, user);
}

/** Whether `to`'s user may have this unit as this device holds it. */
export function mayHave(s: RuntimeServices, wire: Pick<Wire, 'k' | 'id' | 's'> & Partial<Pick<Wire, 'by' | 'at'>>, self: Self, to: Peer): boolean {
  if (wire.k === 'users' || wire.k === 'devices') return true;
  if (wire.k === ASSIGNED) return ceo(self.user) && (ceo(to.user) || !isRights(wire.id)); // nobody takes it from a member (taken); rights stay with CEO users
  const plugins = rowPasses(wire.k, wire.id, self, to, s.numbers);
  if (plugins !== undefined) return plugins === 'yes';
  if (wire.k === 'area') return Boolean(areaKey(wire.id, self, to));
  const other = beside(s, wire, self, to);
  if (other !== undefined) return other;
  const table = TABLE.get(wire.k);
  if (!table) return false;
  if (!ceo(self.user) && !windowed(to.device) && fromBefore(s.db, wire, true)) return false; // it never was the company's
  if (same(self, to)) return true; // a person's own devices hold the same
  if (ceo(to.user)) return ceo(self.user) ? !theirOwn(s, wire) && !(wire.k === 'accounts' && !wire.s && userOf(s, wire.by)?.n === to.user.n) : (Boolean(table.employee) && (wire.k === 'tasks' && !wire.s ? wentThere(s, wire, self, companyPeer(s, wire, to)) : goesBack(unit(wire), companyPeer(s, wire, to), s.db, s.clock.now()))); // from a member's device: their own part
  if (!ceo(self.user) || !table.employee) return false;
  return wire.s === null || table.employee(wire.s, to.user.ref, s.db);
}

/**
 * On a member's device: the company device a unit came from (employee.ts origin marks) stands for every device of a CEO
 * user – one company per device's data now – so their own part goes to whichever company device is linked, not only to
 * the one that delivered the chat. The same for a to-do of their own that went there (kv 'sync.own').
 */
function companyPeer(s: RuntimeServices, wire: Pick<Wire, 'k' | 'id' | 's'>, to: Peer): string {
  const key = wire.k === 'messages' && typeof wire.s?.conversation_id === 'string' ? `conversations/${wire.s.conversation_id}` : `${wire.k}/${wire.id}`;
  const kv = new KvRepo(s.db);
  const origin = kv.get<string>('sync.origin', key) ?? kv.get<string>('sync.own', key);
  if (!origin || origin === to.id) return to.id;
  const publicKey = new DevicesRepo(s.db).get(origin)?.publicKey;
  const device = publicKey ? s.numbers?.deviceByKey(publicKey) : undefined;
  return device && s.numbers?.user(device.user)?.role === 'ceo' ? origin : to.id;
}

/**
 * The unit as it goes to `to`: in the person's terms for a member's device, with its origin for a person's own device, and
 * to another PC of the company with the private to-do it waits for (hangs.ts).
 */
export function shapeOut(s: RuntimeServices, line: Wire, self: Self, to: Peer): Wire {
  const wire = same(self, to) && !ceo(self.user) ? withRoom(s.db, line) : line;
  if (!wire.s || !TABLE.has(wire.k)) return wire;
  if (companyPcs(self, to)) {
    // Older apps also relay a member's SQLite defaults after promotion. Only vouch for a relay
    // after the upgrade scan: serve.ts then withholds every agent still waiting for its setup.
    if (wire.k === 'agents' && wire.by !== self.id && new KvRepo(s.db).has('sync.feed', 'agentSetup')) return { ...wire, agentSetup: true };
    return stillWaits(s, directOut(s.db, wire, self.user.ref, self.device));
  }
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

/**
 * What arrives from `from`, as this device takes it: the unit in this device's terms, or undefined (not taken). `back` on a
 * CEO's device, for a to-do a member brought (apply.ts): 'gone' – they took it back, and that counts over a later change
 * made here; 'theirs' – their own change, which may be the one that shares it again; 'stays' – a change from another PC of
 * the company that did not know yet, so the removal goes back to it. For a plan (plan-owner.ts), and for a role that ended by a signed word (company/role-words.ts): 'mine' – it stays as it is here,
 * and that goes back; for a plan 'rests' – it stays as it is here, and nothing goes back; 'choice' – its owner's later choice counts over
 * any change made here. On a member's device 'company': a plan of the company's, where only the company's own earlier word is
 * weighed against it (employee.ts companyCounts). `note`: what goes on record in the step that writes its line (buried.ts).
 */
export interface Taken { wire: Wire; moves: StatusMove[]; scoped: boolean; note?: (now: Pick<Wire, 'l' | 'at' | 'by'>) => void; origin?: string; person?: string; back?: 'gone' | 'theirs' | 'stays' | 'mine' | 'rests' | 'choice' | 'company' }

/** The device that made the version this device holds of the unit under its key (apply.ts asks the sync's list), if any. */
export type HeldBy = () => string | undefined;

/**
 * Checks and shapes one arriving unit (see the header); `moves`: a person's task status changes to run here. `own`: who added
 * their own devices before this answer came (company/rules.ts addTheirOwn) – one gift can bring a role and several devices.
 */
export function taken(s: RuntimeServices, wire: Wire, self: Self, from: Peer, heldBy: HeldBy = () => undefined, own: ReadonlySet<string> = s.numbers ? addTheirOwn(s.numbers) : new Set()): Taken | undefined {
  const moves: StatusMove[] = [];
  if (wire.k === 'users' || wire.k === 'devices') return entryTaken(s, wire, self, from, heldBy, own) ? { wire, moves, scoped: false } : undefined;
  if (wire.k === ASSIGNED) { // whose a device is and who is a CEO: a CEO user's word only
    if (!ceo(from.user) || ofAbsent(s, wire, from) || notTheirs(s, wire, from, own)) return undefined;
    return { wire, moves, scoped: false, ...(wire.s?.role === 'ceo' && roleEnded(s.db, wire.id) ? { back: 'mine' as const } : {}) };
  }
  const plugins = rowPasses(wire.k, wire.id, from, self, s.numbers);
  if (plugins === 'later') throw new Error('whom or which PC that plugin row names is not here yet');
  if (plugins !== undefined) return plugins === 'yes' ? { wire, moves, scoped: false } : undefined;
  if (wire.k === 'area') {
    const row = areaIn(s, wire, self, from);
    return row && { wire: row, moves, scoped: false };
  }
  const other = beside(s, wire, self, from);
  if (other !== undefined) return other ? { wire, moves, scoped: false } : undefined;
  const table = TABLE.get(wire.k);
  if (!table) return undefined;
  if (wire.k === 'accounts' && stillAway(s.db, wire, self.user.ref)) return undefined;
  const plan = wire.k === 'accounts' && (same(self, from) || (ceo(self.user) && ceo(from.user))) ? planBack(s, wire, self, from, userOf(s, wire.by)) : undefined;
  if (plan === 'refused') return undefined;
  const back = plan && { back: plan };
  if (same(self, from)) {
    if (!ceo(self.user) && otherRoom(s.db, wire, self.id)) return undefined; // my other device holds the other first meeting
    if (wire.o && wire.o !== self.id && ORIGIN_KINDS.has(wire.k)) {
      if (wire.k === 'agents') return { wire, moves, scoped: false, origin: wire.o };
      markOrigin(s.db, unit(wire), wire.o, s.clock.now()); // from my other device, with the company it came from
    }
    if (!ceo(self.user)) return { wire, moves, scoped: false, ...back };
  } else if (ceo(from.user) && wire.s) wire = { ...wire, s: theirPlugins(unit(wire), from.user.ref, self.user.ref).row! };
  const maker = wire.k === 'tasks' ? userOf(s, wire.by) : undefined;
  if (ceo(self.user) && ceo(from.user)) { // two PCs of the company, of one CEO or of two
    if (companyPcs(self, from)) wire = directIn(s.db, wire, self.user.ref, self.device);
    if (wire.k !== 'tasks') return { wire, moves, scoped: false, ...back };
    const todo = !wire.s ? ownerOf(s, wire.id, maker) && 'gone' : tookBackHere(s, wire, userOf(s, heldBy()), maker) && 'stays';
    return { wire, moves, scoped: false, ...(todo ? { back: todo } : {}) };
  }
  if (ceo(from.user)) { // this is a member's device: the company's part, marked as the company's
    if (!table.employee || aboutOwnRoom(s.db, wire)) return undefined;
    // What they took back stays as they have it: no change made there meanwhile brings it back or opens it, and its removal,
    // back from there, takes a private one from none of their PCs (those tell each other).
    if (wire.k === 'tasks' && ((!wire.s && maker?.n === self.user.n) || (heldBack(s, wire.id) && wentThere(s, wire, self, companyPeer(s, wire, from))))) return undefined;
    // For agents remember the source only when the version wins (apply.ts), and for what is here forget it only when its
    // removal does: what stays must still find its way back to the company.
    if (wire.k === 'agents') return { wire, moves, scoped: true, origin: from.id };
    const shared = wire.k === 'accounts';
    const here = !shared && !wire.s && Boolean(s.db.get(`SELECT 1 FROM ${table.name} WHERE ${table.key ?? 'id'} = ?`, [wire.id]));
    if (wire.s || !(shared || here)) markOrigin(s.db, unit(wire), from.id, s.clock.now()); // a plan taken back stays the company's until it is gone here (employee.ts followed)
    return { ...(shared ? { back: 'company' as const } : {}), ...(here ? { origin: from.id } : {}), wire: stillOn(s, wire, (id) => madeOnPcOf(s, id, self.user) || !new KvRepo(s.db).has('sync.origin', `tasks/${id}`)), moves, scoped: true };
  }
  if (!ceo(self.user)) return undefined; // two members' devices share nothing directly
  const person = from.user.ref;
  if (wire.k === 'tasks' && !wire.s) return maker?.n === from.user.n && ownerOf(s, wire.id, maker) ? { wire, moves, scoped: false, person, back: 'gone' } : undefined;
  const theirs = theirPlugins(asPerson(unit(wire), person, false), person, self.user.ref, s.db);
  if (!takenFrom(theirs, person, s.db, from.id)) return undefined;
  const held = heldStatus(s.db, theirMaker(s.db, theirs, person), moves, from.id);
  return { wire: { ...wire, s: held.row ?? null }, moves, scoped: false, person, ...(wire.k === 'tasks' && madeOnPcOf(s, wire.id, from.user) && userOf(s, heldBy())?.n === from.user.n ? { back: 'theirs' as const } : {}) };
}

/**
 * On a CEO's device: whether `last`, a member, took the task back from here, while another PC of the company still has it as
 * theirs. Only their own removal of their own to-do is noted here as made on a PC of theirs (ownerOf).
 */
const tookBackHere = (s: RuntimeServices, wire: Wire, last: UserEntry | undefined, maker: UserEntry | undefined): boolean =>
  last !== undefined && !ceo(last) && maker?.n !== last.n && wire.s?.assignee_id === last.ref && !s.db.get('SELECT 1 FROM tasks WHERE id = ?', [wire.id]);

/** On a member's device: whether a task is not here any more, or private. */
const heldBack = (s: RuntimeServices, id: string): boolean => {
  const here = s.db.get<{ private: number }>('SELECT private FROM tasks WHERE id = ?', [id]);
  return here ? Boolean(here.private) : Boolean(s.db.get("SELECT 1 FROM feed WHERE kind = 'tasks' AND id = ? AND gone = 1", [id]));
};

/** A member may add this device but cannot move the one whose number it has. Compare lists before trying again. */
export class DeviceNumberBusy extends Error {}

/**
 * §3.2 Authority for a user or device entry. One of a device that was taken out: from nobody (company/state.ts takenOut). A
 * device not held here (its key says which it is, without one its row id): only from who may bring it, and over the row of
 * another device only from who may bring that one too. From a member's device: a new entry (Accept – a
 * new user only as a member, roles come from a CEO user), one held here that only changed its number, a phone of theirs paired again, or the sender's own
 * name and agents switch.
 */
function entryTaken(s: RuntimeServices, wire: Wire, self: Self, from: Peer, heldBy: HeldBy, own: ReadonlySet<string>): boolean {
  const numbers = s.numbers;
  if (!numbers) return ceo(from.user);
  const text = (value: unknown): string => (typeof value === 'string' ? value : '');
  const key = text(wire.s?.key);
  const entry = wire.k === 'devices' && wire.s ? wire.s as unknown as DeviceEntry : undefined;
  if (entry && (takenOut(s.db, numbers, entry) || endOfEarlier(numbers, entry))) return false;
  // a person here said that it is still theirs: a line without a signature (an app from before) that tells the removal they judged ends nothing
  if (entry?.removedAt !== undefined && keptSince(s.db, key, entry.removedAt)) return false;
  if (entry?.removedAt !== undefined && liveDevice(numbers, key) && madeByOut(s.db, numbers, wire.by)) return false;
  const known = wire.k === 'users' ? numbers.userOf(text(wire.s?.ref)) : entry && heldAs(numbers, entry);
  if (wire.k === 'devices' && wire.s && !known) {
    if (!Number.isSafeInteger(wire.s.user)) return false;
    const owner = numbers.user(wire.s.user as number);
    if (!owner) throw new Error('the person of that device is not here yet'); // no refusal: their line can come after it (apply.ts)
    const row = numbers.deviceByRef(text(wire.s.ref));
    if (!mayPlace(numbers, from.user.n, owner) || (row && !(ceo(from.user) && mayPlace(numbers, from.user.n, numbers.user(row.user)) && !mayMove(numbers, from.user.ref, row, owner.ref, own)))) return false;
    // a phone in use here changes its person by a CEO's word, or once its earlier pairing ended: asked for again until then
    if (!ceo(from.user) && liveDevice(numbers, key)) throw new Error('that phone is another person\'s here');
  }
  if (ceo(from.user)) return true;
  const n = Number(wire.id);
  const before = wire.k === 'users' ? numbers.user(n) : numbers.device(n);
  if (!before) return Boolean(wire.s) && (wire.k !== 'users' || wire.s!.role === 'member') && (!known || onlyMoved(wire.s!, known) || (wire.k === 'devices' && phoneAgain(known as DeviceEntry, wire.s as unknown as DeviceEntry, from)));
  if (entry && entry.user === from.user.n && key && !known && !numbers.deviceByKey(key) && entry.removedAt === undefined) throw new DeviceNumberBusy();
  if (wire.k === 'devices' && wire.s && phoneLeft(before as DeviceEntry, wire.s, from)) return true;
  if (wire.k !== 'devices' || n !== from.device.n || !wire.s) return false;
  // Whose it is travels on its own (kinds/assigned.ts) and stays as it is here. Agents off (commOnly) is the switch of the
  // person at that PC (comm-only.ts). A row refused for it would leave every CEO's PC without it, and that PC with a newer row
  // of its own that no older word of a CEO on its security gets past (3.1.25).
  // When a CEO set its security (securityAt) is known between CEO's PCs only (kinds/numbers.ts).
  const { name: _name, user: _user, commOnly: _off, security, securityAt: _at, ...rest } = wire.s;
  const { name: _before, user: _owner, commOnly: _was, security: held, securityAt: _set, ...kept } = JSON.parse(JSON.stringify(before)) as State;
  // 2.1.83: a member's PC says its own security once, while its row holds none (security/pc-security.ts); after that it is
  // a CEO's word. Without it (a PC before 151) the row keeps what it holds (numbers/lists.ts put). Its own change of the
  // row (a rename, its agents switch) can still carry an older security – made before the CEO's word reached it, yet later
  // by logical time. A CEO user's device whose version here a CEO's device made takes it all the same: the devices kind
  // keeps the CEO's security and sends the row back as this device's newer change (kinds/numbers.ts), so that PC ends on
  // the CEO's word. Its version made by the member's PC itself (its first word) stays against it: a member never changes its own.
  const securityKept = security === undefined || held === undefined || sameSecurity(security, held) || (ceo(self.user) && madeByCeo(s, heldBy()));
  return securityKept && JSON.stringify(Object.entries(rest).sort()) === JSON.stringify(Object.entries(kept).sort());
}

/**
 * Whether an assigned line is about a device not held here whose entry `from` may not bring either: left out like that entry,
 * as both come from a device of that person. One `from` may bring, or of a person not known here, can only be early: it comes again.
 */
function ofAbsent(s: RuntimeServices, wire: Wire, from: Peer): boolean {
  const person = s.numbers?.userOf(String(wire.s?.user ?? ''));
  return person !== undefined && missesDevice(s.numbers!, wire.id) && !mayPlace(s.numbers!, from.user.n, person);
}

/**
 * Whether an assigned line is about the device of a CEO whose own devices alone say so, or moves one to such a CEO. How a
 * device came to them counts like whose it is: a device goes back by it (keep-one.ts), so the line stays whole as it is here.
 * What another CEO who removed the device notes of it is taken. Who says it is the device it comes from: `by` in the line
 * is only what that one wrote.
 */
function notTheirs(s: RuntimeServices, wire: Wire, from: Peer, own: ReadonlySet<string>): boolean {
  const device = s.numbers && deviceOf(s.numbers, wire.id);
  const owner = device && s.numbers!.user(device.user)?.ref;
  if (owner && owner !== from.user.ref && own.has(owner) && (device.removedAt === undefined || typeof wire.s?.from === 'string')) return true;
  return device !== undefined && mayMove(s.numbers!, from.user.ref, device, String(wire.s?.user ?? ''), own) !== undefined;
}

/** Whether `state` is the entry `held` under another number: nothing else in it differs (when a CEO set a security never comes from a member). */
function onlyMoved(state: State, held: UserEntry | DeviceEntry): boolean {
  const rest = ({ n: _n, securityAt: _at, ...entry }: State) => JSON.stringify(Object.entries(entry).sort());
  return rest(state) === rest(JSON.parse(JSON.stringify(held)) as State);
}

/** 2.1.163: a member's phone paired again at one of that member's devices, still theirs – or an earlier pairing of it, whoever has it now. */
const phoneAgain = (held: DeviceEntry, came: DeviceEntry, from: Peer): boolean =>
  held.kind === 'phone' && came.kind === 'phone' && came.user === from.user.n && (held.user === from.user.n || pairedLater(held, came));

/**
 * 5.1.8: an end that says nothing about the pairing it stands at, so the entry is left out; the PC that paired the phone says
 * how it is. A PC on an older version ends a phone's row by every removal of its key, also one from before this pairing: it
 * ended before it began – this version dates no end so (devices/repo.ts end, company/index.ts remove). Or it keeps the
 * earlier row, with the end that one had, under number and time of the later pairing.
 */
export function endOfEarlier(numbers: Numbers, entry: DeviceEntry): boolean {
  if (entry.kind !== 'phone' || entry.removedAt === undefined) return false;
  if (entry.removedAt < entry.addedAt) return true;
  const row = entry.ref ? numbers.deviceByRef(entry.ref) : undefined;
  return row !== undefined && row.key === entry.key && !samePairing(row, entry) && row.removedAt === entry.removedAt;
}

/**
 * 22.12.2026 (1.6.1): a member's device says that a phone of the same member left – paired again there, or forgotten on the
 * phone –, or a device without a key (rules.ts saysRemoved), and nothing else of its row. Whose phone it is says the row held here, never the one that came. One paired again
 * under its key has another row id on each PC (2.1.163): the key says which phone it is.
 */
function phoneLeft(before: DeviceEntry, came: State, from: Peer): boolean {
  if (typeof came.removedAt !== 'number' || !(came.removedAt > 0) || !saysRemoved(from.user, before)) return false; // a CEO's word was taken before (entryTaken)
  const rest = ({ removedAt: _left, user: _user, securityAt: _at, ref, ...row }: State) => JSON.stringify([row.key ? '' : ref, ...Object.entries(row).sort()]);
  return rest(came) === rest(JSON.parse(JSON.stringify(before)) as State);
}

/** Whose the device `id` is (as a sync line names who made it). */
export function userOf(s: RuntimeServices, id: string | undefined): UserEntry | undefined {
  if (!id || !s.numbers) return undefined;
  const publicKey = new DevicesRepo(s.db).get(id)?.publicKey;
  const device = s.numbers.deviceByRef(id) ?? (publicKey ? s.numbers.deviceByKey(publicKey) : undefined);
  return device && s.numbers.user(device.user);
}

/** Whether the device `id` is a CEO user's. */
const madeByCeo = (s: RuntimeServices, id: string | undefined): boolean => userOf(s, id)?.role === 'ceo';

/** After a batch reached `to`: the task statuses a member's device has now (employee.ts heldStatus compares with them). */
export function reached(s: RuntimeServices, wires: readonly Wire[], self: Self, to: Peer): void {
  if (ceo(self.user) && !ceo(to.user) && !same(self, to)) noteSent(s.db, to.id, wires.map(unit), s.clock.now());
}
