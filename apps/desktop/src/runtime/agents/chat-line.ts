// One agent line into one chat – the shared step of a <chat> block (agents/chat-out.ts ChatOutbox) and of the chat.send
// tool (tools/builtin/chat-send.ts), so both reach the same rooms with the same rules: a task's id is its own thread
// (tasks/thread.ts – made or joined now; a part's id is its top task's room and the line names the part), anything else
// must be a chat the agent is a member of. Level: 'push' = priority 'important', 'quiet' = silent; in a task's room a line
// without a level is quiet unless it asks (an ask block or an app to-do – asks()), and a colleague addressed with an opening "@Name," joins the
// room first (bringNamed; owner 26.12.2026: the work on one feature in one chat, not in many 1:1s). Files are workspace paths, file ids or
// stored-at paths (media/outputs.ts importFiles); one that cannot be attached is named, the text goes out without it.
// A text that starts with ":finished:" is posted as a finished line (shared/text/chat-marks.ts), unless it is quiet, asks something or a to-do of this agent in that chat still waits on a person.
// Ask blocks and ```app todo blocks of the posted line become to-dos (todos()); a failing to-do step is only logged.
// Owns: where one line lands and how it is posted. Never: holds a line (the pre-send look, agents/pre-send.ts), reads a block's
// syntax, or posts into a chat the agent is no member of.

import type { RuntimeServices } from '../contracts.ts';
import type { Message } from '../../shared/model/chat.ts';
import { appTodosOf, uiBlocksOf } from '../../shared/blocks/parse.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { asks, FINISHED_SIGN, FINISHED_WORD, finishedBody, takeFinished } from '../../shared/text/chat-marks.ts';
import { foldText } from '../../shared/text/normalize.ts';
import { memberName } from '../chat/titles.ts';
import { mentionCandidates } from '../chat/mentions.ts';
import { importFiles } from '../media/outputs.ts';
import { isTaskRoom, threadOf } from '../tasks/thread.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { isLinkedDeviceCall } from '../../shared/text/chat-names.ts';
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

/** Does `chatId` limit tools to a linked-device call? A chat that is gone counts for an agent that heard a call. */
export function isCallChat(services: CallPlaces, agentId: string, chatId: string | undefined): boolean {
  if (!chatId) return false;
  const chat = services.chats?.get(chatId);
  return chat ? isLinkedDeviceCall(chat.settings) : !!services.db && heardPrivateCall(services.db, agentId);
}

/** The linked-device call this run is a turn of (itself, or as a part of one). */
export function callChatOf(services: CallPlaces, agentId: string, runId: string): string | undefined {
  const run = services.runs?.get?.(runId);
  const split = run?.splitId ? services.splits?.get(run.splitId) : undefined;
  // A part's `chat` is a free label (agents.split): one that names no chat is not a call whose meeting is gone.
  const label = split && run?.conversationId === split.split.chat && !services.chats?.get(split.split.chat ?? '');
  return [label ? undefined : run?.conversationId, split?.group.conversationId].find((id): id is string => isCallChat(services, agentId, id));
}

/** Throws for a line of a linked-device call's run into any other chat – before it is held, handed to a part, or posted. */
export function refuseOutsideCall(services: CallPlaces, agentId: string, runId: string, conversationId: string): void {
  const call = callChatOf(services, agentId, runId);
  if (call && call !== conversationId) throw new WorkforceError('forbidden', 'This is a private phone call: nothing of it is posted into another chat. Answer in this call\'s chat.');
}

/**
 * Only a direct address invites a new agent to read the whole thread. An @ in a quote, a code example or the middle
 * of a sentence is not an invitation. Include the writer and people in the name check; never guess between names.
 * The usual chat rules still handle mentions of members. An invitation that fails must not look like a delivered line.
 */
function bringNamed(services: RuntimeServices, agentId: string, conversationId: string, body: string): void {
  const start = body.trimStart();
  if (!start.startsWith('@')) return;
  const here = services.chats.members(conversationId).filter((one) => !one.leftAt);
  const ids = new Set([HUMAN_ID, ...here.map((one) => one.memberId)]);
  // Retired names still disambiguate prefixes. Use the same snapshot for names
  // and eligibility, including archived agents without earlier chat activity.
  const agents = new Map(services.org.list({ includeArchived: true, untouched: true }).map((agent) => [agent.id, agent]));
  for (const id of agents.keys()) ids.add(id);
  const names = mentionCandidates([...ids].map((memberId) => ({ memberId })), '',
    (id) => agents.get(id)?.name ?? memberName(services, id) ?? '', services.settings);
  // Match the longest complete name just as findMentions does. A comma or colon can be
  // part of the name itself: "@Mara: QA, ..." must never let Mara into QA's room.
  const address = foldText(start.slice(1));
  const candidates = names.map(({ id, name }) => ({ id, name: foldText(name.trim()) }))
    .filter(({ name }) => name && address.startsWith(name) && !/^[\p{L}\p{N}_]/u.test(address.slice(name.length)))
    .sort((a, b) => b.name.length - a.name.length);
  const name = candidates[0]?.name;
  if (!name || !/^[,:]/.test(address.slice(name.length))) return;
  const matches = new Set(candidates.filter((one) => one.name === name && !agents.get(one.id)?.archivedAt).map((one) => one.id));
  if (!matches.size) throw new Error('The named colleague is archived. Choose an active colleague.');
  // Two of that name and one of them works here: that one is meant, as in every other chat (chat/mentions.ts).
  if (here.filter((one) => one.memberId !== agentId && matches.has(one.memberId)).length === 1) return;
  if (matches.size > 1) throw new Error('More than one colleague has that name. Use a unique name to invite a colleague.');
  const [id] = matches;
  if (!id || id === HUMAN_ID || id === agentId || here.some((one) => one.memberId === id)) return;
  threadOf(services, conversationId, id);
  if (!services.chats.members(conversationId).some((one) => one.memberId === id && !one.leftAt)) throw new Error('The named colleague could not join this task.');
}

/** Posts one line of `agentId` into the target's chat; `fileErrors` names files that could not be attached. */
export async function postLine(services: RuntimeServices, input: {
  agentId: string; runId: string; to: string; target: { conversationId: string; taskRoom: boolean }; level: ChatLevel; body: string; files: readonly string[];
  meta?: Record<string, unknown>; // Beta: a call turn's line into its call's chat carries the call (agents/chat-tool.ts)
}): Promise<{ message: Message; fileErrors: string[] }> {

  const { conversationId, taskRoom } = input.target;
  refuseOutsideCall(services, input.agentId, input.runId, conversationId);
  const files = input.files.length ? await importFiles(services, input.agentId, input.files, conversationId) : undefined;
  const quiet = input.level === 'quiet' || (taskRoom && input.level === 'normal' && !asks(input.body)); // a task's room: quiet by default
  const marked = markedLine(input.body, input.level, { s: services, agentId: input.agentId, conversationId });
  if (taskRoom) bringNamed(services, input.agentId, conversationId, marked.body);
  const message = services.chats.send({
    conversationId, body: marked.body, authorId: input.agentId, authorKind: 'agent', runId: input.runId,
    priority: input.level === 'push' ? 'important' : 'normal', silent: quiet,
    meta: { ...input.meta, ...marked.meta }, // level: what was asked (a task's room stores normal as silent; net-repeat.ts reads it)
    ...(taskRoom ? { taskId: input.to } : {}), ...(files?.attachments.length ? { attachments: files.attachments } : {}),
  });
  // The message is out: a failing to-do step is only logged, never told as a line that did not arrive.
  try { todos(services, message); }
  catch (error) { services.log.warn('chat line to-dos failed', { runId: input.runId, messageId: message.id, error: String(error) }); }
  return { message, fileErrors: files?.errors ?? [] };
}

/** How an agent's text is stored as a line of this level: its words and its marks. A finished mark the line cannot carry (markRefusal) is left out. */
export function markedLine(body: string, level: ChatLevel, chat?: MarkedChat): { body: string; meta: { level: ChatLevel; finished?: true } } {
  const mark = takeFinished(body);
  const finished = mark.finished && markRefusal(body, level, chat) === undefined;
  return { body: finished ? finishedBody(mark.text) : withoutWord(body), meta: { level, ...(finished ? { finished: true as const } : {}) } };
}

/** An agent's text for a line that carries no mark: without FINISHED_WORD, the plain sign when nothing else stood there. */
export function withoutWord(body: string): string {
  const mark = takeFinished(body);
  return mark.finished ? mark.text || FINISHED_SIGN : body;
}

/** The chat a mark would stand in: what the text alone cannot show. */
export interface MarkedChat { s: Pick<RuntimeServices, 'db' | 'clock'>; agentId: string; conversationId: string }

/** The agent's newest to-do for a person whose line stands in the chat and that is due now: read or not, it still waits on them. */
function waitingOnPerson({ s, agentId, conversationId }: MarkedChat): { id: string; title: string } | undefined {
  return s.db.get<{ id: string; title: string }>(`SELECT t.id, t.title FROM tasks t JOIN messages m ON m.id = t.message_id
    WHERE m.conversation_id = ? AND t.created_by = ? AND t.assignee_kind = 'human' AND t.status IN ('open', 'waiting') AND (t."at" IS NULL OR t."at" <= ?)
    ORDER BY t.created_at DESC LIMIT 1`, [conversationId, agentId, s.clock.now()]);
}

/** Why a line that starts with the finished mark cannot carry it (shared/text/chat-marks.ts), or undefined: it says that nothing is left for the person. */
export function markRefusal(body: string, level: ChatLevel, chat?: MarkedChat): string | undefined {
  const mark = takeFinished(body);
  if (!mark.finished) return undefined;
  if (level === 'quiet') return `${FINISHED_WORD} says that something is finished, and a quiet message shows no mark: send it without quiet, or without ${FINISHED_WORD}.`;
  if (asks(mark.text)) return `${FINISHED_WORD} says that nothing is left for the person, and this text asks them something: send it without ${FINISHED_WORD}.`;
  const open = chat && waitingOnPerson(chat);
  if (open) return `${FINISHED_WORD} says that nothing is left for the person, and my to-do ${open.id} "${open.title}" in this chat still waits on them: close it if it is settled, or send this without ${FINISHED_WORD}.`;
  return undefined;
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
