// A direct predating promotion has two spellings: the member's PC kept 'human' and the company kept their record.
// Keep those seats (including their local read positions). A CEO's PC without a copy can read either spelling:
// name the owner when sending the old 'human' one. Never infer ownership from the PC relaying a row.
// Owns: this pair and its lines between CEO PCs. Never: changes a version, writes history or maps a group.

import { HUMAN_ID } from '../../../shared/ids.ts';
import type { ConversationSettings } from '../../../shared/model/chat.ts';
import { isMeeting } from '../../../shared/model/meeting.ts';
import { isPersonId } from '../../../shared/model/people.ts';
import { json, type Db } from '../../db/database.ts';
import type { DeviceEntry } from '../../numbers/types.ts';
import { isCeo } from '../../people/access.ts';
import { deviceKey, giftOf } from './kinds/assigned.ts';
import type { State, Wire } from './kinds/kind.ts';
import { fromCompany } from './own-room.ts';

interface Pair { person: string; agent: string; settings: ConversationSettings }

/** Only a direct of the same two from the beginning. A mark alone can outlast the pair. */
function pair(row: State): Pair | undefined {
  const members = row.members as State[];
  if (!Array.isArray(members) || members.length !== 2 || members.some((m) => !m || m.left_at != null)) return;
  const person = members.find((m) => m.kind === 'human')?.member_id;
  const agent = members.find((m) => m.kind === 'agent')?.member_id;
  if (typeof person !== 'string' || typeof agent !== 'string' || (person !== HUMAN_ID && !isPersonId(person))) return;
  const settings = json<ConversationSettings>(String(row.settings), {});
  if (settings?.direct !== true || settings.system || isMeeting(settings)) return;
  const ids = settings.directPair;
  if (ids !== undefined && (!Array.isArray(ids) || ids.length !== 2 || !ids.includes(person) || !ids.includes(agent))) return;
  if (person !== HUMAN_ID && settings.ownOf !== undefined && settings.ownOf !== person) return;
  return { person, agent, settings };
}

function stored(db: Db, id: string): State | undefined {
  const row = db.get<State>(`SELECT chat_ref, created_at, settings, json_extract(settings, '$.direct') AS direct,
    EXISTS (SELECT 1 FROM tasks WHERE id = ?) AS task FROM conversations WHERE id = ?`, [id, id]);
  if (row?.direct && !row.task) row.members = db.all<State>('SELECT member_id, kind, left_at FROM members WHERE conversation_id = ? LIMIT 3', [id]);
  return row;
}

/** Only a member's PC kept the origin (both for a direct received and for one it started).
 * After a transfer of this PC the old mark no longer tells us who was the member. */
function priorMember(db: Db, id: string, device: DeviceEntry): boolean {
  return fromCompany(db, id) && giftOf(db, deviceKey(device)).from === undefined;
}

export function memberDirect(db: Db, id: string, device: DeviceEntry | undefined): { row: State; agent: string } | undefined {
  if (!device || !priorMember(db, id, device)) return;
  const row = stored(db, id);
  if (!row) return;
  const held = pair(row);
  if (held?.person === HUMAN_ID && held.settings.ownOf === undefined) return { row, agent: held.agent };
}

export function directOut(db: Db, wire: Wire, me: string, device: DeviceEntry): Wire {
  if (me === HUMAN_ID || wire.k !== 'conversations' || !wire.s) return wire;
  const local = memberDirect(db, wire.id, device);
  if (!local || local.row.chat_ref !== wire.s.chat_ref || local.row.created_at !== wire.s.created_at) return wire;
  const here = pair(wire.s);
  if (here?.person !== HUMAN_ID || here.agent !== local.agent || here.settings.ownOf !== undefined) return wire;
  return { ...wire, s: { ...wire.s, settings: JSON.stringify({ ...here.settings, ownOf: me }) } };
}

function seat(row: State, came: Pair, to: string, owner: string): State {
  const map = (id: unknown) => id === came.person ? to : id;
  const settings = { ...came.settings, ownOf: owner };
  if (settings.directPair) settings.directPair = came.agent < to ? [came.agent, to] : [to, came.agent];
  return { ...row, created_by: map(row.created_by), settings: JSON.stringify(settings),
    members: (row.members as State[]).map((m) => ({ ...m, member_id: map(m.member_id) })) };
}

/** On receipt keep this PC's spelling of the very same chat. A newly joined PC of that
 * person takes the named seat as human too, with the owner's record for future relays. */
export function directIn(db: Db, wire: Wire, me: string, device: DeviceEntry): Wire {
  const row = wire.s;
  if (!row || (wire.k !== 'conversations' && wire.k !== 'messages')) return wire;
  const message = wire.k === 'messages';
  if (message && row.author_kind !== 'human' && (!row.mentions || row.mentions === '[]')) return wire;
  const came = message ? undefined : pair(row);
  if (!message && !came) return wire;
  const id = message ? String(row.conversation_id) : wire.id;
  const local = stored(db, id);
  if (local && ((row.chat_ref && row.chat_ref !== local.chat_ref) || (!message && row.created_at !== local.created_at))) return wire;
  const here = local && pair(local);
  if (local && !here) return wire;
  const record = here?.person === HUMAN_ID
    ? here.settings.ownOf ?? (me !== HUMAN_ID && priorMember(db, id, device) ? me : undefined)
    : here?.person;
  const named = record && record !== HUMAN_ID && (record === me || isCeo(db, record)) ? record : undefined;
  if (message) {
    if (!here || !named) return wire;
    const other = here.person === HUMAN_ID ? named : HUMAN_ID;
    const mentions = json<unknown>(row.mentions, null);
    if (row.author_id !== other && !(Array.isArray(mentions) && mentions.includes(other))) return wire;
    const map = (value: unknown) => value === other ? here.person : value;
    return { ...wire, s: { ...row, author_id: map(row.author_id),
      ...(Array.isArray(mentions) ? { mentions: JSON.stringify(mentions.map(map)) } : {}) } };
  }
  if (!came || (here && here.agent !== came.agent)) return wire;
  if (came.person !== HUMAN_ID) {
    if (here ? here.person !== HUMAN_ID || named !== came.person : came.person !== me || db.get('SELECT 1 FROM tasks WHERE id = ?', [id])) return wire;
    return { ...wire, s: seat(row, came, HUMAN_ID, came.person) };
  }
  if (!named || here?.person !== named || (came.settings.ownOf !== undefined && came.settings.ownOf !== named)) return wire;
  return { ...wire, s: seat(row, came, named, named) };
}
