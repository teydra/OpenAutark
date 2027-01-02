// chat.send (06.12.2026, feedback: blocks written in text between tool calls, or a turn with no text block at all, left no
// trace the agent could check): the explicit way to post a line – a tool call with a result instead of a convention in free
// text. It posts like a <chat> block (agents/chat-line.ts: the same rooms, levels, files and to-dos) and answers with each
// message's chat and number, or why a chat did not get it, so the agent knows at once whether its line went out. Posted with
// the run's id, so the closing-text safety net sees the chat as answered (agents/net-repeat.ts), as with `wf send`.
// The pre-send look (06.12.2026, owner's top ask: fewer agent lines – a tool must not be the way around the outbox's hold):
// in a chat with a person in it, lines others wrote since the agent last saw that chat (what its turn has seen –
// agents/pre-send.ts seenOf –, else its read cursor there) hold the line: nothing is posted there, the result is held: true
// with those lines, short. `force: true` skips the look. Agent-only rooms and task threads post without it.
// A chat or task thread where a part of this agent stays (25.12.2026, splits/stays.ts) is that part's to answer: a line from
// anybody else of this agent is held there and says who stays, `force: true` posts it. For the part itself what it has
// read there counts, not the agent's read cursor, which stands still for as long as the part stays.
// Beta, the chat as a tool call (agents/chat-tool.ts, CEO 20.12.2026): it is an agent's only way to a chat, offered directly
// and described as Autark's own company chat (CHAT_TOOL_TEXT). `done: true` on a send that went out asks the turn to end
// with it and answers only "sent"; a held or failed send ends nothing. A call turn's line into its running call's chat
// carries the call, as a call's answer does (agents/turn-finish.ts callMeta): the voice speaks it, the transcript has it.
// A question that went out silently in a chat with a person (a task's thread is quiet by itself) reaches nobody: the result
// says so (UNHEARD) and `done` does not end the turn yet, so that the agent makes it a to-do of theirs (owner 21.12.2026).
// The agent may put itself to sleep in the same step (wake.me {sleep}), in either order: a send that did not go out keeps or
// makes it awake (stayAwake).
// Owns: this tool definition. Never: posts into a chat the agent is no member of, or as anyone but the calling agent.

import type { Message } from '../../../shared/model/chat.ts';
import { asks } from '../../../shared/text/chat-marks.ts';
import type { ToolContext, ToolDef, ToolOutput } from '../types.ts';
import { failure, json, text } from '../types.ts';
import { stripIdle } from '../../agents/idle-mark.ts';
import { lineTarget, markRefusal, postLine, type ChatLevel } from '../../agents/chat-line.ts';
import { lineList, linesSince, seenOf, withPerson, type NewLine } from '../../agents/pre-send.ts';
import { askEnd, chatRunOf, takeBackEnd } from '../../agents/chat-tool.ts';
import { missedSend, notSent } from '../../waits/sleep.ts';
import { callRunning } from '../../calls/call-log.ts';
import { partIn, partName, type StayingPart } from '../../context/stay-words.ts';
import { defineTool, internal } from './util.ts';

const MAX_TARGETS = 10;
/** What a held line's result tells next (media.speak's voice message holds alike). */
const HELD_NEXT = 'Read them; send again with force: true if your line still adds something.';
/** … and what a line held for the part that stays there tells next. */
const STAYS_NEXT = 'That part answers there. What it should know I tell it (agents.split_tell {to, group, text}); with force: true my line goes out all the same.';

/** Beta: what chat.send says of itself while the chat runs as a tool call (calm, positive – CEO 20.12.2026). */
const CHAT_TOOL_TEXT = 'Autark\'s own company chat: posts my message into chats and task threads here, to the people and colleagues of this company – nothing leaves the company through it. It is how my words reach anyone; what I write outside tool calls stays in my run log. It answers with each message\'s number. In a chat with a person where others wrote since I last looked, it posts nothing and answers held: true with their lines, so that I read them first.';

/** What a question tells next that went out where the person hears nothing of it. */
const UNHEARD = 'The line is out, silently: the person gets no notice and finds nothing in their list. If this question is for them, tasks.save with ask puts it there; if not, nothing is left to do.';

/** Whether a silent line in a chat with a person asks something and names nobody: a link's or code's question mark asks nothing. */
function unheardQuestion(ctx: ToolContext, message: Message): boolean {
  if (!message.silent || message.mentions.length || asks(message.body)) return false;
  const words = message.body.replace(/```[\s\S]*?(```|$)|`[^`]*`|https?:\/\/\S+/g, ' ');
  return /\?(?![\p{L}\p{N}=&])/u.test(words) && withPerson(ctx.services, message.conversationId);
}

type SendArgs = { to?: string | string[]; text: string; push?: boolean; quiet?: boolean; files?: string[]; force?: boolean; done?: boolean };

/** Beta: the call's meta for a line of a call turn into its call's chat while that call runs (none otherwise). */
function callMetaOf(ctx: ToolContext, conversationId: string): Record<string, unknown> | undefined {
  const call = chatRunOf(ctx.runId)?.call;
  if (!call || call.chatId !== conversationId) return undefined;
  try { return callRunning(ctx.services, conversationId, call.id) ? { call: { id: call.id, participant: `agent:${ctx.agent.id}`, name: call.name } } : undefined; } catch { return undefined; }
}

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

/** The lines others wrote in a chat with a person since I last saw it (`stay`: mine there, as the part that stays); none in an agent-only room or when it cannot be read. */
function unseenLines(ctx: ToolContext, conversationId: string, stay: StayingPart['stay'] | undefined): NewLine[] {
  try {
    if (!withPerson(ctx.services, conversationId)) return [];
    const inTurn = seenOf(ctx.runId)?.(conversationId);
    const seen = stay ? Math.max(inTurn ?? 0, stay.seen) : inTurn
      ?? ctx.services.chats.members(conversationId).find((member) => member.memberId === ctx.agent.id)?.readSeq;
    return linesSince(ctx.services, ctx.agent.id, conversationId, seen ?? 0, 0);
  } catch (error) {
    ctx.services.log.warn('the pre-send look of chat.send failed', { runId: ctx.runId, conversationId, error: String(error) });
    return [];
  }
}

/** A chat a line did not go to: the part of mine that stays there, or the lines I have not read. */
export interface HeldIn { chatId: string; staysThere?: string; newLines?: string }

/** Why my line to this chat waits; undefined: it goes out. */
export function heldLine(ctx: ToolContext, where: { conversationId: string; taskRoom?: boolean }): HeldIn | undefined {
  const chatId = where.conversationId;
  const part = partIn(ctx.services, ctx.agent.id, chatId);
  const own = part !== undefined && part.split.id === ctx.split?.splitId;
  if (part && !own) return { chatId, staysThere: `my ${partName(part)}` };
  const news = where.taskRoom ? [] : unseenLines(ctx, chatId, part?.stay);
  return news.length ? { chatId, newLines: lineList(news) } : undefined;
}

/** What a held result tells next, for each kind of hold in it. */
export const heldNext = (held: readonly HeldIn[]): string => [...new Set(held.map((item) => (item.staysThere ? STAYS_NEXT : HELD_NEXT)))].join(' ');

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
        description: 'A chat id or a task id (its thread) as my chats or the task list show it, e.g. 3.1.2, or up to 10 of them; default this chat. For one feature, use its quest or part id. Start with @Name, to invite that agent to the thread and wake them.',
      },
      text: { type: 'string', minLength: 1, maxLength: 60_000, description: 'What they read. Starts with :finished: (alone or before a sentence) when the thing they asked for is finished and checked, I have no question left and they need do nothing: the chat shows my finished sign, their chat list a green mark instead of a number.' },
      push: { type: 'boolean', description: 'true: a notification on the person\'s phone and PC.' },
      quiet: { type: 'boolean', description: 'true: a silent message, for status and what they can do without. Without an @mention it wakes nobody and counts as no new message; their chat list shows its first sentence, the chat folds the rest away, so the news stands in the first sentence. A task\'s thread is quiet by itself: a decision I need from a person there goes to them with tasks.save (ask).' },
      files: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 1000 }, maxItems: 20, description: 'Workspace paths or stored files to attach.' },
      force: { type: 'boolean', description: 'true: post although others wrote since I last saw the chat, once I have read their lines and mine still adds something.' },
      done: { type: 'boolean', description: 'true: this send is my last step – once it went out, my turn ends with it.' },
    },
    required: ['text'],
    additionalProperties: false,
  },
  chatTool: { description: CHAT_TOOL_TEXT, fields: ['done'] },
  category: 'think', waitsOn: 'none',
  needs: {},
  describe: (args, ctx) => internal('Send a message', Array.isArray(args.to) ? args.to.join(', ') : args.to ?? ctx.conversationId),
  async run(args, ctx) {
    const answer = await send(args, ctx);
    const { ok, unheard } = (answer.structured ?? {}) as { ok?: boolean; unheard?: string };
    if (answer.isError || ok === false || unheard) return stayAwake(ctx, answer);
    missedSend(ctx.runId);
    return answer;
  },
});

async function send(args: SendArgs, ctx: ToolContext): Promise<ToolOutput> {
  const body = stripIdle(args.text ?? '').text.trim(); // 09.12.2026: the idle mark is never shown in a chat
  if (!body) return failure('Nothing to send: text is empty.');
  if (args.push && args.quiet) return failure('Nothing was sent: push and quiet are different levels, so a message takes one of them.');
  const level: ChatLevel = args.push ? 'push' : args.quiet ? 'quiet' : 'normal';
  const unmarkable = markRefusal(body, level);
  if (unmarkable) return failure(`Nothing was sent: ${unmarkable}`);
  const targets = targetsOf(args.to, ctx.conversationId);
  if (typeof targets === 'string') return failure(targets);
  const sent: Array<{ chatId: string; seq: number; task?: string }> = [];
  const failed: Array<{ to: string; why: string }> = [];
  const heldIn: HeldIn[] = [];
  const fileNotes = new Set<string>();
  let unheard = false;
  for (const to of targets) {
    const where = lineTarget(ctx.services, ctx.agent.id, to);
    if (!('conversationId' in where)) {
      failed.push({ to, why: 'refused' in where ? where.refused : `I am no member of a chat ${to} (chat.list shows mine; chat.open opens my 1:1 with a colleague).` });
      continue;
    }
    const held = args.force ? undefined : heldLine(ctx, where);
    if (held) { heldIn.push(held); continue; }
    const open = markRefusal(body, level, { s: ctx.services, agentId: ctx.agent.id, conversationId: where.conversationId });
    if (open) { failed.push({ to, why: open }); continue; }
    try {
      const meta = callMetaOf(ctx, where.conversationId);
      const { message, fileErrors } = await postLine(ctx.services, { agentId: ctx.agent.id, runId: ctx.runId, to, target: where, level, body, files: args.files ?? [], ...(meta ? { meta } : {}) });
      fileErrors.forEach((line) => fileNotes.add(line));
      unheard ||= unheardQuestion(ctx, message);
      sent.push({ chatId: message.conversationId, seq: message.seq, ...(where.taskRoom ? { task: to } : {}) });
    } catch (error) {
      ctx.services.log.warn('chat.send not posted', { runId: ctx.runId, error: String(error) });
      failed.push({ to, why: `It failed to post (${String(error).slice(0, 200)}); it did not arrive.` });
    }
  }
  const files = fileNotes.size ? { files: `${[...fileNotes].join(' ')} The text went out without them.` } : {};
  const rest = { ...(failed.length ? { failed } : {}), ...(unheard ? { unheard: UNHEARD } : {}), ...files };
  if (heldIn.length) return json({ ok: false, held: true, heldIn, next: heldNext(heldIn), ...(sent.length ? { sent } : {}), ...rest });
  if (!sent.length) return { ...failure(`Nothing was sent. ${failed.map((item) => `${item.to}: ${item.why}`).join(' ')}`), structured: { ok: false, sent, failed } };
  if (args.done && !failed.length && !unheard && askEnd(ctx.runId)) return { ...text('sent'), structured: { ok: true, sent, ...files } }; // Beta: the turn ends here
  return json({ ok: failed.length === 0, sent, ...rest });
}

/** This send did not go out: the agent is awake, also when it put itself to sleep in the same step. Did the engine end the turn with that already, it is woken with what went wrong. */
function stayAwake(ctx: ToolContext, answer: ToolOutput): ToolOutput {
  if (!notSent(ctx.services, ctx.agent.id, ctx.runId)) return answer;
  if (takeBackEnd(ctx.runId)) {
    const why = answer.content.map((part) => part.type === 'text' ? part.text : '').join(' ').slice(0, 1500);
    ctx.services.wakes.wake({
      agentId: ctx.agent.id, reason: 'review', coalesceKey: 'unsent', note: `My last message did not go out, so I am awake again: ${why}`,
      ...(ctx.conversationId ? { conversationId: ctx.conversationId } : {}),
    });
  }
  return { ...answer, content: [...answer.content, { type: 'text', text: 'I am still awake.' }] };
}

export const chatSendTools: ToolDef[] = [sendMessage];
