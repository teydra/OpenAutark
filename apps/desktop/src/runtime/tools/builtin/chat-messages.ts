// The agent's own messages (B-050 K10), through ChatService with the agent as `by`: chat.edit changes or (delete: true) deletes
// only the agent's own finished messages (as chat lines show them: "#232", "1.1.2 #232"); the service refuses anyone else's
// (chat/message-edits.ts, chat/lifecycle.ts removeMessage). Of its status lines only its older work updates go: the others
// (members, name, lead, tasks, calendar …) record what happened in the chat and stand in for an approval of these calls,
// so they stay. chat.delete (until 0.3.70) is chat.edit with delete: true. A chat's own settings change with chat.update
// (chat-update.ts).
// Owns: this tool definition and the delete rule. Never: changes another member's message.

import type { ToolContext, ToolDef } from '../types.ts';
import { CHAT_ID_PROPERTY, failure, json, SEQ_PROPERTY } from '../types.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import type { Message } from '../../../shared/model/chat.ts';
import { markRefusal } from '../../agents/chat-line.ts';
import { messageRef, parseMessageRef } from '../../context/message-ref.ts';
import { defineTool, internal, namedMessage } from './util.ts';

/** A work-update line the agent posted before 13.11.2026 (B-047 D4: details.by 'agent'). */
const workUpdate = (message: Message): boolean => message.meta.status?.type === 'note' && message.meta.status.details?.by === 'agent';

/** The agent's own finished message the call names (in a chat it is a member of), or why not. */
function ownMessage(ctx: ToolContext, args: Which): Message | string {
  if (args.seq === undefined) return 'Name the message: seq, as chat lines show it ("#232" or "1.1.2 #232").';
  const message = namedMessage(ctx, args.seq, args.chat);
  if (!message) return 'No such message.';
  if (message.authorId !== ctx.agent.id) return 'Only my own messages can be changed.';
  if (message.state === 'streaming') return 'This message is still being written.';
  if (message.kind !== 'text' && message.kind !== 'status') return 'Only my own text messages and status lines can be changed.';
  if (message.kind === 'status' && !workUpdate(message)) return 'This line records what happened in the chat: it stays.';
  return message;
}

/** A refusal of the service as a tool result (its message is meant for the agent). */
function refused(error: unknown) {
  if (error instanceof WorkforceError && ['forbidden', 'conflict', 'bad_request', 'not_found'].includes(error.code)) return failure(error.message);
  throw error;
}

/** seq: a number or "1.1.2 #232" (SEQ_PROPERTY); an old call's messageId comes here too (oldFields). */
type Which = { chat?: string; seq?: number | string };

/** Deletes the message: a text of mine or one of my older work updates. */
function remove(ctx: ToolContext, args: Which) {
  const message = ownMessage(ctx, args);
  if (typeof message === 'string') return failure(message);
  try {
    ctx.services.chats.removeMessage(message.id, ctx.agent.id);
    return json({ ok: true, deleted: messageRef(message) });
  } catch (error) { return refused(error); }
}

const editMessage = defineTool<Which & { text?: string; delete?: boolean }>({
  name: 'chat.edit',
  description: 'Changes the text of one of my own messages, or deletes it. The chat marks a changed message as edited.',
  inputSchema: {
    type: 'object',
    properties: {
      chat: CHAT_ID_PROPERTY,
      seq: SEQ_PROPERTY,
      text: { type: 'string', minLength: 1, maxLength: 60_000, description: 'The new text. A line with my finished sign keeps it when this starts with :finished: again.' },
      delete: { type: 'boolean', description: 'true: the message goes.' },
    },
    additionalProperties: false,
  },
  replaces: { 'chat.delete': (args) => ({ ...args, delete: true }) },
  oldFields: { chatId: 'chat', messageId: 'seq' },
  category: 'think',
  needs: {},
  describe: (args, ctx) => {
    const ref = parseMessageRef(args.seq ?? '');
    return internal(`${args.delete ? 'Delete' : 'Edit'} message${ref ? ` ${ref.chat ? `${ref.chat} ` : ''}#${ref.seq}` : ''}`, ref?.chat ?? args.chat ?? ctx.conversationId);
  },
  async run(args, ctx) {
    if (args.delete && args.text !== undefined) return failure('Either text, to change the message, or delete: true – not both.');
    if (args.delete) return remove(ctx, args);
    if (args.text === undefined) return failure('Give text, the new text – or delete: true to delete the message.');
    const message = ownMessage(ctx, args);
    if (typeof message === 'string') return failure(message);
    if (message.kind !== 'text') return failure('Only my own text messages can be edited; a work update can only go (delete: true).');
    const unmarkable = markRefusal(args.text, message.meta.level === 'quiet' ? 'quiet' : 'normal', { s: ctx.services, agentId: ctx.agent.id, conversationId: message.conversationId });
    if (unmarkable) return failure(unmarkable);
    try {
      const edited = ctx.services.chats.edit(message.id, args.text, ctx.agent.id);
      return json({ ok: true, edited: messageRef(edited) });
    } catch (error) { return refused(error); }
  },
});

export const chatMessageTools: ToolDef[] = [editMessage];
