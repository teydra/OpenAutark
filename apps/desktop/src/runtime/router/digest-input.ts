// What the company picture's model reads (task router, 07.12.2026, owner: "alle paar Stunden … Teile davon …, was in
// Chats abgeht … die KI-Calls"): the team, the previous picture, what happened to tasks since then, the person's open
// asks and the new lines of chats, task rooms and calls (a call's lines are chat lines). Cheap on purpose: only what is
// new, written lines only (no status rows, no code blocks, nothing of a turn's tool use), each line, each chat and the
// whole of it capped.
// Privacy – decided here, never by the model: every agent reads the picture, so it holds only what every agent may read
// anyway (owner, task router 07.12.2026: "only what agents of this company may read anyway"). An agent reads a chat by being in it
// (tools/builtin/util.ts isMember) and any task with its room (tasks.list): so a chat counts only while every active
// agent is in it – a group or an agents-only room of some of them stays out, and so does a chat from the next run on
// once an agent left it or a new agent is not in it –, and every task room counts.
// A call's lines are its chat's lines. A 1:1 with a person (the owner or a colleague) stays out even where it holds the
// only agent – what they ask for there reaches the router as tasks. Left out too: a chat with no agent in it,
// everything of a private space (its chats, its agents' chats, its tasks), every "Only me" to-do with its room, and what
// outside contacts wrote (their words are data nobody here vouches for, and the router acts on this picture).
// Stored secret values are masked.
// Owns: these queries, filters and caps. Never: calls a model or writes anything.

import type { RuntimeServices } from '../contracts.ts';
import { fromMeetings } from '../knowledge/acl.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { externalMemberLabel, isPluginAuthor } from '../../shared/model/external-contacts.ts';
import { isPersonId } from '../../shared/model/people.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { said, saidTitle } from '../../shared/text/plugin-label.ts';
import type { Task, TaskResult } from '../../shared/model/tasks.ts';

export type DigestInputDeps = Pick<RuntimeServices, 'db'> & Partial<Pick<RuntimeServices, 'settings' | 'secrets'>>;

export const DIGEST_LIMITS = {
  /** A line of the person, of an agent, of an agent's quiet progress note. */
  personLine: 600, agentLine: 240, quietLine: 160,
  /** All new lines of one chat; of one the person wrote in. */
  chat: 1400, personChat: 2800,
  /** What a chat takes at least: with more chats than this leaves room for, the rest is only named. */
  chatLeast: 420,
  /** All new lines together, the task changes, the open asks, the team. */
  lines: 16_000, changes: 3500, asks: 2000, team: 2200,
  /** Rows read from the database. */
  rows: 2000,
};

export interface DigestInput {
  /** The user message of the digest call. */
  text: string;
  newLines: number;
  taskChanges: number;
  /** Chats whose lines are in `text`. */
  chats: number;
  /** Everything up to this moment is in `text` – the next run starts here. */
  through: number;
}

interface MessageRow { conversation_id: string; author_id: string; author_kind: string; body: string; meta: string; silent: number; task_id: string | null; created_at: number }
interface TaskRow { id: string; title: string; status: string; assignee_kind: string; assignee_id: string | null; created_by: string; waiting_on: string | null; result: string | null; created_at: number; completed_at: number | null }

/** A reply still being written holds the next run's start back, so its words are not lost (an older one is a leftover). */
const STREAMING_MS = 3_600_000;

/** What the digest may read: task rooms and chats every active agent is in – no 1:1 with a person, nothing private, no chat without an agent. */
function reading(db: DigestInputDeps['db']) {
  const privateSpaces = new Set(db.all<{ id: string }>(`SELECT id FROM spaces WHERE kind = 'private'`).map((row) => String(row.id)));
  const agents = db.all<{ id: string; name: string; role: string; space_id: string | null; archived_at: number | null }>('SELECT id, name, role, space_id, archived_at FROM agents ORDER BY created_at, id');
  const hidden = new Set(agents.filter((agent) => agent.space_id && privateSpaces.has(agent.space_id)).map((agent) => agent.id));
  const active = new Set(agents.filter((agent) => agent.archived_at === null && !hidden.has(agent.id)).map((agent) => agent.id));
  const hiddenTasks = new Set(db.all<{ id: string; private: number; space_id: string | null; assignee_id: string | null }>('SELECT id, private, space_id, assignee_id FROM tasks')
    .filter((task) => Number(task.private) === 1 || (task.space_id !== null && privateSpaces.has(task.space_id)) || (task.assignee_id !== null && hidden.has(task.assignee_id)))
    .map((task) => String(task.id)));
  for (const id of fromMeetings(db)) hiddenTasks.add(id); // a restricted meeting, its tasks and their rooms
  const chats = new Map<string, boolean>();
  const chatReadable = (id: string): boolean => {
    let ok = chats.get(id);
    if (ok === undefined) {
      const chat = db.get<{ space_id: string | null }>('SELECT space_id FROM conversations WHERE id = ?', [id]);
      const members = db.all<{ member_id: string; left_at: number | null }>('SELECT member_id, left_at FROM members WHERE conversation_id = ?', [id]);
      const present = new Set(members.filter((member) => member.left_at === null).map((member) => member.member_id));
      // readable by all: any task's room (every agent reads it with the task), else a chat every active agent is in now –
      // never a person's 1:1 (two at most, one of them a person). Not the chat's direct mark (chat/direct.ts): older
      // pairs carry none, and it ends when someone leaves.
      const taskRoom = Boolean(db.get('SELECT 1 AS yes FROM tasks WHERE id = ?', [id]));
      const oneToOne = present.size <= 2 && [...present].some((member) => member === HUMAN_ID || isPersonId(member));
      const readableByAll = taskRoom || (!oneToOne && [...active].every((agent) => present.has(agent)));
      ok = Boolean(chat) && readableByAll && !(chat!.space_id && privateSpaces.has(chat!.space_id)) && !hiddenTasks.has(id)
        && !members.some((member) => hidden.has(member.member_id))
        && [...present].some((member) => active.has(member));
      chats.set(id, ok);
    }
    return ok;
  };
  return { agents: agents.filter((agent) => active.has(agent.id)), allAgents: new Map(agents.map((agent) => [agent.id, agent.name])), hiddenTasks, chatReadable };
}

/** One message as one line of plain words: no code or UI blocks, no line breaks. */
export function plainLine(body: string, max: number): string {
  return excerpt(body.replace(/```[\s\S]*?(```|$)/g, ' [block] ').replace(/\s+/g, ' ').trim(), max);
}

/** A stored JSON value; undefined when it is none. */
function parsed<T>(stored: string): Partial<T> | undefined {
  try { return JSON.parse(stored) as Partial<T> ?? undefined; } catch { return undefined; }
}

/** Lines that fit `cap` characters, taken from the newest, given oldest first; `left`: how many older ones did not. */
function newest(lines: readonly string[], cap: number): { kept: string[]; left: number } {
  const kept: string[] = [];
  let used = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (used + lines[i].length + 1 > cap) break;
    used += lines[i].length + 1;
    kept.push(lines[i]);
  }
  return { kept: kept.reverse(), left: lines.length - kept.length };
}

/** A block's title and its "left out" line. */
const HEAD_CHARS = 130;

/** `room` shared by weight; what a small one does not need goes to the others. */
export function shared(wants: ReadonlyArray<{ need: number; weight: number }>, room: number): number[] {
  const out = wants.map(() => 0);
  let weights = wants.reduce((sum, want) => sum + want.weight, 0);
  let left = Math.max(0, room);
  for (const i of wants.map((_, i) => i).sort((a, b) => wants[a].need / wants[a].weight - wants[b].need / wants[b].weight)) {
    out[i] = Math.min(wants[i].need, Math.floor((left * wants[i].weight) / weights));
    left -= out[i];
    weights -= wants[i].weight;
  }
  return out;
}

/** Lines from the start while they fit `cap`. */
function firstFitting(lines: readonly string[], cap: number): string[] {
  const out: string[] = [];
  let used = 0;
  for (const line of lines) {
    if (used + line.length + 1 > cap) break;
    used += line.length + 1;
    out.push(line);
  }
  return out;
}

const stamp = (ms: number, zone: string | undefined): string => {
  const options: Intl.DateTimeFormatOptions = { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false };
  try { return new Intl.DateTimeFormat('en-GB', { ...options, ...(zone ? { timeZone: zone } : {}) }).format(ms); }
  catch { return new Intl.DateTimeFormat('en-GB', options).format(ms); }
};

/**
 * The digest's input for what happened after `since` (up to `now`), on top of `previous` (the picture's text, '' for the
 * first); undefined when nothing happened that the picture may read.
 */
export function collectDigestInput(s: DigestInputDeps, since: number, now: number, previous: string): DigestInput | undefined {
  const { db } = s;
  const read = reading(db);
  const profile = (() => { try { return s.settings?.get().profile; } catch { return undefined; } })();
  const person = profile?.name?.trim() || 'the person';
  const people = new Map<string, string>();
  try { for (const row of db.all<{ id: string; name: string }>('SELECT id, name FROM people')) people.set(String(row.id), String(row.name)); } catch { /* no people yet */ }
  const nameOf = (id: string | null | undefined): string => {
    if (!id || id === HUMAN_ID) return `${person} (person)`;
    return read.allAgents.get(id) ?? (people.has(id) ? `${people.get(id)} (person)` : externalMemberLabel(id) ?? 'someone');
  };
  const streaming = db.get<{ at: number | null }>(`SELECT MIN(created_at) AS at FROM messages WHERE state = 'streaming' AND created_at > ?`, [Math.max(since, now - STREAMING_MS)])?.at;
  const through = streaming ? Math.max(since, Number(streaming) - 1) : now;

  // ---- new lines, by chat
  const rows = db.all<MessageRow>(
    `SELECT conversation_id, author_id, author_kind, body, meta, silent, task_id, created_at FROM messages
     WHERE created_at > ? AND created_at <= ? AND kind = 'text' AND state = 'final' AND author_kind IN ('human', 'agent') AND trim(body) <> ''
     ORDER BY created_at DESC, seq DESC LIMIT ?`, [since, through, DIGEST_LIMITS.rows]).reverse();
  const chats = new Map<string, { lines: string[]; person: boolean; last: number }>();
  let newLines = 0;
  for (const row of rows) {
    if (!read.chatReadable(row.conversation_id) || (row.task_id && read.hiddenTasks.has(row.task_id))) continue;
    const human = row.author_kind === 'human';
    const spoken = /"(speech|call|callId)"\s*:/.test(row.meta);
    const max = human ? DIGEST_LIMITS.personLine : row.silent ? DIGEST_LIMITS.quietLine : DIGEST_LIMITS.agentLine;
    const words = plainLine(row.body, max);
    if (!words) continue;
    const chat = chats.get(row.conversation_id) ?? { lines: [], person: false, last: 0 };
    chat.lines.push(`${stamp(Number(row.created_at), profile?.timezone)} ${nameOf(row.author_id)}${spoken ? ' (call)' : ''}: ${words}`);
    chat.person ||= human;
    chat.last = Number(row.created_at);
    chats.set(row.conversation_id, chat);
    newLines++;
  }

  const titleOf = (id: string): string => {
    const task = db.get<{ title: string; created_by: string; assignee_id: string | null; assignee_kind: string }>('SELECT title, created_by, assignee_id, assignee_kind FROM tasks WHERE id = ?', [id]);
    if (task) return `Task ${saidTitle(task.created_by, String(task.title), 90)}${task.assignee_kind === 'agent' ? ` (owner ${nameOf(task.assignee_id)})` : ''}`;
    const chat = db.get<{ title: string; title_named: number }>('SELECT title, title_named FROM conversations WHERE id = ?', [id]);
    if (chat && Number(chat.title_named) === 1 && chat.title.trim()) return `Chat "${excerpt(chat.title, 90)}"`;
    const members = db.all<{ member_id: string }>('SELECT member_id FROM members WHERE conversation_id = ? AND left_at IS NULL LIMIT 6', [id]);
    return `Chat of ${members.map((member) => nameOf(member.member_id)).join(', ')}`;
  };
  // the person's chats first, then the latest to move; every chat that fits gets its share, not the first ones everything
  const order = [...chats].sort(([, a], [, b]) => Number(b.person) - Number(a.person) || b.last - a.last);
  const shown = order.slice(0, Math.floor(DIGEST_LIMITS.lines / DIGEST_LIMITS.chatLeast));
  const unread = order.slice(shown.length).map(([id, chat]) => `${titleOf(id)} (${chat.lines.length})`);
  const shares = shared(shown.map(([, chat]) => ({
    need: Math.min(chat.lines.reduce((sum, line) => sum + line.length + 1, 0), chat.person ? DIGEST_LIMITS.personChat : DIGEST_LIMITS.chat),
    weight: chat.person ? 2 : 1,
  })), DIGEST_LIMITS.lines - shown.length * HEAD_CHARS);
  const blocks = shown.map(([id, chat], i) => {
    const fit = newest(chat.lines, shares[i]);
    // a chat's newest line is always in, cut to its share
    const kept = fit.kept.length ? fit.kept : [excerpt(chat.lines.at(-1)!, Math.max(DIGEST_LIMITS.quietLine, shares[i]))];
    const left = chat.lines.length - kept.length;
    return [`### ${titleOf(id)}`, ...(left ? [`(${left} earlier new lines left out)`] : []), ...kept].join('\n');
  });

  // ---- task changes
  const changedRows = db.all<TaskRow>(
    `SELECT id, title, status, assignee_kind, assignee_id, created_by, waiting_on, result, created_at, completed_at FROM tasks
     WHERE (created_at > ?1 AND created_at <= ?2) OR (completed_at > ?1 AND completed_at <= ?2) OR (status = 'waiting' AND updated_at > ?1 AND updated_at <= ?2)
     ORDER BY updated_at DESC LIMIT 80`, [since, through]).filter((task) => !read.hiddenTasks.has(task.id));
  const holder = (task: TaskRow): string => (task.assignee_kind === 'team' ? 'nobody yet' : nameOf(task.assignee_id));
  // the stored values as they are; only where they hold a plugin's words: a result as those, an "After: <titles>" by its ids
  const resultOf = (stored: string): string => {
    const result = parsed<TaskResult>(stored);
    return result?.plugin ? said(result.plugin, result.summary ?? '', 140) : plainLine(stored, 140);
  };
  const waitOf = (stored: string): string => {
    const wait = parsed<NonNullable<Task['waitingOn']>>(stored);
    const ids = wait?.on === 'task' && wait.why?.startsWith('After: ') ? wait.ids ?? [] : [];
    const theirs = ids.some((id) => isPluginAuthor(db.get<{ created_by: string }>('SELECT created_by FROM tasks WHERE id = ?', [id])?.created_by));
    return theirs ? `After: ${ids.join(', ')}` : plainLine(stored, 80);
  };
  const changeLine = (task: TaskRow): string => {
    const title = `${saidTitle(task.created_by, task.title, 110)} – ${holder(task)}`;
    if (task.completed_at !== null && Number(task.completed_at) > since) return `- ${task.status === 'done' ? 'done' : task.status}: ${title}${task.result ? `: ${resultOf(task.result)}` : ''}`;
    if (task.status === 'waiting') return `- waiting: ${title}${task.waiting_on ? ` (on ${waitOf(task.waiting_on)})` : ''}`;
    return `- new: ${title} (from ${nameOf(task.created_by)})`;
  };
  const changes = firstFitting(changedRows.map(changeLine), DIGEST_LIMITS.changes);
  if (!newLines && !changes.length) return undefined;

  // ---- the person's open asks: what they made themselves and is open, and what waits on them
  const asks = firstFitting(db.all<TaskRow>(
    `SELECT id, title, status, assignee_kind, assignee_id, created_by, waiting_on, result, created_at, completed_at FROM tasks
     WHERE status IN ('open', 'waiting') AND (created_by = ?1 OR assignee_kind = 'human') ORDER BY updated_at DESC LIMIT 30`, [HUMAN_ID])
    .filter((task) => !read.hiddenTasks.has(task.id))
    .map((task) => `- ${saidTitle(task.created_by, task.title, 110)} – ${task.assignee_kind === 'human' ? `waits on ${nameOf(task.assignee_id)}` : `with ${holder(task)}`}`), DIGEST_LIMITS.asks);
  const team = firstFitting(read.agents.map((agent) => `- ${agent.name}${agent.role.trim() ? ` – ${excerpt(agent.role.trim(), 70)}` : ''}`), DIGEST_LIMITS.team);

  const text = [
    `Now: ${stamp(now, profile?.timezone)}. The person: ${person}.`,
    '', '## Team', ...team,
    '', '## My previous picture', previous.trim() || '(none yet)',
    '', '## Task changes since then', ...(changes.length ? changes : ['(none)']),
    '', "## The person's open asks and what waits on them", ...(asks.length ? asks : ['(none)']),
    '', '## New lines since then', ...(blocks.length ? [blocks.join('\n\n')] : ['(none)']),
    ...(unread.length ? ['', `Also active, lines left out for space: ${excerpt(unread.join('; '), 600)}`] : []),
  ].join('\n');
  return { text: s.secrets?.redact(text) ?? text, newLines, taskChanges: changes.length, chats: blocks.length, through };
}
