// A task's thread (Quests round 20.11.2026, owner: "pro einzelnen Task einen Chat …, also einen Verlauf"): the history of
// one quest or to-do – a conversation whose id IS the task id (`task_…`), so an agent writes there with
// <chat to="task_…"> and its lines arrive labelled with that id. Made on demand – the first time someone writes there, an
// event line is posted or the person opens the task; two PCs that make it write the same id (sync merges the rows).
// Members: the people the task concerns (its owner, maker or giver when that is a person – rebuild tasks P3: never the
// people of a chat), its owner as lead when that is an agent, and the agents that made or gave it; a
// person's to-do that names no agent at all has that person's assistant (day/assistant.ts) as lead, so their line there
// reaches someone (R2.1) – an "Only me" one too: it is theirs to do, and the AI helps around it; an agent joins when it
// writes there. Every later call adds who is missing and makes the current owner lead (after a give) – quietly; nobody is
// removed. Whoever joins later reads its whole history (settings.history 'full') – but a person's line quoted there from
// a chat the joining person does not read keeps only its link (keepQuotesFor). It is no list row
// (chat/conversation-repo.ts list skips a conversation a task has the id of) and is named by its task (chat/titles.ts); a
// person's line there wakes the task's owner with the task (chat/delivery-route.ts). Event lines (given, waiting, done,
// closed …) are quiet status lines: no wake, no push, drawn small.
// Rebuild tasks P1 (30.11.2026): "is this a task's room?" is "is there a task with this id?" (isTaskRoom) – nothing reads
// the id's form, so the short ids (user.device.counter) come without touching tasks again. P2: a task never lives in a chat
// – its room is where its work happens: an agent's turn on it runs there (roomFor, agents/turn-prepare.ts), its live bar
// shows there. P4: one log per task – a part has no room of its own; its lines, events and asks go into its top task's
// room (roomOf, the one place that says which room), each line carrying the part's id (Message.taskId) so it shows the
// part's title; the part's owner, maker and giver join that room (its owner never as lead – the top task's owner leads),
// and a wake there is on the woken agent's own task in it (taskInRoom). A part's thread from before P4 stays as it is –
// its "Earlier lines" (no line is moved: seqs and sync stay).
// Owns: finding and making a task's thread, its members and lead, its event lines, which of its quoted lines a person
// reads, which threads hold news for a person, whether a conversation is a task's room, which room a task's work happens
// in, which task of a room an agent works on there, that the person's request there is its agent owner's own (ownRequest),
// and removing a task's thread.
// Never: changes the task or takes anyone out of its thread.

import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import type { Conversation, Message, StatusLine } from '../../shared/model/chat.ts';
import { isPersonId } from '../../shared/model/people.ts';
import { isFinished, type Task, type TaskView } from '../../shared/model/tasks.ts';
import type { RuntimeServices } from '../contracts.ts';
import { chatAccess, readsTask } from '../people/access.ts';
import { activePerson } from '../people/repo.ts';
import { personalAssistant } from '../day/assistant.ts';
import { taskSpace } from './space.ts';
import { markAddressed } from '../chat/addressed.ts';
import { isHumanActor } from '../../shared/model/people.ts';

type ThreadDeps = Pick<RuntimeServices, 'db' | 'chats' | 'tasks'> & Partial<Pick<RuntimeServices, 'org' | 'log'>>;

/** Whether conversation `id` is a task's room: a task with this id exists (a failing lookup is no room). */
export function isTaskRoom(s: Partial<Pick<RuntimeServices, 'tasks'>>, id: string): boolean {
  try { return Boolean(s.tasks?.get(id)); } catch { return false; }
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
  return [...new Set([task.assigneeKind === 'human' ? task.assigneeId ?? HUMAN_ID : undefined, task.createdBy, task.assignedBy].filter((id) => isPerson(s, id)))];
}

/**
 * The agents of the thread – its owner (the lead), the ones that gave or made it, and `joining` – and its lead. A person's
 * to-do none of them is an agent of gets that person's assistant as lead.
 */
function agentsOf(s: ThreadDeps, task: Task, joining?: string): { agents: string[]; lead?: string } {
  const owner = task.assigneeKind === 'agent' && isAgent(s, task.assigneeId) ? task.assigneeId : undefined;
  const agent = (id: string | undefined): id is string => isAgent(s, id);
  const parties = [owner, task.assignedBy, task.createdBy].filter(agent);
  const helper = !parties.length && task.assigneeKind === 'human' && s.org ? personalAssistant({ org: s.org }, task.assigneeId ?? HUMAN_ID)?.id : undefined;
  const agents = [...parties, helper, joining].filter(agent);
  const lead = owner ?? agents[0]; // a party, else the assistant, else the one joining
  return { agents: [...new Set(agents)], ...(lead ? { lead } : {}) };
}

/**
 * The room of task `taskId` (a part's: its top task's – roomOf), found or made now (see the header), with the people and
 * agents of that task and of the part. `by` opens it: an agent, or a colleague who reads the task, joins it; an unknown task
 * – or one the colleague does not read – is 'not_found'.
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
  const people = [...new Set([...peopleOf(s, top), ...(part ? peopleOf(s, part) : []), ...(isPersonId(by) ? [by] : [])])];
  const { agents, lead } = agentsOf(s, top, agentBy);
  if (part) agents.push(...[part.assigneeKind === 'agent' ? part.assigneeId : undefined, part.assignedBy, part.createdBy].filter((id): id is string => isAgent(s, id) && !agents.includes(id)));
  const found = s.chats.get(roomId);
  if (found) {
    settle(s, found, [...people, ...agents], lead, by);
    return s.chats.get(roomId) ?? found;
  }
  const colleagues = people.filter((id) => isPersonId(id));
  return s.chats.create({
    id: roomId, title: '', agentIds: agents, people: colleagues, createdBy: by,
    humans: people.includes(HUMAN_ID) || (!agents.length && !colleagues.length), // nobody else: the person (who reads every task)
    ...(lead ? { lead } : {}),
    ...(taskSpace(s, top) ? { spaceId: taskSpace(s, top) } : {}),
    settings: { history: 'full' },
  });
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

/** The text of a person's line kept in a thread whose people do not all read the chat it was written in (its link stays). */
export const LINE_ELSEWHERE = 'Asked in another chat – the words stay there.';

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
 * Chat line `line` kept as a quoted entry in task `taskId`'s room (a quiet line linked to the original, by its author):
 * whole when every person of that room reads the chat it was written in, else only its link – its words stay where they
 * were written. Used for the person's line an agent's turn started from (tools/builtin/tasks-util.ts keepPersonLine) and
 * for "New task from this message" (tasks/line.ts). Never throws (threadEvent logs a failure).
 */
export function keepLine(s: ThreadDeps, taskId: string, line: Pick<Message, 'id' | 'conversationId' | 'seq' | 'authorId' | 'createdAt' | 'body'>): void {
  const quote: KeptQuote = { conversationId: line.conversationId, messageId: line.id, seq: line.seq, authorId: line.authorId, at: line.createdAt };
  let whole = false;
  try {
    const people = s.chats.members(threadOf(s, taskId).id).filter((member) => member.kind === 'human' && !member.leftAt).map((member) => member.memberId);
    whole = readQuote(s, people, quote);
  } catch { whole = false; }
  threadEvent(s, taskId, { type: 'note', text: whole ? line.body : LINE_ELSEWHERE, details: { taskId, quote } }, line.authorId);
}

/**
 * Before the people among `joining` read the thread: each line quoted there whole from a chat one of them does not read
 * gives way to its link-only line (same quote, LINE_ELSEWHERE) – its words stay where they were written (R1.1).
 */
function keepQuotesFor(s: ThreadDeps, threadId: string, joining: readonly string[]): void {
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
    const title = room === taskId || status.details?.quote ? '' : excerpt(s.tasks.get(taskId)?.title ?? '', 60);
    const named = title && !status.text.includes(title) ? { ...status, text: `${title} · ${status.text}` } : status;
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
         AND x.silent = 0 AND x.state != 'streaming' AND x.author_id != m.member_id)`,
    [memberId],
  ).map((row) => row.id);
}

/**
 * The person's request in a task's room is its agent owner's own (07.12.2026, Sara's first-task test on 0.3.35: a task
 * typed on the Tasks page ended "Done" and its answer stayed in the run log). The person's words stand there without a
 * delivery (tasks/quick.ts firstLine – its owner hears of the task once, lifecycle.created), so nothing marked them as
 * the owner's (chat/addressed.ts) and the safety net (agents/turn-finish.ts personChat) did not post its closing words.
 * Here they get that mark, as a person's routed line in a task's room does (chat/delivery-route.ts): the text lines of
 * the room that carry this task, written by the person who made or gave it. Run where such a line is stored and where
 * a person's task reaches an agent (give.ts tellGiven) – the router may place the task before or after its first line
 * stands. A hand-over between agents marks nothing: what the person did not ask of that agent stays out of their sight.
 * Never throws (logged).
 */
export function ownRequest(s: Pick<RuntimeServices, 'db' | 'chats' | 'tasks'> & Partial<Pick<RuntimeServices, 'log' | 'clock'>>, taskId: string): void {
  try {
    const task = s.tasks.get(taskId);
    const owner = task?.assigneeKind === 'agent' ? task.assigneeId : undefined;
    if (!task || !owner) return;
    const askers = new Set([task.createdBy, task.assignedBy].filter((id): id is string => isHumanActor(id)));
    if (!askers.size) return;
    for (const line of s.chats.messages(roomOf(task), { limit: 200 })) {
      if (line.taskId === task.id && line.kind === 'text' && !line.silent && askers.has(line.authorId)) markAddressed(s, line, [owner]);
    }
  } catch (error) {
    s.log?.warn('the request of a task was not marked as its owner\'s', { taskId, error: String(error) });
  }
}

/** A removed task takes its room along – a part its thread from before P4 (nothing happens when it has none). */
export function dropThread(s: Pick<RuntimeServices, 'chats'>, taskId: string): void {
  if (s.chats.get(taskId)) s.chats.remove(taskId);
}
