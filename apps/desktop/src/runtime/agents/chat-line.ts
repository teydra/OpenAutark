// One agent line into one chat – the shared step of a <chat> block (agents/chat-out.ts ChatOutbox) and of the chat.send
// tool (tools/builtin/chat-send.ts), so both reach the same rooms with the same rules: a task's id is its own thread
// (tasks/thread.ts – made or joined now; a part's id is its top task's room and the line names the part), anything else
// must be a chat the agent is a member of. Level: 'push' = priority 'important', 'quiet' = silent; in a task's room a line
// without a level is quiet unless it asks (an ask block or an app to-do – asks()). Files are workspace paths, file ids or
// stored-at paths (media/outputs.ts importFiles); one that cannot be attached is named, the text goes out without it.
// Ask blocks and ```app todo blocks of the posted line become to-dos (todos()); a failing to-do step is only logged.
// Owns: where one line lands and how it is posted. Never: holds a line (the pre-send look, agents/pre-send.ts), reads a block's
// syntax, or posts into a chat the agent is no member of.

import type { RuntimeServices } from '../contracts.ts';
import type { Message } from '../../shared/model/chat.ts';
import { appTodosOf, uiBlocksOf } from '../../shared/blocks/parse.ts';
import { importFiles } from '../media/outputs.ts';
import { isTaskRoom, threadOf } from '../tasks/thread.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { isPrivatePhoneCall } from '../../shared/text/chat-names.ts';
import { heardPrivateCall } from '../knowledge/acl.ts';

export type ChatLevel = 'normal' | 'push' | 'quiet';

/** Where a line to `to` lands: the chat, and whether `to` named a task (its room) – or why it cannot land. */
export type LineTarget = { conversationId: string; taskRoom: boolean } | { notMember: true } | { refused: string };

/** Agents already logged for a stray "ch_" prefix (once each per start). */
const strayPrefix = new Set<string>();

/** The chat a line to `to` (a chat id or a task's id) goes into for `agentId`, or why not. A stray "ch_" in front of a real
 *  id (old examples in a custom prompt; a model wrote "ch_1.1.2" for "1.1.2") is stripped, the line delivered and logged once. */
export function lineTarget(services: RuntimeServices, agentId: string, to: string): LineTarget {
  const target = targetOf(services, agentId, to);
  const bare = /^ch_(.+)$/.exec(to)?.[1];
  if (!('notMember' in target) || !bare) return target;
  const again = targetOf(services, agentId, bare);
  if ('notMember' in again) return target;
  if (!strayPrefix.has(agentId)) { strayPrefix.add(agentId); services.log?.info('chat line: stray "ch_" prefix stripped', { agentId, to, id: bare }); }
  return again;
}

function targetOf(services: RuntimeServices, agentId: string, to: string): LineTarget {
  if (isTaskRoom(services, to)) {
    try { return { conversationId: threadOf(services, to, agentId).id, taskRoom: true }; } catch (error) {
      return { refused: error instanceof Error ? error.message : String(error) };
    }
  }
  const memberOf = (id: string): boolean => {
    try { return services.chats.members(id).some((item) => item.memberId === agentId && !item.leftAt); } catch { return false; } // no such chat
  };
  return memberOf(to) ? { conversationId: to, taskRoom: false } : { notMember: true };
}

type CallPlaces = Partial<Pick<RuntimeServices, 'db' | 'runs' | 'splits' | 'chats'>>;

/** Is `chatId` a private phone call's chat? A chat that is gone counts for an agent that heard a call. */
export function isCallChat(services: CallPlaces, agentId: string, chatId: string | undefined): boolean {
  if (!chatId) return false;
  const chat = services.chats?.get(chatId);
  return chat ? isPrivatePhoneCall(chat.settings) : !!services.db && heardPrivateCall(services.db, agentId);
}

/** The private phone call this run is a turn of (itself, or as a part of one). */
export function callChatOf(services: CallPlaces, agentId: string, runId: string): string | undefined {
  const run = services.runs?.get?.(runId);
  const split = run?.splitId ? services.splits?.get(run.splitId) : undefined;
  // A part's `chat` is a free label (agents.split): one that names no chat is not a call whose meeting is gone.
  const label = split && run?.conversationId === split.split.chat && !services.chats?.get(split.split.chat ?? '');
  return [label ? undefined : run?.conversationId, split?.group.conversationId].find((id): id is string => isCallChat(services, agentId, id));
}

/** Throws for a line of a private call's run into any other chat – before it is held, handed to a part, or posted. */
export function refuseOutsideCall(services: CallPlaces, agentId: string, runId: string, conversationId: string): void {
  const call = callChatOf(services, agentId, runId);
  if (call && call !== conversationId) throw new WorkforceError('forbidden', 'This is a private phone call: nothing of it is posted into another chat. Answer in this call\'s chat.');
}

/** Posts one line of `agentId` into the target's chat; `fileErrors` names files that could not be attached. */
export async function postLine(services: RuntimeServices, input: {
  agentId: string; runId: string; to: string; target: { conversationId: string; taskRoom: boolean }; level: ChatLevel; body: string; files: readonly string[];
  meta?: Record<string, unknown>; // Beta: a call turn's line into its call's chat carries the call (agents/chat-tool.ts)
}): Promise<{ message: Message; fileErrors: string[] }> {

  const { conversationId, taskRoom } = input.target;
  refuseOutsideCall(services, input.agentId, input.runId, conversationId);
  const files = input.files.length ? await importFiles(services, input.agentId, input.files) : undefined;
  const quiet = input.level === 'quiet' || (taskRoom && input.level === 'normal' && !asks(input.body)); // a task's room: quiet by default
  const message = services.chats.send({
    conversationId, body: input.body, authorId: input.agentId, authorKind: 'agent', runId: input.runId,
    priority: input.level === 'push' ? 'important' : 'normal', silent: quiet, meta: { ...input.meta, level: input.level }, // level: what was asked (a task's room stores normal as silent; net-repeat.ts reads it)
    ...(taskRoom ? { taskId: input.to } : {}), ...(files?.attachments.length ? { attachments: files.attachments } : {}),
  });
  // The message is out: a failing to-do step is only logged, never told as a line that did not arrive.
  try { todos(services, message); }
  catch (error) { services.log.warn('chat line to-dos failed', { runId: input.runId, messageId: message.id, error: String(error) }); }
  return { message, fileErrors: files?.errors ?? [] };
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
