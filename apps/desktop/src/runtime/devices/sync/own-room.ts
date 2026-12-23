// The meeting a company starts with has the same id in every company (chat/company-room.ts). A member's PC that also holds
// the person's own company has two under it that are nothing to each other: the person's own stays theirs – nothing of the
// company's comes into it, no removal reaches it, and none of its lines go there (access.ts taken, employee.ts goesBack).
// It is theirs when something was done in it before they joined and this PC held agents or tasks of their own then. A PC
// that is only their seat takes the company's room, whatever its old local one held. Two that an app before this one mixed
// stay as they are, and from then on nothing more goes either way. The person's own PCs say to each other which of the two a
// line is about (kind.ts Wire.own), because one of them can hold the company's and another theirs.
// Owns: which of the two it is. Never: writes or removes a row of either.

import { json, type Db } from '../../db/database.ts';
import type { ConversationSettings } from '../../../shared/model/chat.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../../shared/ids.ts';
import { COMPANY_ROOM_ID } from '../../chat/company-room.ts';
import { KvRepo } from '../../store/kv.ts';
import { DevicesRepo, type DeviceRecord } from '../repo.ts';
import type { Wire } from './kinds/kind.ts';

type Row = Record<string, unknown>;

/** kv: the room was found to be the person's own. That stays, also when what showed it is deleted later. */
const OWN = 'sync.own_room';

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
  const own = ownRoom(db, COMPANY_ROOM_ID);
  return own || fromCompany(db, COMPANY_ROOM_ID) ? { ...wire, own } : wire;
}

/** Whether a line from another PC of the person is about the other first meeting than the one this PC holds. */
export function otherRoom(db: Db, wire: Wire, self: string): boolean {
  if (!aboutRoom(db, wire)) return false;
  const own = ownRoom(db, COMPANY_ROOM_ID);
  if (wire.own === true) {
    if (!own && fromCompany(db, COMPANY_ROOM_ID)) return true;
    if (!own && wire.s) new KvRepo(db).set(OWN, COMPANY_ROOM_ID, true, Date.now()); // theirs comes here: a company this PC joins does not get it
    return false;
  }
  // Not said (an app before this one): who made it. A maker unknown here counts as the company's, so no removal of it gets through.
  return own && (wire.own === false || Boolean(wire.o && wire.o !== self) || !mine(wire.by, new DevicesRepo(db).list({ includeRevoked: true })));
}

/** Whether chat `id` is the first meeting of the person's own company, on a PC that is a member's PC too. */
export function ownRoom(db: Db, id: string): boolean {
  if (id !== COMPANY_ROOM_ID) return false;
  const kv = new KvRepo(db);
  if (kv.has(OWN, id)) return true;
  const devices = new DevicesRepo(db).list({ includeRevoked: true });
  // The first link counts: another PC of the company is linked later.
  const joined = Math.min(...devices.flatMap((device) => (device.joinedAs === 'employee' && device.pairedAt ? [device.pairedAt] : [])));
  if (!Number.isFinite(joined)) return false;
  if (!(fromCompany(db, id) ? mixed(db, id, joined, devices) : kept(db, id, devices)) || !heldOwn(db, joined)) return false;
  kv.set(OWN, id, true, Date.now());
  return true;
}

/** Not marked as the company's: theirs once it was used, and also when they deleted it (it stays deleted). */
function kept(db: Db, id: string, devices: readonly DeviceRecord[]): boolean {
  const row = db.get<Row>('SELECT created_by, settings, created_at, updated_at FROM conversations WHERE id = ?', [id]);
  if (row) return !untouched(row);
  const line = db.get<{ by: string }>("SELECT by FROM feed WHERE kind = 'conversations' AND id = ? AND gone = 1", [id]);
  return line !== undefined && mine(line.by, devices);
}

/** Marked as the company's by an app before this one, but holding what the person wrote here before they joined. */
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

/** Agents or tasks of the person's own from before they joined; a first-run Manager nobody wrote with is none (apply.ts retireSeed). */
function heldOwn(db: Db, joined: number): boolean {
  return Boolean(db.get(
    `SELECT 1 FROM agents a WHERE a.created_at < ? AND NOT EXISTS (SELECT 1 FROM kv WHERE ns = 'sync.origin' AND key = 'agents/' || a.id)
        AND NOT (a.template IS 'manager' AND NOT EXISTS (SELECT 1 FROM members x JOIN messages m ON m.conversation_id = x.conversation_id
                  WHERE x.member_id = a.id AND m.author_kind = 'human'))
     UNION ALL
     SELECT 1 FROM tasks t WHERE t.created_at < ? AND NOT EXISTS (SELECT 1 FROM kv WHERE ns = 'sync.origin' AND key = 'tasks/' || t.id)
     LIMIT 1`, [joined, joined]));
}
