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
import { stripIdle } from '../../agents/chat-out.ts';
import { lineTarget, postLine, type ChatLevel } from '../../agents/chat-line.ts';
import { BubbleInputs } from '../../phone/bubble-input.ts';
import { lineList, linesSince, seenOf, withPerson, type NewLine } from '../../agents/pre-send.ts';
import { defineTool, internal } from './util.ts';

const MAX_TARGETS = 10;
const HELD_NEXT = 'Read them; send again with force: true if your line still adds something.';

type SendArgs = { to?: string | string[]; text: string; level?: ChatLevel; files?: string[]; force?: boolean };

/** The chat and task ids `to` names (default: the turn's chat), each once, or why not. */
function targetsOf(to: SendArgs['to'], fallback: string | undefined): string[] | string {
  const list = to === undefined ? (fallback ? [fallback] : []) : (Array.isArray(to) ? to : [to]).flatMap((item) => String(item).split(/[\s,]+/));
  const ids = [...new Set(list.map((item) => item.trim()).filter(Boolean))];
  if (!ids.length) return 'Give to: a chat id (ch_…) or a task id – chat.list shows my chats.';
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
  description: 'Posts a message into chats or task threads and confirms it went out, with its number. It posts exactly like a <chat> block (push notifies, quiet wakes nobody, files attach); I use it when I need the proof that a line arrived – the result names each message, or why a chat did not get it. In a chat with a person, when others wrote there since I last saw it, it posts nothing there and answers held: true with their lines.',
  inputSchema: {
    type: 'object',
    properties: {
      to: {
        anyOf: [{ type: 'string', minLength: 1, maxLength: 200 }, { type: 'array', items: { type: 'string', minLength: 1, maxLength: 100 }, minItems: 1, maxItems: MAX_TARGETS }],
        description: 'A chat id (ch_…) or a task id (its thread), or a list; default this chat. pb_… answers a line the person typed in the phone bubble (the id a phone result gave me).',
      },
      text: { type: 'string', minLength: 1, maxLength: 60_000 },
      level: { type: 'string', enum: ['normal', 'push', 'quiet'], description: 'push: a notification on phone and PC; quiet: history only, wakes nobody.' },
      files: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 1000 }, maxItems: 20, description: 'Workspace paths or stored files to attach.' },
      force: { type: 'boolean', description: 'true: post even though others wrote since I last saw the chat – after I read their lines and mine still adds something.' },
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
    const targets = targetsOf(args.to, ctx.conversationId);
    if (typeof targets === 'string') return failure(targets);
    const sent: Array<{ chatId: string; seq: number; messageId: string; task?: string }> = [];
    const failed: Array<{ to: string; why: string }> = [];
    const heldIn: Array<{ chatId: string; newLines: string }> = [];
    const fileNotes = new Set<string>();
    const shown: string[] = [];
    for (const to of targets) {
      // 3.4.13: `pb_…` answers a line the person typed in the phone bubble – shown there once, no chat line (phone/bubble-input.ts).
      if (BubbleInputs.addresses(to)) {
        try {
          const inputs = ctx.services.phones?.inputs;
          if (!inputs) throw new Error('No phone is connected to this PC.');
          await inputs.reply(to, ctx.runId, body);
          shown.push(to);
        } catch (error) { failed.push({ to, why: error instanceof Error ? error.message : String(error) }); }
        continue;
      }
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
        const { message, fileErrors } = await postLine(ctx.services, { agentId: ctx.agent.id, runId: ctx.runId, to, target: where, level: args.level ?? 'normal', body, files: args.files ?? [] });
        fileErrors.forEach((line) => fileNotes.add(line));
        sent.push({ chatId: message.conversationId, seq: message.seq, messageId: message.id, ...(where.taskRoom ? { task: to } : {}) });
      } catch (error) {
        ctx.services.log.warn('chat.send not posted', { runId: ctx.runId, error: String(error) });
        failed.push({ to, why: `It failed to post (${String(error).slice(0, 200)}); it did not arrive.` });
      }
    }
    const files = fileNotes.size ? { files: `${[...fileNotes].join(' ')} The text went out without them.` } : {};
    const rest = { ...(shown.length ? { shownInBubble: shown } : {}), ...(failed.length ? { failed } : {}), ...files };
    if (heldIn.length) return json({ ok: false, held: true, heldIn, next: HELD_NEXT, ...(sent.length ? { sent } : {}), ...rest });
    if (!sent.length && !shown.length) return { ...failure(`Nothing was sent. ${failed.map((item) => `${item.to}: ${item.why}`).join(' ')}`), structured: { ok: false, sent, failed } };
    return json({ ok: failed.length === 0, sent, ...rest });
  },
});

export const chatSendTools: ToolDef[] = [sendMessage];
