// chat.send (06.12.2026, feedback: blocks written in text between tool calls, or a turn with no text block at all, left no
// trace the agent could check): the explicit way to post a line – a tool call with a result instead of a convention in free
// text. It posts like a <chat> block (agents/chat-line.ts: the same rooms, levels, files and to-dos) and answers with each
// message's number and id, or why a chat did not get it, so the agent knows at once whether its line went out. Posted with
// the run's id, so the closing-text safety net sees the chat as answered (agents/net-repeat.ts), as with `wf send`.
// The pre-send look (06.12.2026, owner's top ask: fewer agent lines – a tool must not be the way around the outbox's hold):
// in a chat with a person in it, lines others wrote since the agent last saw that chat (what its turn has seen –
// agents/pre-send.ts seenOf –, else its read cursor there) hold the line: nothing is posted there, the result is held: true
// with those lines, short. `force: true` skips the look. Agent-only rooms and task threads post without it.
// Owns: this tool definition. Never: posts into a chat the agent is no member of, or as anyone but the calling agent.

import type { ToolContext, ToolDef } from '../types.ts';
import { failure, json } from '../types.ts';
import { stripIdle } from '../../agents/idle-mark.ts';
import { lineTarget, postLine, type ChatLevel } from '../../agents/chat-line.ts';
import { lineList, linesSince, seenOf, withPerson, type NewLine } from '../../agents/pre-send.ts';
import { defineTool, internal } from './util.ts';

const MAX_TARGETS = 10;
const HELD_NEXT = 'Read them; send again with force: true if your line still adds something.';

type SendArgs = { to?: string | string[]; text: string; push?: boolean; quiet?: boolean; files?: string[]; force?: boolean };

/** What `level` said until 19.12.2026, in today's two words; another value stays as it is and the schema refuses it. */
const LEVELS: Readonly<Record<string, Pick<SendArgs, 'push' | 'quiet'>>> = { push: { push: true }, quiet: { quiet: true }, normal: {} };

/** The chat and task ids `to` names (default: the turn's chat), each once, or why not. */
function targetsOf(to: SendArgs['to'], fallback: string | undefined): string[] | string {
  const list = to === undefined ? (fallback ? [fallback] : []) : (Array.isArray(to) ? to : [to]).flatMap((item) => String(item).split(/[\s,]+/));
  const ids = [...new Set(list.map((item) => item.trim()).filter(Boolean))];
  if (!ids.length) return 'Give to: a chat or task id exactly as chat.list or the task list shows it (e.g. 3.1.2).';
  if (ids.length > MAX_TARGETS) return `At most ${MAX_TARGETS} chats at once.`;
  return ids;
}

/** The lines others wrote in a chat with a person since I last saw it; none in an agent-only room or when it cannot be read. */
function unseenLines(ctx: ToolContext, conversationId: string): NewLine[] {
  try {
    if (!withPerson(ctx.services, conversationId)) return [];
    const seen = seenOf(ctx.runId)?.(conversationId)
      ?? ctx.services.chats.members(conversationId).find((member) => member.memberId === ctx.agent.id)?.readSeq;
    return linesSince(ctx.services, ctx.agent.id, conversationId, seen ?? 0, 0);
  } catch (error) {
    ctx.services.log.warn('the pre-send look of chat.send failed', { runId: ctx.runId, conversationId, error: String(error) });
    return [];
  }
}

const sendMessage = defineTool<SendArgs>({
  name: 'chat.send',
  oldFields: { chat: 'to', chatId: 'to' },
  shape: (args) => {
    const { level, ...rest } = args;
    return typeof level === 'string' && Object.hasOwn(LEVELS, level) ? { ...LEVELS[level], ...rest } : args;
  },
  description: 'Posts a message into chats or task threads and confirms it went out, with its number. It posts exactly like a <chat> block; I use it when I need proof that a line arrived, or want to wait for the answer in the same call (waitFor: {reply: true}). In a chat with a person where others wrote since I last looked, it posts nothing and answers held: true with their lines, so that I read them first.',
  inputSchema: {
    type: 'object',
    properties: {
      to: {
        anyOf: [{ type: 'string', minLength: 1, maxLength: 200 }, { type: 'array', items: { type: 'string', minLength: 1, maxLength: 100 }, minItems: 1, maxItems: MAX_TARGETS }],
        description: 'A chat id or a task id (its thread) as my chats or the task list show it, e.g. 3.1.2, or up to 10 of them; default this chat.',
      },
      text: { type: 'string', minLength: 1, maxLength: 60_000 },
      push: { type: 'boolean', description: 'true: a notification on the person\'s phone and PC.' },
      quiet: { type: 'boolean', description: 'true: history only, it wakes nobody.' },
      files: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 1000 }, maxItems: 20, description: 'Workspace paths or stored files to attach.' },
      force: { type: 'boolean', description: 'true: post although others wrote since I last saw the chat, once I have read their lines and mine still adds something.' },
    },
    required: ['text'],
    additionalProperties: false,
  },
  category: 'think', waitsOn: 'none',
  needs: {},
  describe: (args, ctx) => internal('Send a message', Array.isArray(args.to) ? args.to.join(', ') : args.to ?? ctx.conversationId),
  async run(args, ctx) {
    const body = stripIdle(args.text ?? '').text.trim(); // 09.12.2026: the idle mark is never shown in a chat
    if (!body) return failure('Nothing to send: text is empty.');
    if (args.push && args.quiet) return failure('Nothing was sent: push notifies and quiet wakes nobody, so a message takes one of them.');
    const level: ChatLevel = args.push ? 'push' : args.quiet ? 'quiet' : 'normal';
    const targets = targetsOf(args.to, ctx.conversationId);
    if (typeof targets === 'string') return failure(targets);
    const sent: Array<{ chatId: string; seq: number; messageId: string; task?: string }> = [];
    const failed: Array<{ to: string; why: string }> = [];
    const heldIn: Array<{ chatId: string; newLines: string }> = [];
    const fileNotes = new Set<string>();
    for (const to of targets) {
      const where = lineTarget(ctx.services, ctx.agent.id, to);
      if (!('conversationId' in where)) {
        failed.push({ to, why: 'refused' in where ? where.refused : `I am no member of a chat ${to} (chat.list shows mine; chat.direct opens my 1:1 with a colleague).` });
        continue;
      }
      if (!args.force && !where.taskRoom) {
        const news = unseenLines(ctx, where.conversationId);
        if (news.length) { heldIn.push({ chatId: where.conversationId, newLines: lineList(news) }); continue; }
      }
      try {
        const { message, fileErrors } = await postLine(ctx.services, { agentId: ctx.agent.id, runId: ctx.runId, to, target: where, level, body, files: args.files ?? [] });
        fileErrors.forEach((line) => fileNotes.add(line));
        sent.push({ chatId: message.conversationId, seq: message.seq, messageId: message.id, ...(where.taskRoom ? { task: to } : {}) });
      } catch (error) {
        ctx.services.log.warn('chat.send not posted', { runId: ctx.runId, error: String(error) });
        failed.push({ to, why: `It failed to post (${String(error).slice(0, 200)}); it did not arrive.` });
      }
    }
    const files = fileNotes.size ? { files: `${[...fileNotes].join(' ')} The text went out without them.` } : {};
    const rest = { ...(failed.length ? { failed } : {}), ...files };
    if (heldIn.length) return json({ ok: false, held: true, heldIn, next: HELD_NEXT, ...(sent.length ? { sent } : {}), ...rest });
    if (!sent.length) return { ...failure(`Nothing was sent. ${failed.map((item) => `${item.to}: ${item.why}`).join(' ')}`), structured: { ok: false, sent, failed } };
    return json({ ok: failed.length === 0, sent, ...rest });
  },
});

export const chatSendTools: ToolDef[] = [sendMessage];
