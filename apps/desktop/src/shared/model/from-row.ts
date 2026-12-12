// A stored row as its model – ONE reading for every device (phone-local 02.12.2026): the PC's repositories read their SQLite
// rows with it (runtime/chat/message-repo.ts, conversation-repo.ts, tasks/repo.ts, store/agents.ts, people/repo.ts), and a
// phone reads the same rows with it when they arrive as units of the sync (ui/pwa/unit-views.ts – a unit's state is the row
// as it travels, runtime/devices/sync/tables.ts). So a column added once is read the same everywhere.
// A row as it travels leaves out what stays on one device (a message's `seq`, a chat's `last_seq` and `last_message_at`):
// read here as 0 or absent; the phone gives them its own values (ui/lib/chat-order.ts localSeq).
// Owns: the small column readers and row → Message, Conversation, Member, Task, Agent, Person. Never: SQL, I/O or rules.

import { HUMAN_ID } from '../ids.ts';
import type { Attachment, Conversation, ConversationSettings, Member, Message, MessageMeta } from './chat.ts';
import { chatOrigin, type Origin } from './origin.ts';
import type { Agent, Avatar } from './org.ts';
import { DEFAULT_PERSON_SCOPES, type Person, type PersonScopes, type PersonStatus } from './people.ts';
import { requesterOf, type Task, type TaskLedger, type TaskResult } from './tasks.ts';
import type { UiBlock } from '../blocks/catalog.ts';
import { checklistLedger, linesOfOlderPc } from './task-plan.ts';

type Row = Record<string, unknown>;

/** A JSON column's value; the fallback for none or broken text. */
export function json<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string' || value === '') return fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

/** SQLite has no booleans: 1 (or true) reads as true. */
export const bool = (value: unknown): boolean => value === 1 || value === 1n || value === true;

/** SQLite NULL → undefined (models use optional fields, never null). */
export function opt<T>(value: unknown): T | undefined {
  return value === null || value === undefined ? undefined : (value as T);
}

export function optNumber(value: unknown): number | undefined {
  return value === null || value === undefined ? undefined : Number(value);
}

/** Drops keys whose value is undefined (keeps model objects clean for deepEqual and JSON). */
export function compact<T extends object>(value: T): T {
  for (const key of Object.keys(value) as Array<keyof T>) {
    if (value[key] === undefined) delete value[key];
  }
  return value;
}

export function toMessage(row: Row): Message {
  const message: Message = {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    seq: Number(row.seq ?? 0),
    authorId: String(row.author_id),
    authorKind: String(row.author_kind) as Message['authorKind'],
    kind: String(row.kind) as Message['kind'],
    body: String(row.body),
    attachments: json<Attachment[]>(row.attachments, []),
    mentions: json<string[]>(row.mentions, []),
    priority: String(row.priority) as Message['priority'],
    state: String(row.state) as Message['state'],
    silent: bool(row.silent),
    meta: json<MessageMeta>(row.meta, {}),
    createdAt: Number(row.created_at),
  };
  const replyTo = opt<string>(row.reply_to);
  const runId = opt<string>(row.run_id);
  const taskId = opt<string>(row.task_id);
  const editedAt = optNumber(row.edited_at);
  if (replyTo) message.replyTo = replyTo;
  if (runId) message.runId = runId;
  if (taskId) message.taskId = taskId;
  if (editedAt !== undefined) message.editedAt = editedAt;
  return message;
}

export function toConversation(row: Row): Conversation {
  return {
    id: String(row.id),
    title: String(row.title),
    titleNamed: bool(row.title_named),
    spaceId: opt<string>(row.space_id),
    createdBy: String(row.created_by),
    pinned: bool(row.pinned),
    settings: json<ConversationSettings>(row.settings, {}),
    lastMessageAt: optNumber(row.last_message_at),
    lastSeq: Number(row.last_seq ?? 0),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    archivedAt: optNumber(row.archived_at),
  };
}

export function toMember(row: Row): Member {
  const member: Member = {
    conversationId: String(row.conversation_id),
    memberId: String(row.member_id),
    kind: String(row.kind) as Member['kind'],
    role: String(row.role) as Member['role'],
    readSeq: Number(row.read_seq ?? 0),
    joinedAt: Number(row.joined_at),
  };
  if (row.left_at !== null && row.left_at !== undefined) member.leftAt = Number(row.left_at);
  return member;
}

/** The stored origin (source_label falls back to the source); a row with only its chat (an older PC's) came from that chat. */
function originOf(row: Row): Origin | undefined {
  const source = opt<string>(row.source);
  if (source !== undefined) return { source: String(source), label: String(opt<string>(row.source_label) ?? source) };
  const chat = opt<string>(row.conversation_id);
  return chat === undefined ? undefined : chatOrigin(String(chat));
}

export function toTask(row: Row): Task {
  const task: Task = {
    id: String(row.id),
    kind: row.kind === 'quest' ? 'quest' : 'todo',
    title: String(row.title),
    notes: String(row.notes),
    status: String(row.status) as Task['status'],
    assigneeKind: String(row.assignee_kind) as Task['assigneeKind'],
    createdBy: String(row.created_by),
    requester: '',
    priority: Number(row.priority) as Task['priority'],
    ledger: json<TaskLedger>(row.ledger, {}),
    sort: Number(row.sort),
    rev: Number(row.rev),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
  const set = <K extends keyof Task>(key: K, value: Task[K] | undefined) => { if (value !== undefined) task[key] = value; };
  set('conversationId', opt<string>(row.conversation_id));
  set('spaceId', opt<string>(row.space_id));
  set('origin', originOf(row));
  set('messageId', opt<string>(row.message_id));
  set('parentId', opt<string>(row.parent_id));
  const assignee = opt<string>(row.assignee_id);
  // The person is stored without an id: a row an older PC (0.3.28–0.3.35) still sends with 'human' reads the same.
  set('assigneeId', task.assigneeKind === 'human' && assignee === HUMAN_ID ? undefined : assignee);
  set('at', optNumber(row.at));
  set('minutes', optNumber(row.minutes));
  set('doneWhen', opt<string>(row.done_when));
  set('widget', row.widget === null ? undefined : json<UiBlock | undefined>(row.widget, undefined));
  set('waitingOn', row.waiting_on === null ? undefined : json<Task['waitingOn']>(row.waiting_on, undefined));
  set('result', row.result === null ? undefined : json<TaskResult | undefined>(row.result, undefined));
  set('completedAt', row.completed_at === null || row.completed_at === undefined ? undefined : Number(row.completed_at));
  set('assignedBy', opt<string>(row.assigned_by));
  task.requester = opt<string>(row.requester) ?? requesterOf(task); // the parent's rule needs its row: migration 140, tables.ts
  if (Number(row.private) === 1) task.private = true; // 0 = absent (compact rows)
  oneHome(task, json<string[]>(row.depends_on, []));
  const files = json<Attachment[]>(row.files, []);
  if (Array.isArray(files) && files.length) task.files = files; // [] or no column = absent
  return task;
}

/**
 * A row of an older PC (≤ 0.3.57) keeps some facts twice; each moves to its one home here: the tasks it comes after
 * (depends_on) into its wait, a timer's time (widget.at) into `at`, a checklist changed as lines into the checklist.
 */
function oneHome(task: Task, after: string[]): void {
  if (after.length && task.waitingOn) task.waitingOn = { ...task.waitingOn, ids: [...new Set([...(task.waitingOn.ids ?? []), ...after])] };
  if (task.widget?.type === 'timer' && 'at' in task.widget) {
    const { at, ...widget } = task.widget;
    task.widget = widget as UiBlock;
    const time = typeof at === 'string' ? Date.parse(at) : NaN;
    if (task.at === undefined && Number.isFinite(time)) task.at = time;
  }
  const items = linesOfOlderPc(task.ledger);
  if (items) task.ledger = { ...task.ledger, ...checklistLedger(items) };
}

/** The stored list of PC ids; undefined when it is empty or unreadable. */
function homesOf(value: unknown): string[] | undefined {
  const list = json<unknown>(value, []);
  const ids = Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string' && id.length > 0) : [];
  return ids.length ? ids : undefined;
}

export function toAgent(row: Row): Agent {
  return compact({
    id: String(row.id),
    name: String(row.name),
    role: String(row.role ?? ''),
    avatar: json<Agent['avatar']>(row.avatar, { kind: 'initials', value: '?', color: 0 }),
    spaceId: opt<string>(row.space_id),
    managerId: opt<string>(row.person_manager_id) ?? opt<string>(row.manager_id), // F-52: a person, else an agent
    team: opt<string>(row.team),
    mode: String(row.mode),
    skills: json<string[]>(row.skills, []),
    modelPolicy: json<Agent['modelPolicy']>(row.model_policy, {}),
    deviceId: opt<string>(row.device_id),
    homes: homesOf(row.homes),
    status: row.status === 'paused' ? 'paused' : 'idle',
    template: opt<string>(row.template),
    voice: agentVoice(row.voice),
    look: opt<string>(row.look),
    createdBy: String(row.created_by),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    archivedAt: optNumber(row.archived_at),
  });
}

const STATUSES: readonly PersonStatus[] = ['invited', 'active', 'revoked'];

/** Stored scopes → a complete, known set (unknown keys dropped, missing ones defaulted). */
export function cleanScopes(value: unknown): PersonScopes {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const spaces = raw.spaces === 'all' ? 'all'
    : Array.isArray(raw.spaces) ? [...new Set(raw.spaces.filter((id): id is string => typeof id === 'string' && id.length <= 64))].slice(0, 50)
    : DEFAULT_PERSON_SCOPES.spaces;
  return {
    spaces,
    startChats: typeof raw.startChats === 'boolean' ? raw.startChats : DEFAULT_PERSON_SCOPES.startChats,
    assignAgents: typeof raw.assignAgents === 'boolean' ? raw.assignAgents : DEFAULT_PERSON_SCOPES.assignAgents,
  };
}

/** F13: a person's role is stored in the scopes column as `role: 'ceo'`; the owner's row is always 'ceo'. */
export function toPerson(row: Row): Person {
  const id = String(row.id);
  const scopes = json<{ role?: unknown } | null>(row.scopes, {});
  const person: Person = {
    id,
    name: String(row.name),
    title: String(row.title ?? ''),
    avatar: json<Avatar>(row.avatar, { kind: 'initials', value: '' }),
    status: (STATUSES as readonly string[]).includes(String(row.status)) ? row.status as PersonStatus : 'revoked',
    owner: id === HUMAN_ID,
    role: id === HUMAN_ID || scopes?.role === 'ceo' ? 'ceo' : 'member',
    scopes: cleanScopes(scopes),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
  if (row.manager_id !== null && row.manager_id !== undefined) person.managerId = String(row.manager_id);
  if (row.joined_at !== null && row.joined_at !== undefined) person.joinedAt = Number(row.joined_at);
  if (row.revoked_at !== null && row.revoked_at !== undefined) person.revokedAt = Number(row.revoked_at);
  return person;
}

/** Read legacy voice names as well as the current JSON settings. */
function agentVoice(value: unknown): { name?: string; speed?: number } | undefined {
  if (typeof value !== 'string' || !value) return undefined;
  try { const parsed = JSON.parse(value); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed; } catch { /* legacy name */ }
  return { name: value };
}
