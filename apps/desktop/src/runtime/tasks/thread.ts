// A task's thread: one quest's or to-do's history – a conversation whose id IS the task id (`task_…`), so an agent
// writes there with <chat to="task_…">. Made on demand (first line, event line or opened by the person); two PCs make
// the same id and sync merges the rows. Members: the people the task concerns (owner, maker or giver), its agent owner
// as lead, and the agents that made or gave it; a person's to-do naming no agent has their assistant as lead. Each
// later call adds who is missing and makes the current owner lead – nobody is removed. Late joiners read the whole
// history, except a person's line quoted from a chat they do not read (keepQuotesFor). It is no list row, named by its
// task; a person's line there wakes the owner with the task. Event lines are quiet status lines.
// "Is this a task's room?" is "is there a task with this id?" (isTaskRoom). A task's work happens in its room
// (roomFor); a part has no room of its own – its lines go into its top task's room (roomOf), each carrying the part's
// id, and a wake there is on the woken agent's own task (taskInRoom). Older parts' threads stay as they are.
// Owns: finding and making threads, members and lead, event lines, quoted-line visibility, which threads hold news,
// and removing a thread. Never: changes the task or takes anyone out of its thread.

import { taskDoneNewsSql } from '../chat/task-done-news.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { hasActiveHuman } from '../../shared/text/chat-sections.ts';
import type { Conversation, Message, StatusLine } from '../../shared/model/chat.ts';
import { isPersonId } from '../../shared/model/people.ts';
import { isPluginAuthor } from '../../shared/model/external-contacts.ts';
import { isFinished, type Task, type TaskView, ownerOf } from '../../shared/model/tasks.ts';
import type { RuntimeServices } from '../contracts.ts';
import { ceosReading, chatAccess, readsTask } from '../people/access.ts';
import { activePerson } from '../people/repo.ts';
import { personalAssistant } from '../day/assistant.ts';
import { taskSpace } from './space.ts';
import { LINE_ELSEWHERE } from '../../shared/model/kept-line.ts';

type ThreadDeps = Pick<RuntimeServices, 'db' | 'chats' | 'tasks'> & Partial<Pick<RuntimeServices, 'org' | 'log'>>;

/** Whether conversation `id` is a task's room: a task with this id exists (a failing lookup is no room). */
export function isTaskRoom(s: Partial<Pick<RuntimeServices, 'tasks'>>, id: string): boolean {
  return taskRoomState(s, id) === true;
}

/** False only after a successful lookup; unknown is not evidence that a room is not a task. */
export function taskRoomState(s: Partial<Pick<RuntimeServices, 'tasks'>>, id: string): boolean | undefined {
  try { return s.tasks ? Boolean(s.tasks.get(id)) : undefined; } catch { return undefined; }
}

/** The owner, or a colleague still in the organisation. */
const isPerson = (s: ThreadDeps, id: string | undefined): id is string => id === HUMAN_ID || (id !== undefined && isPersonId(id) && Boolean(activePerson(s.db, id)));

/** An active agent of the org (never the person, a colleague, the system or a bridged contact). */
function isAgent(s: ThreadDeps, id: string | undefined): id is string {
  if (id === undefined || id === HUMAN_ID || id === SYSTEM_ID || isPersonId(id) || id.startsWith('ext:')) return false;
  const agent = s.org?.get(id);
  return agent !== undefined && !agent.archivedAt;
}

/** The people the task concerns: its owner, maker or giver when that is a person. */
function peopleOf(s: ThreadDeps, task: Task): string[] {
  return [...new Set([task.assigneeKind === 'human' ? ownerOf(task) : undefined, task.createdBy, task.assignedBy].filter((id) => isPerson(s, id)))];
}

/**
 * The agents of the thread – its owner (the lead), the ones that gave or made it, and `joining` – and its lead. A person's
 * to-do none of them is an agent of gets that person's assistant as lead.
 */
function agentsOf(s: ThreadDeps, task: Task, joining?: string): { agents: string[]; lead?: string } {
  const owner = task.assigneeKind === 'agent' && isAgent(s, task.assigneeId) ? task.assigneeId : undefined;
  const agent = (id: string | undefined): id is string => isAgent(s, id);
  const parties = [owner, task.assignedBy, task.createdBy].filter(agent);
  const helper = !parties.length && task.assigneeKind === 'human' && s.org ? personalAssistant({ org: s.org }, ownerOf(task))?.id : undefined;
  const agents = [...parties, helper, joining].filter(agent);
  const lead = owner ?? agents[0]; // a party, else the assistant, else the one joining
  return { agents: [...new Set(agents)], ...(lead ? { lead } : {}) };
}

/**
 * Another CEO opens a room that only agents are in: he reads it as he reads every company chat, without being a member.
 * Joining him for a look would turn the agents' room into a chat of his, for him and for the owner; his first line there
 * joins him (people/rpc-chats.ts). Without that right (an employee) opening is still the way in.
 */
function looksIn(s: ThreadDeps, room: Conversation, by: string): boolean {
  return isPersonId(by) && !hasActiveHuman({ members: s.chats.members(room.id) }) && chatAccess(s.db, by, room) !== undefined;
}

/**
 * The room of task `taskId` (a part's: its top task's – roomOf), found or made now (see the header), with the people and
 * agents of that task and of the part. `by` opens it: an agent, or a colleague who reads the task, joins it (another CEO
 * only looks into a room of agents – looksIn); an unknown task – or one the colleague does not read – is 'not_found'.
 */
export function threadOf(s: ThreadDeps, taskId: string, by: string = SYSTEM_ID): Conversation {
  const task = s.tasks.get(taskId);
  if (!task) throw new WorkforceError('not_found', `Task ${taskId} not found.`, { details: { taskId } });
  const agentBy = isAgent(s, by) ? by : undefined;
  if (isPersonId(by) && !readsTask(s.db, by, task)) throw new WorkforceError('not_found', 'Task not found.', { details: { taskId } });
  const roomId = roomOf(task);
  const top = roomId === task.id ? task : s.tasks.get(roomId);
  if (!top) throw new WorkforceError('not_found', `Task ${roomId} not found.`, { details: { taskId: roomId } });
  const part = top === task ? undefined : task;
  const found = s.chats.get(roomId);
  const concerned = [...peopleOf(s, top), ...(part ? peopleOf(s, part) : [])];
  const looks = found !== undefined && !concerned.includes(by) && looksIn(s, found, by);
  const people = [...new Set([...concerned, ...(isPersonId(by) && !looks ? [by] : [])])];
  const { agents, lead } = agentsOf(s, top, agentBy);
  if (part) agents.push(...[part.assigneeKind === 'agent' ? part.assigneeId : undefined, part.assignedBy, part.createdBy].filter((id): id is string => isAgent(s, id) && !agents.includes(id)));
  if (found) {
    if (looks) keepQuotesFor(s, roomId, [by]);
    settle(s, found, [...people, ...agents], lead, by);
    return s.chats.get(roomId) ?? found;
  }
  const colleagues = people.filter((id) => isPersonId(id));
  return s.chats.create({
    id: roomId, title: '', agentIds: agents, people: colleagues, createdBy: by,
    humans: people.includes(HUMAN_ID) || (!agents.length && !colleagues.length), // nobody else: the person (who reads every task)
    ...(lead ? { lead } : {}),
    ...(taskSpace(s, top) ? { spaceId: taskSpace(s, top) } : {}),
    settings: { history: 'full', keep: 'always' }, // the task's own history: nothing goes from it by itself, also once it is done
  });
}

/**
 * Whether somebody else than the owner reads what is written to task `taskId`: who is in its room, and whom the next line
 * there brings in (threadOf). Not known counts as read by others. Another CEO does not count until he is in one of them: he
 * may read all of the company's work, also what the router makes of a line without a place, so nothing would be kept from him.
 */
export function othersRead(s: ThreadDeps, taskId: string): boolean {
  const task = s.tasks.get(taskId);
  if (!task) return true;
  const top = task.parentId ? s.tasks.get(task.parentId) : undefined;
  const here = s.chats.members(roomOf(task)).filter((member) => member.kind !== 'agent' && member.leftAt === undefined).map((member) => member.memberId);
  return [...here, ...peopleOf(s, task), ...(top ? peopleOf(s, top) : [])].some((id) => id !== HUMAN_ID);
}

/** The room a task's work happens in: a top task's own, a part's its top task's (one log per task, P4). */
export function roomOf(task: Pick<Task, 'id' | 'parentId'>): string {
  return task.parentId ?? task.id;
}

/**
 * The task of room `roomId` that `agentId` works on there – what a wake from a line there carries: `about` (the task the
 * line is about) when it is theirs, else the room's own task when it is theirs, else their open part of it (any part of
 * theirs when none is open), else the room's own. Undefined when no task has that id.
 */
export function taskInRoom(s: Pick<RuntimeServices, 'tasks'>, roomId: string, agentId: string, about?: string): string | undefined {
  let room: TaskView | undefined;
  try { room = s.tasks.get(roomId); } catch { room = undefined; }
  if (!room) return undefined;
  const mine = (task: Task) => task.assigneeKind === 'agent' && task.assigneeId === agentId;
  const tasks: Task[] = [room, ...room.steps];
  const named = about === undefined ? undefined : tasks.find((task) => task.id === about && mine(task));
  if (named) return named.id;
  if (mine(room)) return room.id;
  const parts = room.steps.filter(mine);
  return (parts.find((part) => !isFinished(part.status)) ?? parts[0] ?? room).id;
}

/** The room of `task` for `agentId`'s turn, made or joined now (threadOf); undefined when it cannot be (logged). */
export function roomFor(s: ThreadDeps, task: Pick<Task, 'id' | 'parentId'>, agentId: string): string | undefined {
  try { return threadOf(s, task.id, agentId).id; } catch (error) {
    s.log?.warn('the task\'s room was not made', { taskId: task.id, error: String(error) });
    return undefined;
  }
}

/**
 * Adds the members `wanted` that are missing and makes `lead` the lead – quietly (the event line says it). A person who
 * joins never reads a line quoted here from a chat they do not read: that line keeps only its link (keepQuotesFor).
 */
function settle(s: ThreadDeps, chat: Conversation, wanted: string[], lead: string | undefined, by: string): void {
  const members = s.chats.members(chat.id);
  const missing = wanted.filter((id) => !members.some((member) => member.memberId === id && !member.leftAt));
  const leads = lead !== undefined && !members.some((member) => member.memberId === lead && member.role === 'lead');
  keepQuotesFor(s, chat.id, missing);
  if (missing.length || leads) s.chats.setMembers(chat.id, { add: missing, ...(lead ? { lead } : {}) }, by, { quiet: true });
}

/** A person's line kept in a thread (tools/builtin/tasks-util.ts keepPersonLine): where, which line, whose, when. */
export interface KeptQuote { conversationId: string; messageId: string; seq: number; authorId: string; at: number }

/** Every one of `people` reads the line `quote` names in the chat it was written in (the owner reads every chat). */
export function readQuote(s: Pick<RuntimeServices, 'db' | 'chats'>, people: readonly string[], quote: Pick<KeptQuote, 'conversationId' | 'at'>): boolean {
  const chat = s.chats.get(quote.conversationId);
  return people.every((id) => {
    if (id === HUMAN_ID) return true;
    const access = chat ? chatAccess(s.db, id, chat) : undefined;
    return access !== undefined && typeof quote.at === 'number' && quote.at >= access.from;
  });
}

/**
 * Chat line `line` kept as a quoted entry in task `taskId`'s room (a quiet system line linked to the original, its writer
 * named in the quote – never the writer's own line there: that would count as read by an agent that owns the task):
 * whole when everybody who reads that room (its people, and a CEO it is open to: ceosReading) reads the chat it was
 * written in, else only its link – its words stay where they were written. Used for the person's line an agent's turn
 * started from (tools/builtin/tasks-util.ts keepPersonLine).
 * Answers whether the words stand there. Never throws (threadEvent logs a failure).
 */
export function keepLine(s: ThreadDeps, taskId: string, line: Pick<Message, 'id' | 'conversationId' | 'seq' | 'authorId' | 'createdAt' | 'body'>): boolean {
  const quote: KeptQuote = { conversationId: line.conversationId, messageId: line.id, seq: line.seq, authorId: line.authorId, at: line.createdAt };
  let whole = false;
  try {
    const room = threadOf(s, taskId).id;
    const people = s.chats.members(room).filter((member) => member.kind === 'human' && !member.leftAt).map((member) => member.memberId);
    whole = readQuote(s, [...people, ...ceosReading(s.db, room)], quote);
  } catch { whole = false; }
  return Boolean(threadEvent(s, taskId, { type: 'note', text: whole ? line.body : LINE_ELSEWHERE, details: { taskId, quote } })) && whole;
}

/**
 * Before the people among `joining` read the thread: each line quoted there whole from a chat one of them does not read
 * gives way to its link-only line (same quote, LINE_ELSEWHERE) – its words stay where they were written (R1.1).
 */
export function keepQuotesFor(s: Pick<ThreadDeps, 'db' | 'chats'>, threadId: string, joining: readonly string[]): void {
  const people = joining.filter((id) => isPersonId(id));
  if (!people.length) return;
  for (const line of s.chats.messages(threadId, { limit: 500 })) {
    const status = line.kind === 'status' ? line.meta.status : undefined;
    const quote = status?.details?.quote as KeptQuote | undefined;
    if (!status || !quote || status.text === LINE_ELSEWHERE || readQuote(s, people, quote)) continue;
    s.chats.removeMessage(line.id, SYSTEM_ID);
    s.chats.status(threadId, { ...status, text: LINE_ELSEWHERE }, { authorId: line.authorId, taskId: line.taskId ?? threadId });
  }
}

/**
 * A quiet event line about task `taskId` in its room (made when missing; a part's: its top task's, the line carrying the
 * part's id and naming the part first when its words do not – "Sign the build · Ida → Leo"; a person's kept line stays
 * their words): a status line – no wake, no push, never unread – by `by` (shown as the system when `by` is no member).
 * Undefined when it could not be written (logged, never thrown).
 */
export function threadEvent(s: ThreadDeps, taskId: string, line: string | StatusLine, by: string = SYSTEM_ID): Message | undefined {
  try {
    const room = threadOf(s, taskId).id;
    const status: StatusLine = typeof line === 'string' ? { type: 'note', text: line, details: { taskId } } : line;
    const task = room === taskId || status.details?.quote ? undefined : s.tasks.get(taskId);
    const title = excerpt(task?.title ?? '', 60);
    const plugin = isPluginAuthor(task?.createdBy) ? { plugin: task?.createdBy } : {}; // the title in front is its words (context/plugin-lines.ts)
    const named = title && !status.text.includes(title) ? { ...status, text: `${title} · ${status.text}`, details: { ...plugin, ...status.details } } : status;
    return s.chats.status(room, named, { authorId: by, taskId });
  } catch (error) {
    s.log?.warn('task thread event failed', { taskId, error: String(error) });
    return undefined;
  }
}

/** The tasks whose thread holds lines `memberId` has not read – not their own, no quiet or status line (the dot on a task). */
export function threadNews(s: Pick<RuntimeServices, 'db'>, memberId: string): string[] {
  return s.db.all<{ id: string }>(
    `SELECT m.conversation_id AS id FROM members m
     WHERE m.member_id = ? AND m.left_at IS NULL AND EXISTS (SELECT 1 FROM tasks t WHERE t.id = m.conversation_id)
       AND EXISTS (SELECT 1 FROM messages x WHERE x.conversation_id = m.conversation_id AND x.seq > m.read_seq
         AND (x.silent = 0 OR ${taskDoneNewsSql("x", "m.member_id")}) AND x.state != 'streaming' AND x.author_id != m.member_id)`,
    [memberId],
  ).map((row) => row.id);
}

/** A removed task takes its room along – a part its thread from before P4 (nothing happens when it has none). */
export function dropThread(s: Pick<RuntimeServices, 'chats'>, taskId: string): void {
  if (s.chats.get(taskId)) s.chats.remove(taskId);
}
