// Does a person wait on this agent? One answer for both who ask it: the end of a turn, which leaves that person a failed or
// stopped line when the turn breaks off (turn-finish.ts personLine), and the turn gate, which lets such a turn go first
// (dispatch-memory.ts, 10.12.2026).
// A line is awaited when it reached the agent as its own (chat/addressed.ts) or is the person's request in a task's room,
// and expects an answer (publishing.ts awaitsAnswer) – never one the agent merely read (a group line to somebody else).
// Owns: that test. Never: marks a line or posts anything.
import type { RuntimeServices } from '../contracts.ts';
import type { Message } from '../../shared/model/chat.ts';
import type { Task } from '../../shared/model/tasks.ts';
import { isHumanActor } from '../../shared/model/people.ts';
import { requestOf } from '../../shared/model/kept-line.ts';
import { addressedSeqs } from '../chat/addressed.ts';
import { roomOf } from '../tasks/thread.ts';
import { awaitsAnswer } from './publishing.ts';
import type { WakeGroup } from './dispatch-groups.ts';

/** The newest awaited line of a person in this chat after `afterSeq`, up to `upTo`. */
export function awaitedLine(services: Pick<RuntimeServices, 'db' | 'chats' | 'tasks'>, agentId: string, chatId: string, afterSeq: number, upTo = Infinity): Message | undefined {
  const own = addressedSeqs(services, agentId, chatId);
  const asked = taskRequest(services, agentId);
  const awaited = (message: Message) => message.seq > afterSeq && !namesOthersNow(message, agentId) && (own.has(message.seq) || asked(message)) && (awaitsAnswer(message, agentId) || (message.kind === 'status' && asked(message)));
  // Newest page first, back to the cursor: a page of progress lines above it never hides a newer request (round 48 B).
  for (let beforeSeq = Number.isFinite(upTo) ? upTo + 1 : undefined; ;) {
    const page = services.chats.messages(chatId, { beforeSeq, limit: 200 });
    const line = page.findLast(awaited);
    if (line || !page.length || page[0].seq <= afterSeq + 1) return line;
    beforeSeq = page[0].seq;
  }
}

/** Edited so that it names others: no longer this agent's line (an important one stays everyone's). Read here, so an edit synced from another PC counts too. */
const namesOthersNow = (m: Message, agentId: string) => m.editedAt !== undefined && m.priority !== 'important' && m.mentions.length > 0 && !m.mentions.includes(agentId);

/**
 * A person waits on this group's turn: their answer or retry, a line from their phone bubble or float bar, or an awaited
 * line in the chat it works in (`conversationId`: a task's room when the wakes named only the task) the agent has not seen.
 */
export function personWaits(services: Pick<RuntimeServices, 'db' | 'chats' | 'tasks'>, agentId: string, group: Pick<WakeGroup, 'reason' | 'origin'>, conversationId: string | undefined): boolean {
  if (group.reason === 'answer' || group.reason === 'manual') return true;
  if (group.reason === 'message' && (group.origin?.source === 'phone' || group.origin?.source === 'float')) return true;
  if (!conversationId) return false;
  try {
    const member = services.chats.members(conversationId).find((item) => item.memberId === agentId && !item.leftAt);
    return member !== undefined && awaitedLine(services, agentId, conversationId, member.readSeq) !== undefined;
  } catch {
    return false;
  }
}

/**
 * 07.12.2026 (Sara's first-task test on 0.3.35: a task typed on the Tasks page ended "Done" with its answer only in the run
 * log): the person's request in a task's room is its current agent owner's own. Their words stand there without a delivery
 * (tasks/quick.ts firstLine – the owner hears of the task once), so no addressed mark names them. Read here, from what every
 * PC holds (the task row and the line – a stored mark is local and would not follow an owner change or a turn on another
 * PC): a text line carrying task T (Message.taskId) in T's room, by the person who made or gave T, is the line of T's agent
 * owner now – after a hand-over too: that owner owes the answer there. Other people's lines stay out (15.11.2026). A task
 * made from a chat message has no such text line: its quote there is that request (shared/model/kept-line.ts requestOf).
 */
function taskRequest(services: Pick<RuntimeServices, 'tasks'>, agentId: string): (message: Message) => boolean {
  const tasks = new Map<string, Task | undefined>();
  const taskOf = (id: string) => {
    if (!tasks.has(id)) { try { tasks.set(id, services.tasks?.get(id)); } catch { tasks.set(id, undefined); } }
    return tasks.get(id);
  };
  return (message) => {
    const task = message.taskId ? taskOf(message.taskId) : undefined;
    if (!task) return false;
    const by = message.kind === 'text' ? message.authorId : requestOf(task, message);
    return isHumanActor(by) && roomOf(task) === message.conversationId && task.assigneeKind === 'agent' && task.assigneeId === agentId
      && (by === task.createdBy || by === task.assignedBy);
  };
}
