// One agent line into one chat – the shared step of a <chat> block (agents/chat-out.ts ChatOutbox) and of the chat.send
// tool (tools/builtin/chat-send.ts), so both reach the same rooms with the same rules: a task's id is its own thread
// (tasks/thread.ts – made or joined now; a part's id is its top task's room and the line names the part), anything else
// must be a chat the agent is a member of. Level: 'push' = priority 'important', 'quiet' = silent; in a task's room a line
// without a level is quiet unless it asks (an ask block or an app to-do – asks()) or answers: the task's owner writing
// once a task a person asked for is done (answersAsker) – that line is unread for them (the dot on the task), and its
// meta.toAsker keeps it from waking a colleague in the room (chat/delivery-route.ts). Files are workspace paths, file ids or
// stored-at paths (media/outputs.ts importFiles); one that cannot be attached is named, the text goes out without it.
// Ask blocks and ```app todo blocks of the posted line become to-dos (todos()); a failing to-do step is only logged.
// Owns: where one line lands and how it is posted. Never: holds a line (the pre-send look, agents/pre-send.ts), reads a block's
// syntax, or posts into a chat the agent is no member of.

import type { RuntimeServices } from '../contracts.ts';
import type { Message } from '../../shared/model/chat.ts';
import type { Task } from '../../shared/model/tasks.ts';
import { isHumanActor } from '../../shared/model/people.ts';
import { appTodosOf, uiBlocksOf } from '../../shared/blocks/parse.ts';
import { importFiles } from '../media/outputs.ts';
import { isTaskRoom, threadOf } from '../tasks/thread.ts';

export type ChatLevel = 'normal' | 'push' | 'quiet';

/** Where a line to `to` lands: the chat, and whether `to` named a task (its room) – or why it cannot land. */
export type LineTarget = { conversationId: string; taskRoom: boolean } | { notMember: true } | { refused: string };

/** The chat a line to `to` (a chat id or a task's id) goes into for `agentId`, or why not. */
export function lineTarget(services: RuntimeServices, agentId: string, to: string): LineTarget {
  if (isTaskRoom(services, to)) {
    try { return { conversationId: threadOf(services, to, agentId).id, taskRoom: true }; } catch (error) {
      return { refused: error instanceof Error ? error.message : String(error) };
    }
  }
  let member = false;
  try { member = services.chats.members(to).some((item) => item.memberId === agentId && !item.leftAt); } catch { /* no such chat */ }
  return member ? { conversationId: to, taskRoom: false } : { notMember: true };
}

/** Posts one line of `agentId` into the target's chat; `fileErrors` names files that could not be attached. */
export async function postLine(services: RuntimeServices, input: {
  agentId: string; runId: string; to: string; target: { conversationId: string; taskRoom: boolean }; level: ChatLevel; body: string; files: readonly string[];
}): Promise<{ message: Message; fileErrors: string[] }> {
  const { conversationId, taskRoom } = input.target;
  const files = input.files.length ? await importFiles(services, input.agentId, input.files, conversationId) : undefined;
  const plain = taskRoom && input.level === 'normal' && !asks(input.body);
  const answer = plain && answersAsker(services.tasks.get(input.to), input.agentId);
  const quiet = input.level === 'quiet' || (plain && !answer); // a task's room: quiet by default
  const message = services.chats.send({
    conversationId, body: input.body, authorId: input.agentId, authorKind: 'agent', runId: input.runId,
    priority: input.level === 'push' ? 'important' : 'normal', silent: quiet,
    ...(taskRoom ? { taskId: input.to } : {}), ...(answer ? { meta: { toAsker: true } } : {}), ...(files?.attachments.length ? { attachments: files.attachments } : {}),
  });
  // The message is out: a failing to-do step is only logged, never told as a line that did not arrive.
  try { todos(services, message); }
  catch (error) { services.log.warn('chat line to-dos failed', { runId: input.runId, messageId: message.id, error: String(error) }); }
  return { message, fileErrors: files?.errors ?? [] };
}

/**
 * Whether `agentId`'s line in `task`'s room is the answer a person waits for (08.12.2026, Sara's first setup on 0.3.37: the
 * task showed "Done", the answer came as a quiet line and nothing said it was there): the task is done, the agent owns
 * it, and a person made or gave it.
 */
function answersAsker(task: Task | undefined, agentId: string): boolean {
  return task?.status === 'done' && task.assigneeId === agentId && (isHumanActor(task.createdBy) || isHumanActor(task.assignedBy));
}

/** Whether a text asks the person something: an ask block or an ```app todo block in it (each becomes their to-do – todos()). */
export function asks(body: string): boolean {
  return uiBlocksOf(body).length > 0 || appTodosOf(body).length > 0;
}

/** Ask blocks and ```app todo blocks of a posted message become the person's to-dos, in their own savepoint (a failing one is logged). */
export function todos(services: RuntimeServices, message: Message): void {
  const blocks = uiBlocksOf(message.body);
  if (!blocks.length && !appTodosOf(message.body).length) return;
  try {
    services.db.tx(() => services.tasks.ingestBlocks(message, blocks.map((item) => item.block), blocks.map((item) => item.index)));
  } catch (error) {
    services.log?.warn('chat block to-dos failed', { messageId: message.id, error: String(error) });
  }
}
