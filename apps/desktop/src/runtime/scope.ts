// Scope tags (Rebuild A step 0, #716, 12.12.2026): which scope a row has TODAY, where today's audience can be proven.
// Tags only – nothing is hidden or allowed by it; step 4 turns a tag into a key. The type is shared/model/scope.ts.
//  * scopeOf(db, row): a Scope when the row's audience is either every human of the company or exactly one human – and
//    undefined otherwise. Never a guess: an audience that cannot be proven, a perspective that is not the owner's PC, an
//    unknown id, a past member, a bridged outside contact: undefined (docs/SCOPE.md lists what that leaves open).
//  * The audience is not copied here. A chat asks people/access.ts chatAccess (members, a CEO's company chats, from when), a
//    task asks readsTask, for every human of the company; the owner ('human') reads what this PC holds. A whole chat stream
//    needs every reader to read it from its first message: a reader who joined later, or a CEO who reads only from when it
//    stopped being the owner's own, makes the stream's audience change over its history – unresolved.
//  * Directory rows (agent, space, person) are the company's by design (who is in the company); who may WORK with an agent
//    or a space (mayUseAgent, visibleAgents, maySeeSpace) stays a gate of people/access.ts and is not derived from a tag.
//  * userScopeOf: the scope of a human by record id, for the one who stores a user's own row (e.g. a consent per user).
// Owns: scopeOf, userScopeOf. Never: what a scope may see (that is the key), who a run acted for (0P).

import { HUMAN_ID } from '../shared/ids.ts';
import type { ConversationSettings } from '../shared/model/chat.ts';
import { isHumanActor, OWNER_ALIAS } from '../shared/model/people.ts';
import { COMPANY, userScope, type Scope } from '../shared/model/scope.ts';
import type { Task } from '../shared/model/tasks.ts';
import type { Db } from './db/database.ts';
import { isSeat } from './devices/sync/home.ts';
import { selfNumbers, humanNumberOf } from './numbers/index.ts';
import { chatAccess, readsTask } from './people/access.ts';

/** What the task rule of people/access.ts needs of a task. */
export type ScopedTask = Pick<Task, 'id' | 'parentId' | 'assigneeKind' | 'assigneeId' | 'createdBy' | 'assignedBy' | 'createdAt' | 'origin'>;

/** A row whose scope is asked: by kind, with what the rule needs of it. */
export type ScopedRow =
  | { kind: 'chat'; id: string }
  | { kind: 'message'; conversationId: string }
  | { kind: 'task'; task: ScopedTask }
  | { kind: 'calendar'; ownerId: string }
  /** Company directory rows: who and what is in the company (the row exists). Not a gate for working with them. */
  | { kind: 'agent' | 'space' | 'person'; id: string };

/** The scope of the human with this record id ('human' = the owner, or a per_… id); undefined when they have no user number. */
export function userScopeOf(db: Db, ref: string): Scope | undefined {
  const n = humanNumberOf(db, ref);
  return n === undefined ? undefined : userScope(n);
}

/** Every human of the company: the owner and each person still in; undefined when the people cannot be read. */
function companyHumans(db: Db): Set<string> | undefined {
  try {
    return new Set([HUMAN_ID, ...db.all<{ id: string }>(`SELECT id FROM people WHERE status <> 'revoked'`).map((row) => String(row.id))]);
  } catch {
    return undefined; // a database without the table
  }
}

/** Every human or outside member of these rooms is one of `humans` and still in – nobody who left, nobody bridged in, nobody unknown. */
function membersKnown(db: Db, rooms: string[], humans: Set<string>): boolean {
  const rows = db.all<{ member_id: string; kind: string; left_at: number | null }>(
    `SELECT member_id, kind, left_at FROM members WHERE conversation_id IN (${rooms.map(() => '?').join(',')})`, rooms);
  return rows.every((row) => row.kind === 'agent' || (row.left_at === null && humans.has(String(row.member_id))));
}

/** One human who reads it: their scope. Every human of the company: the company's. Otherwise the audience is no scope. */
function audienceScope(db: Db, readers: Set<string>, humans: Set<string>): Scope | undefined {
  if (readers.size === 1) return userScopeOf(db, [...readers][0]);
  return [...humans].every((human) => readers.has(human)) ? COMPANY : undefined;
}

/** A chat's scope: the readers of its whole stream (see the header); undefined when they are not provably all or one. */
function chatScope(db: Db, id: string): Scope | undefined {
  if (isSeat(db, 'ever')) return undefined; // 'human' is the employee there, not the owner: the perspective is not the one this reads
  const humans = companyHumans(db);
  const row = db.get<{ settings: string }>('SELECT settings FROM conversations WHERE id = ?', [id]);
  if (!humans || !row) return undefined;
  let settings: ConversationSettings;
  try { settings = JSON.parse(String(row.settings)) as ConversationSettings; } catch { return undefined; }
  // An app-owned chat; a people's own chat (marked theirs until the owner joins: whether he reads it is not proven); a past, bridged or unknown member.
  if (!settings || typeof settings !== 'object' || Array.isArray(settings) || settings.system || settings.peopleChat || !membersKnown(db, [id], humans)) return undefined;
  const first = db.get<{ t: number | null }>('SELECT MIN(created_at) AS t FROM messages WHERE conversation_id = ?', [id])?.t;
  const start = first === null || first === undefined ? Infinity : Number(first);
  const readers = new Set([HUMAN_ID]);
  for (const human of humans) {
    if (human === HUMAN_ID) continue;
    const access = chatAccess(db, human, { id, settings });
    if (!access) continue;
    if (access.from > start) return undefined; // reads only part of the history: its audience changes over the stream
    readers.add(human);
  }
  return audienceScope(db, readers, humans);
}

/** A task's scope: who readsTask (people/access.ts) – members of its room, its maker and assignee, a CEO for the company's. */
function taskScope(db: Db, task: ScopedTask): Scope | undefined {
  if (isSeat(db, 'ever')) return undefined;
  const humans = companyHumans(db);
  if (!humans) return undefined;
  const rooms = [...new Set([task.id, task.parentId ?? task.id])];
  if (!membersKnown(db, rooms, humans)) return undefined;
  const named = [task.createdBy, task.assignedBy, task.assigneeKind === 'human' ? task.assigneeId : undefined];
  if (named.some((id) => id !== undefined && isHumanActor(id) && !humans.has(id))) return undefined; // 'owner', a revoked or unknown person
  const readers = new Set([HUMAN_ID]);
  for (const human of humans) if (human !== HUMAN_ID && readsTask(db, human, task)) readers.add(human);
  return audienceScope(db, readers, humans);
}

/** Whether `table` has a row with this id. */
function exists(db: Db, table: 'agents' | 'spaces' | 'people', id: string): boolean {
  try { return Boolean(db.get(`SELECT 1 FROM ${table} WHERE id = ?`, [id])); } catch { return false; }
}

/**
 * The scope `row` has today where it can be proven; undefined: the audience is not provably the company or one human
 * (docs/SCOPE.md: what it leaves open). Every kind is explicit; an unknown kind or id is undefined, never the company.
 */
export function scopeOf(db: Db, row: ScopedRow): Scope | undefined {
  switch (row.kind) {
    case 'chat': return chatScope(db, row.id);
    case 'message': return chatScope(db, row.conversationId);
    case 'task': return taskScope(db, row.task);
    case 'calendar': {
      const { ownerId } = row;
      // Calendar is local today: 'human' means the person on this PC, not always the company's CEO.
      if (ownerId === HUMAN_ID) {
        const local = selfNumbers(db)?.user;
        return local === undefined ? undefined : userScope(local);
      }
      if (isHumanActor(ownerId)) return userScopeOf(db, ownerId === OWNER_ALIAS ? HUMAN_ID : ownerId);
      // An agent or a room that exists: rooms are the connected calendars of 'room:<slug>' (calendar/members.ts).
      if (exists(db, 'agents', ownerId)) return COMPANY;
      return ownerId.startsWith('room:') && db.get('SELECT 1 FROM calendar_sources WHERE owner_id = ?', [ownerId]) ? COMPANY : undefined;
    }
    case 'agent': return exists(db, 'agents', row.id) ? COMPANY : undefined;
    case 'space': return exists(db, 'spaces', row.id) ? COMPANY : undefined;
    case 'person': return exists(db, 'people', row.id) ? COMPANY : undefined;
  }
}
