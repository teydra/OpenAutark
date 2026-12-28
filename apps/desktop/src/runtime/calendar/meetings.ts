// Meetings with a time (settings.when of their chat) as calendar rows. Never stored: a row is read from the chat, so it
// shows once, moves with a new time (nothing of the old one stays) and goes with the meeting. A company meeting is one row
// of the company calendar; an invite-only meeting one row per invited person, never the company's.
// Owns: these reads. Never: writes, or shows an invite-only meeting to whoever it is not for.

import { HUMAN_ID } from '../../shared/ids.ts';
import { COMPANY_CALENDAR, LOCAL_SOURCE_ID, type CalendarEvent } from '../../shared/model/calendar.ts';
import type { ConversationSettings } from '../../shared/model/chat.ts';
import { accessOf, whenOf, type MeetingAccess, type MeetingWhen } from '../../shared/model/meeting.ts';
import { isHumanActor, OWNER_ALIAS } from '../../shared/model/people.ts';
import type { Db } from '../db/database.ts';
import { fromCompany } from '../devices/sync/own-room.ts';

export interface TimedMeeting extends MeetingWhen {
  id: string;
  title: string;
  access: MeetingAccess;
  /** Only explicitly company-wide meetings go on every employee’s calendar, not older room-only chats. */
  everyone: boolean;
  /** The persons in it (HUMAN_ID or per_…), whom its reminder is for. */
  persons: string[];
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

interface Row { id: string; title: string | null; settings: string; created_by: string; created_at: number; updated_at: number }

const SELECT = `SELECT id, title, settings, created_by, created_at, updated_at FROM conversations
  WHERE archived_at IS NULL AND json_extract(settings, '$.when.start') IS NOT NULL`;

function meetingOf(db: Db, row: Row): TimedMeeting | undefined {
  let settings: ConversationSettings;
  try { settings = JSON.parse(row.settings) as ConversationSettings; } catch { return undefined; }
  const access = accessOf(settings);
  const when = whenOf(settings.when);
  if (!access || !when) return undefined;
  const persons = personsIn(db, row.id, settings);
  return { id: row.id, title: row.title?.trim() || 'Meeting', access, everyone: settings.everyone === true, ...when, persons, createdBy: row.created_by, createdAt: row.created_at, updatedAt: row.updated_at };
}

/** The people in the meeting chat `id` (HUMAN_ID or per_…), by its own member list. */
export function personsIn(db: Db, id: string, settings: ConversationSettings): string[] {
  const members = db.all<{ member_id: string }>('SELECT member_id FROM members WHERE conversation_id = ? AND left_at IS NULL', [id]);
  // A chat sent to a member's PC has already been translated (sync/employee.ts): the CEO's row
  // is 'owner' there, even after leaving. 'human' now means the employee, never that CEO.
  const translated = settings.ownOf && fromCompany(db, id)
    && db.get('SELECT 1 FROM members WHERE conversation_id = ? AND member_id = ?', [id, OWNER_ALIAS]);
  const human = translated ? HUMAN_ID : settings.ownOf ?? HUMAN_ID;
  return [...new Set(members.filter((m) => isHumanActor(m.member_id)).map((m) => (m.member_id === HUMAN_ID ? human : m.member_id)))];
}

/** The meetings whose time overlaps [from, to), soonest first. */
export function timedMeetings(db: Db, from: number, to: number = Number.MAX_SAFE_INTEGER): TimedMeeting[] {
  const rows = db.all<Row>(`${SELECT} AND json_extract(settings, '$.when.end') > ? AND json_extract(settings, '$.when.start') < ?
    ORDER BY json_extract(settings, '$.when.start'), id`, [from, to]);
  return rows.flatMap((row) => meetingOf(db, row) ?? []);
}

export function timedMeeting(db: Db, id: string): TimedMeeting | undefined {
  const row = db.get<Row>(`${SELECT} AND id = ?`, [id]);
  return row ? meetingOf(db, row) : undefined;
}

/** Whose calendars it is in. */
export const calendarOwners = (meeting: TimedMeeting): string[] => (meeting.access === 'company' && meeting.everyone ? [COMPANY_CALENDAR] : meeting.persons);

/** The chat's id, with the person's behind it where each invited person has a row of their own. */
export const meetingRowId = (meetingId: string, ownerId: string): string =>
  (ownerId === HUMAN_ID || ownerId === COMPANY_CALENDAR ? meetingId : `${meetingId}~${ownerId}`);

export function meetingRow(meeting: TimedMeeting, ownerId: string): CalendarEvent {
  return {
    id: meetingRowId(meeting.id, ownerId), meetingId: meeting.id, ownerId, kind: 'event', title: meeting.title, startAt: meeting.start, endAt: meeting.end,
    sourceId: LOCAL_SOURCE_ID, setBy: 'person', state: 'planned', readOnly: true, createdBy: meeting.createdBy, rev: 0,
    createdAt: meeting.createdAt, updatedAt: meeting.updatedAt,
  };
}

/** The meeting rows of one calendar overlapping [from, to). */
export function meetingRows(db: Db, ownerId: string, from: number, to: number): CalendarEvent[] {
  return timedMeetings(db, from, to).filter((meeting) => calendarOwners(meeting).includes(ownerId)).map((meeting) => meetingRow(meeting, ownerId));
}

/** A meeting row by its id (meetingRowId). */
export function meetingRowById(db: Db, id: string): CalendarEvent | undefined {
  const [meetingId, personId] = id.split('~') as [string, string | undefined];
  const meeting = timedMeeting(db, meetingId);
  if (!meeting) return undefined;
  const owners = calendarOwners(meeting);
  const owner = personId ?? (owners.includes(COMPANY_CALENDAR) ? COMPANY_CALENDAR : HUMAN_ID);
  return owners.includes(owner) ? meetingRow(meeting, owner) : undefined;
}

/** An invite-only meeting this agent is not in: it reads nothing of it, here neither. */
export function shutForAgent(db: Db, meetingId: string, agentId: string): boolean {
  return db.get(`SELECT 1 FROM conversations c WHERE c.id = ? AND json_extract(c.settings, '$.meeting') IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM members m WHERE m.conversation_id = c.id AND m.member_id = ? AND m.left_at IS NULL)`, [meetingId, agentId]) !== undefined;
}
