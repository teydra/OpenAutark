// The meeting a company starts with has the same id in every company (chat/company-room.ts). A member's PC that also holds
// the person's own company has two under it that are nothing to each other: the person's own stays theirs – nothing of the
// company's comes into it, no removal reaches it, and none of its lines go there (access.ts taken, employee.ts goesBack).
// It is theirs when something was done in it before they joined and this PC held agents or tasks of their own then. A PC
// that is only their seat takes the company's room, whatever its old local one held; what was in that one goes nowhere, not
// to the person's other PCs either (fromBefore). Two that an app before this one mixed stay as they are, and from then on
// nothing more goes either way. The person's own PCs say to each other which of the two a line is about (kind.ts Wire.own),
// because one of them can hold the company's and another theirs – also a PC that was away while another one joined, and is
// the member's only through the lists since.
// Owns: which of the two it is. Never: writes or removes a row of either.

import { json, type Db } from '../../db/database.ts';
import type { ConversationSettings } from '../../../shared/model/chat.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../../shared/ids.ts';
import { OWNER_ALIAS } from '../../../shared/model/people.ts';
import { COMPANY_ROOM_ID } from '../../chat/company-room.ts';
import { KvRepo } from '../../store/kv.ts';
import { DevicesRepo, type DeviceRecord } from '../repo.ts';
import type { Wire } from './kinds/kind.ts';

type Row = Record<string, unknown>;

/** kv: the room was found to be the person's own. That stays, also when what showed it is deleted later. */
const OWN = 'sync.own_room';
/** kv: when the company's room first came to this PC, by this PC's own clock, and the joining it came with (joinedAt). */
const CAME = 'sync.room_came';

/** The meeting a company starts with, as its setup made it: not renamed, not changed, nothing said in it. */
export const untouched = (row: Row): boolean =>
  row.created_by === SYSTEM_ID && row.updated_at === row.created_at && json<ConversationSettings>(row.settings as string, {}).room === true;

/** Whether chat `id` on this PC came from the company the person works for (employee.ts markOrigin). */
export const fromCompany = (db: Db, id: string): boolean => new KvRepo(db).has('sync.origin', `conversations/${id}`);

/** Whether a line is about a first meeting: the chat, one of its messages or its note. */
function aboutRoom(db: Db, wire: Pick<Wire, 'k' | 'id' | 's'>): boolean {
  if (wire.k === 'conversations' || wire.k === 'chat_notes') return wire.id === COMPANY_ROOM_ID;
  if (wire.k !== 'messages') return false;
  return (wire.s ?? db.get<Row>('SELECT conversation_id FROM messages WHERE id = ?', [wire.id]))?.conversation_id === COMPANY_ROOM_ID;
}

/** Whether a line is about the person's own first meeting on this PC. */
export const aboutOwnRoom = (db: Db, wire: Pick<Wire, 'k' | 'id' | 's'>): boolean => aboutRoom(db, wire) && ownRoom(db, COMPANY_ROOM_ID);

/** A line as it goes to another PC of the person: about a first meeting it says whether that is their own or the company's. */
export function withRoom(db: Db, wire: Wire): Wire {
  if (!aboutRoom(db, wire)) return wire;
  const own = theirRoom(db);
  return own || fromCompany(db, COMPANY_ROOM_ID) ? { ...wire, own } : wire;
}

/**
 * Whether a line is about the old local first meeting of a PC that is only the person's seat: made on one of their PCs before
 * that PC joined the company. It stays there – to the others it would look like the company's, and they would pass it on.
 * `out`: on the way out this PC knows more of what it made itself: until the company's room came here, what is done under
 * that id is done in the old local one, also after joining (roomCame).
 */
export function fromBefore(db: Db, wire: Pick<Wire, 'k' | 'id' | 's'> & Partial<Pick<Wire, 'by' | 'at'>>, out = false): boolean {
  if (!aboutRoom(db, wire)) return false;
  const maker = db.get<{ self: number; at: number | null }>(
    'SELECT d.self, d.added_at AS at FROM devices d JOIN devices me ON me.self = 1 WHERE d.id = ? AND (d.self = 1 OR d.user_n = me.user_n)', [wire.by ?? '']);
  const joined = out && maker?.self ? companysSince(db) : !wire.by || maker?.self ? joinedAt(db) : maker?.at;
  const made = wire.k === 'messages' && typeof wire.s?.created_at === 'number' ? wire.s.created_at : wire.at ?? 0;
  return Boolean(joined) && made < Number(joined) && !theirRoom(db);
}

/** The company's room comes to this PC (employee.ts markOrigin, before its mark): the first time of each joining counts. */
export function roomCame(db: Db, now: number): void {
  const joined = joinedAt(db);
  if (joined === undefined) return;
  const kv = new KvRepo(db);
  const came = kv.get<{ joined: number }>(CAME, COMPANY_ROOM_ID);
  if (came ? came.joined === joined : fromCompany(db, COMPANY_ROOM_ID)) return; // no note, but here already: an app before this one took it
  kv.set(CAME, COMPANY_ROOM_ID, { joined, at: now }, now);
}

/** From when on what this PC does in the room is done in the company's: never while it has not come since this PC joined. */
function companysSince(db: Db): number | undefined {
  const joined = joinedAt(db);
  if (joined === undefined) return undefined;
  const came = new KvRepo(db).get<{ joined: number; at: number }>(CAME, COMPANY_ROOM_ID);
  if (came?.joined === joined) return came.at;
  return fromCompany(db, COMPANY_ROOM_ID) ? joined : Infinity;
}

/** Whether a line from another PC of the person is about the other first meeting than the one this PC holds. */
export function otherRoom(db: Db, wire: Wire, self: string): boolean {
  if (!aboutRoom(db, wire)) return false;
  // A seat with an app before this one sends its old local one. One that says the room is the company's kept that back itself, and
  // its clock and age are its own: a line from before the change list names no maker, and this PC may have joined later.
  if (wire.own === undefined && fromBefore(db, wire)) return true;
  const own = theirRoom(db);
  if (wire.own === true) {
    if (!own && fromCompany(db, COMPANY_ROOM_ID)) return true;
    if (!own && wire.s) new KvRepo(db).set(OWN, COMPANY_ROOM_ID, true, Date.now()); // theirs comes here: a company this PC joins does not get it
    return false;
  }
  // Not said (an app before this one): who made it. A maker unknown here counts as the company's, so no removal of it gets through.
  return own && (wire.own === false || Boolean(wire.o && wire.o !== self) || !mine(wire.by, new DevicesRepo(db).list({ includeRevoked: true })));
}

/** Whether chat `id` is the first meeting of the person's own company, on a PC that joined another one as the member's. */
export function ownRoom(db: Db, id: string): boolean {
  if (id !== COMPANY_ROOM_ID) return false;
  const kv = new KvRepo(db);
  if (kv.has(OWN, id)) return true;
  const joined = joinedAt(db);
  if (joined === undefined) return false;
  const devices = new DevicesRepo(db).list({ includeRevoked: true });
  if (!(mixed(db, id, joined, devices) || (!fromCompany(db, id) && kept(db, id, devices))) || !heldOwn(db, joined)) return false;
  kv.set(OWN, id, true, Date.now());
  return true;
}

/** Whether the first meeting here is the person's own; on a PC that joined nothing itself a used one that is not the company's is. */
function theirRoom(db: Db): boolean {
  return ownRoom(db, COMPANY_ROOM_ID)
    || (joinedAt(db) === undefined && !fromCompany(db, COMPANY_ROOM_ID) && kept(db, COMPANY_ROOM_ID, new DevicesRepo(db).list({ includeRevoked: true })));
}

/** On a member's PC: whether chat `id` is their own first meeting and its removal, made on device `by`, was meant for the company's. */
export function staysOwn(db: Db, id: string, by: string): boolean {
  if (id !== COMPANY_ROOM_ID) return false;
  const devices = new DevicesRepo(db).list({ includeRevoked: true });
  return devices.some((device) => device.joinedAs === 'employee') && !mine(by, devices) && theirRoom(db);
}

/**
 * When this PC joined the company as the person's. Its own row says it: the company's list names when this PC was accepted
 * (numbers/lists.ts join) – by a PC of the company, or by one of the person's own that was in the company by then – and
 * paired_at the same moment by this PC's own clock, which dates everything made here (an app before this one left it out). The rows
 * of the company's PCs do not: they come with that list, each dated when the company added it, often long before. Only a
 * link from before there were lists has a time of its own. Undefined: it joined nothing itself (another PC of the person did
 * later than the two were linked, and it knows the company through the lists).
 */
export function joinedAt(db: Db): number | undefined {
  // `first`: a PC of the person's the company accepted, this one or one that was in before it.
  const accepted = db.get<{ at: number | null }>(
    `SELECT COALESCE(me.paired_at, me.added_at) AS at FROM devices me JOIN devices first ON first.user_n = me.user_n AND first.added_at <= me.added_at
        JOIN devices there ON there.n = first.added_by
      WHERE me.self = 1 AND me.added_by IS NOT NULL AND json_extract(there.allow, '$.joinedAs') IN ('employee', 'colleague') LIMIT 1`)?.at;
  const at = accepted ?? db.get<{ at: number | null }>(
    "SELECT MIN(paired_at) AS at FROM devices WHERE self = 0 AND json_extract(allow, '$.joinedAs') = 'employee' AND paired_at IS NOT added_at")?.at;
  return at ? Number(at) : undefined;
}

/**
 * Not marked as the company's: theirs once it was used, and also when they deleted it (it stays deleted). With the company's
 * owner in it, it is the company's: an app before this one took the mark off when the company deleted it, and kept the row.
 */
function kept(db: Db, id: string, devices: readonly DeviceRecord[]): boolean {
  const row = db.get<Row>('SELECT created_by, settings, created_at, updated_at FROM conversations WHERE id = ?', [id]);
  if (row) return !untouched(row) && !db.get('SELECT 1 FROM members WHERE conversation_id = ? AND member_id = ?', [id, OWNER_ALIAS]);
  const line = db.get<{ by: string }>("SELECT by FROM feed WHERE kind = 'conversations' AND id = ? AND gone = 1", [id]);
  return line !== undefined && mine(line.by, devices);
}

/** Made one with the company's by an app before this one: it holds what the person wrote here before they joined. */
function mixed(db: Db, id: string, joined: number, devices: readonly DeviceRecord[]): boolean {
  return db.all<{ by: string | null }>(
    `SELECT DISTINCT f.by FROM messages m LEFT JOIN feed f ON f.kind = 'messages' AND f.id = m.id
      WHERE m.conversation_id = ? AND m.author_kind = 'human' AND m.author_id = ? AND m.created_at < ?`, [id, HUMAN_ID, joined],
  ).some(({ by }) => mine(by, devices));
}

/** Whether a change (as the change list names its maker; '': from before there was a list) was made on a PC of the person's own. */
function mine(by: string | null, devices: readonly DeviceRecord[]): boolean {
  if (!by) return true;
  const device = devices.find((record) => record.id === by);
  return device !== undefined && !device.personId && (!device.joinedAs || device.joinedAs === 'ceo');
}

/**
 * Agents or tasks of the person's own from `before`; a first-run Manager nobody wrote with is none (apply.ts retireSeed).
 * `before` per PC (its number): those made on that PC before then – a stamp names the PC, for an old id the change list does –
 * and all of a PC unknown here: the company's list names every PC that joined, so that one is the person's, at home.
 */
export function heldOwn(db: Db, before: number | ReadonlyMap<number, number>): boolean {
  const made = (row: 'a' | 't', kind: 'agents' | 'tasks') => {
    if (typeof before === 'number') return `${row}.created_at < ${Number(before)}`;
    const n = `CAST(substr(${row}.id, instr(${row}.id, '.') + 1) AS INTEGER)`;
    const by = `COALESCE(NULLIF((SELECT f.by FROM feed f WHERE f.kind = '${kind}' AND f.id = ${row}.id), ''), (SELECT id FROM devices WHERE self = 1))`;
    const pc = `CASE WHEN ${row}.id GLOB '[0-9]*.[1-9]*.[0-9]*'
      THEN CASE WHEN EXISTS (SELECT 1 FROM devices WHERE n = ${n}) THEN ${n} WHEN CAST(${row}.id AS INTEGER) = (SELECT user_n FROM devices WHERE self = 1) THEN -1 END
      ELSE CASE WHEN EXISTS (SELECT 1 FROM devices WHERE id = ${by}) THEN (SELECT n FROM devices WHERE id = ${by}) ELSE -1 END END`;
    return `CASE ${pc} WHEN -1 THEN 1 ${[...before].map(([of, until]) => `WHEN ${Number(of)} THEN ${row}.created_at < ${Number(until)}`).join(' ')} ELSE 0 END`;
  };
  return Boolean(db.get(
    `SELECT 1 FROM agents a WHERE ${made('a', 'agents')} AND NOT EXISTS (SELECT 1 FROM kv WHERE ns = 'sync.origin' AND key = 'agents/' || a.id)
        AND NOT (a.template IS 'manager' AND NOT EXISTS (SELECT 1 FROM members x JOIN messages m ON m.conversation_id = x.conversation_id
                  WHERE x.member_id = a.id AND m.author_kind = 'human'))
     UNION ALL
     SELECT 1 FROM tasks t WHERE ${made('t', 'tasks')} AND NOT EXISTS (SELECT 1 FROM kv WHERE ns = 'sync.origin' AND key = 'tasks/' || t.id)
     LIMIT 1`));
}
