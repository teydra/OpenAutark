// Which memory folders are an agent's: company, its branch, its own folder, its chats, the references, every free top folder, and –
// so that agents under one manager find each other's knowledge without asking – the folders of its teammates in the same branch
// (same manager or person, its own reports, its manager; not a personal assistant or a double beside it). Never another branch's folder.
// And whose saved runs it finds and opens: the same teammates', except what is private (runReach).
// Relevance, not a permission: it decides what a search offers.
// Owns: that rule. Never: ranking or writing.

import type { Db } from '../db/database.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { keepsPrivateNotes } from '../../shared/model/agent-kind.ts';

/** Branch and chat memberships of an agent. */
export function agentReach(db: Db, agentId: string): { spaceId?: string; conversations: string[] } {
  const agent = db.get<{ space_id: string | null }>('SELECT space_id FROM agents WHERE id = ?', [agentId]);
  const rows = db.all<{ conversation_id: string }>(
    'SELECT conversation_id FROM members WHERE member_id = ? AND left_at IS NULL ORDER BY conversation_id', [agentId]);
  return { spaceId: agent?.space_id ?? undefined, conversations: rows.map((row) => row.conversation_id) };
}

/**
 * The teammates whose notes a search offers too: id → name. 22.12.2026: "same manager" counts a person too – the agents of
 * two people share nothing (manager_id is empty for both, person_manager_id names whose they are; empty or 'human' is this
 * PC's person) –, and a personal assistant's or a double's notes hold its person's private life, so no colleague beside it finds them.
 */
export function teammates(db: Db, agentId: string): Map<string, string> {
  return namesOf(mateRows(db, agentId).filter((row) => !(row.beside && row.secluded)));
}

interface MateRow { id: string; name: string; beside: boolean; secluded: boolean }
const namesOf = (rows: MateRow[]) => new Map(rows.map((row) => [row.id, row.name]));

/** The agents of its branch under the same manager or person, its reports and its manager; `secluded`: an assistant or a double. */
function mateRows(db: Db, agentId: string): MateRow[] {
  const me = db.get<{ space_id: string | null; manager_id: string | null; person: string }>(
    `SELECT space_id, manager_id, COALESCE(person_manager_id, '${HUMAN_ID}') AS person FROM agents WHERE id = ?`, [agentId]);
  if (!me) return [];
  const rows = db.all<{ id: string; name: string; template: string | null; mode: string; manager_id: string | null }>(
    `SELECT id, name, template, mode, manager_id FROM agents WHERE archived_at IS NULL AND id != ? AND space_id IS ?
       AND ((manager_id IS ? AND COALESCE(person_manager_id, '${HUMAN_ID}') = ?) OR manager_id = ? OR id = ?)`,
    [agentId, me.space_id, me.manager_id, me.person, agentId, me.manager_id]);
  return rows.map((row) => ({
    id: row.id, name: row.name, beside: row.manager_id !== agentId && row.id !== me.manager_id,
    secluded: keepsPrivateNotes({ template: row.template ?? undefined, mode: row.mode }),
  }));
}

/**
 * Every chat and task that comes from a restricted meeting, each with that meeting: the meeting itself, the tasks made in
 * it, their parts and the tasks made in their rooms, at any depth (a task's room has the task's id). Only an ask's to-do
 * keeps its chat in `conversation_id`; every other one names it in `source` ('chat:<id>'), and a security request names
 * the room that asked in its ledger (`askedIn`).
 */
const FROM_MEETINGS = `WITH RECURSIVE held(id, meeting) AS (
    SELECT id, id FROM conversations WHERE json_extract(settings, '$.meeting') IS NOT NULL
    UNION SELECT t.id, held.meeting FROM held JOIN tasks t ON t.source = 'chat:' || held.id
    UNION SELECT t.id, held.meeting FROM held JOIN tasks t ON t.conversation_id = held.id
    UNION SELECT t.id, held.meeting FROM held JOIN tasks t ON t.parent_id = held.id
    UNION SELECT t.id, held.meeting FROM held JOIN tasks t ON t.created_by = '${SYSTEM_ID}'
      AND held.id = CASE WHEN json_valid(t.ledger) THEN json_extract(t.ledger, '$.askedIn') END)`;
/** SQL: the ids of fromMeetings, for a `NOT IN (…)`. */
export const FROM_MEETING_IDS = `${FROM_MEETINGS} SELECT id FROM held`;

/**
 * SQL over `runs`: not made in a restricted meeting, one of its tasks or a part of one. A run of a deleted chat no longer
 * says where it was: whoever writes turns down for others leaves those out too (knowledge/tagger.ts).
 */
export const NOT_FROM_MEETING = `COALESCE(conversation_id, '') NOT IN (${FROM_MEETING_IDS})
  AND COALESCE(task_id, '') NOT IN (${FROM_MEETING_IDS})
  AND COALESCE(split_id, '') NOT IN (SELECT s.id FROM splits s JOIN split_groups g ON g.id = s.group_id
    WHERE g.conversation_id IN (${FROM_MEETING_IDS}) OR g.task_id IN (${FROM_MEETING_IDS}))`;

/** The ids of every chat and task that comes from a restricted meeting. */
export function fromMeetings(db: Db): Set<string> {
  return new Set(db.all<{ id: string }>(FROM_MEETING_IDS).map((row) => String(row.id)));
}

/**
 * A restricted meeting (shared/model/meeting.ts) the agent was not invited to, or a task's room that comes from one and
 * the agent is not in: what was said or done there is not for it. Without an agent: any of these – what is written down
 * for everybody.
 */
export function shutMeeting(db: Db, chatId: string, agentId = ''): boolean {
  return db.get(`${FROM_MEETINGS} SELECT 1 FROM held WHERE id = ?
    AND NOT EXISTS (SELECT 1 FROM members m WHERE m.conversation_id IN (held.id, held.meeting) AND m.member_id = ? AND m.left_at IS NULL)`, [chatId, agentId]) !== undefined;
}

/** The columns of a run (table `runs`) that say whose it is. */
export interface RunPlace { agent_id: string; conversation_id: string | null; task_id: string | null; split_id: string | null }

/**
 * Whose saved run may `agentId` read: 'mine', a teammate's name, or undefined. 23.12.2026 (2.1.133, Stanislaus: every agent may
 * read the agents' runs). Private stays private: a run holds the words and files it worked with as they were, so nobody else gets
 * one of an assistant or a double (their manager and reports, who find their notes, neither), or of a chat or task in a private
 * space the reader does not belong to. A chat or task that is gone no longer says where it was: such a run stays its own agent's.
 * A to-do marked "Only me" hides nothing (tasks/service.ts), so neither does its run.
 */
export function runReach(db: Db, agentId: string): (run: RunPlace) => string | undefined {
  const mates = namesOf(mateRows(db, agentId).filter((row) => !row.secluded));
  const mySpace = db.get<{ space_id: string | null }>('SELECT space_id FROM agents WHERE id = ?', [agentId])?.space_id;
  const shut = new Set(db.all<{ id: string }>("SELECT id FROM spaces WHERE kind = 'private'").map((row) => row.id).filter((id) => id !== mySpace));
  const held = fromMeetings(db); // read once: a search asks about many chats and tasks
  const uninvited = (id: string) => held.has(id) && shutMeeting(db, id, agentId);
  const known = new Map<string, boolean>();
  const once = (key: string, look: () => boolean) => { let open = known.get(key); if (open === undefined) known.set(key, open = look()); return open; };
  const outside = (space: string | null) => space === null || !shut.has(space);
  const chat = (id: string | null) => id === null || once(`chat ${id}`, () => {
    const row = db.get<{ space_id: string | null }>('SELECT space_id FROM conversations WHERE id = ?', [id]);
    return row !== undefined && outside(row.space_id) && !uninvited(id);
  });
  const task = (id: string | null) => id === null || once(`task ${id}`, () => {
    const row = db.get<{ space_id: string | null; conversation_id: string | null }>('SELECT space_id, conversation_id FROM tasks WHERE id = ?', [id]);
    return row !== undefined && outside(row.space_id) && chat(row.conversation_id) && !uninvited(id);
  });
  const part = (id: string | null) => id === null || once(`part ${id}`, () => {
    const row = db.get<{ conversation_id: string | null; task_id: string | null }>('SELECT g.conversation_id, g.task_id FROM splits s JOIN split_groups g ON g.id = s.group_id WHERE s.id = ?', [id]);
    return row !== undefined && chat(row.conversation_id) && task(row.task_id);
  });
  return (run) => {
    if (run.agent_id === agentId) return 'mine';
    const name = mates.get(run.agent_id);
    return name !== undefined && chat(run.conversation_id) && task(run.task_id) && part(run.split_id) ? name : undefined;
  };
}

/** Does the memory note `rel` belong to what `agentId` reaches? */
export function reaches(db: Db, agentId: string, mates: ReadonlyMap<string, string> = teammates(db, agentId)): (rel: string) => boolean {
  const { spaceId, conversations } = agentReach(db, agentId);
  const chats = new Set(conversations);
  return (rel) => {
    const [top, owner] = rel.split('/');
    if (top === 'agents') return owner === agentId || mates.has(owner);
    if (top === 'branches') return owner === spaceId;
    if (top === 'chats') return chats.has(owner);
    return true;
  };
}
