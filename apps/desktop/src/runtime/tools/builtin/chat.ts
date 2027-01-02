// Chat tools: agents read the WhatsApp-like channels they are members of and manage them. 13.11.2026 (owner: output
// only where addressed): an agent writes into chats with <chat to="…"> blocks in its own text (agents/chat-out.ts);
// 06.12.2026 chat.send (chat-send.ts) posts the same way as a tool call whose result confirms each message. Every line it
// receives names its chat, and its prompt lists its chats (context/chat-overview.ts).
// Owns: chat.read (B-050 round 4: a complete read of the turn's own chat counts as seen when the turn ends done –
// chat/turn-reads.ts; 13.11.2026, owner: "ein kleines Limit von wie viel Kontext und ein Limit von wie alt … dahinter nicht mehr,
// nur wenn sie praktisch genau nach Datum sucht": without a place it shows the lines of the last CHAT_DAYS before the newest,
// at most READ_CHARS; older ones by date (`from`), by seq or page; with a query the lines that hold its words in one chat or all of the agent's – chat-search.ts, chat.search before 19.12.2026, B-050 K5: the lines of the agent's context, chat-lines.ts over context/render.ts),
// chat.list (archived chats included and marked: archive only hides a chat from the person's list, C2; the title the
// agent sees, B-050 K2); opening chats (chat.open) is in chat-rooms.ts, changing one (members, name, lead,
// place, reply mode, archive, leaving) is chat.update in chat-update.ts (whom a call names and who may join by an agent:
// chat-joins.ts), the agent's own messages (edit, delete) in chat-messages.ts.
// Never: reads chats the agent is not a member of.

import type { ToolContext, ToolDef } from '../types.ts';
import { CHAT_ID_PROPERTY, json, SEQ_PROPERTY, text } from '../types.ts';
import { noteTurnRead, noteWholeRead, readThrough } from '../../chat/turn-reads.ts';
import { goneBefore, goneLine } from '../../context/gone-lines.ts';
import { parseMessageRef } from '../../context/message-ref.ts';
import { personRevision } from '../../context/orders.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { directPair, type Message } from '../../../shared/model/chat.ts';
import { authorName, clip, defineTool, internal, namedMessage, parseWhen, resolveChat, viewTitle } from './util.ts';
import { chatUpdateTools } from './chat-update.ts';
import { chatRoomTools } from './chat-rooms.ts';
import { chatMessageTools } from './chat-messages.ts';
import { chatSendTools } from './chat-send.ts';
import { readLines } from './chat-lines.ts';
import { SEARCH_LIMIT, SEARCH_MAX, searchChats, searches } from './chat-search.ts';
import { whole } from '../outputs.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { NO_MESSAGES } from '../../waits/short.ts';
import { CHAT_DAYS } from '../../context/delta.ts';
import { profileZone } from '../../context/time.ts';

/** What one read shows at most; the rest is named with where it goes on. */
export const READ_CHARS = 12_000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The seq of the first message at or after `at` (ms), undefined when none is that new – a binary search over the seqs. */
function firstFrom(ctx: ToolContext, conversationId: string, at: number): number | undefined {
  const newest = ctx.services.chats.messages(conversationId, { limit: 1 })[0];
  if (!newest || newest.createdAt < at) return undefined;
  let low = 1;
  let high = newest.seq;
  while (low < high) { // the answer is the first message with seq >= low
    const mid = Math.floor((low + high) / 2);
    const found = ctx.services.chats.messages(conversationId, { afterSeq: mid - 1, limit: 1 })[0];
    if (found && found.createdAt >= at) high = mid;
    else low = (found?.seq ?? mid) + 1;
  }
  return ctx.services.chats.messages(conversationId, { afterSeq: low - 1, limit: 1 })[0]?.seq;
}

/** The lines within READ_CHARS – the newest when reading back, the oldest when reading forward – and the note where the rest goes on. */
function within(lines: string[], forward: boolean, rest: (left: number) => string): string[] {
  const kept: string[] = [];
  let used = 0;
  const order = forward ? lines : [...lines].reverse();
  for (const line of order) {
    if (kept.length && used + line.length + 1 > READ_CHARS) break;
    kept.push(line);
    used += line.length + 1;
  }
  const left = lines.length - kept.length;
  const out = forward ? kept : kept.reverse();
  return left > 0 ? (forward ? [...out, rest(left)] : [rest(left), ...out]) : out;
}

/** What others wrote after each of these lines ("1.1.2 #232"). */
function othersAfter(ctx: ToolContext, refs: string[]): string {
  const messages = refs.flatMap((ref) => {
    const [, chat, seq] = /^(?:(\S+)\s*)?#(\d+)$/.exec(ref.trim()) ?? [];
    if (!seq) throw new WorkforceError('bad_request', `"${clip(ref, 60)}" is no line: write its chat and number, e.g. "1.1.2 #232".`);
    return ctx.services.chats.messages(resolveChat(ctx, chat), { afterSeq: Number(seq), limit: 30 });
  }).filter((message) => message.authorId !== ctx.agent.id && message.authorKind !== 'system'
    && (message.kind === 'text' || message.kind === 'answer') && message.body.trim()
    && !message.meta?.call?.early); // people still talk to each other at one microphone: their text's end is the word
  const lines = within(readLines(ctx, messages), true, (left) => `(${left} more lines after these)`);
  return lines.length ? lines.join('\n') : NO_MESSAGES;
}

/** What `waitFor.reply` looks at (waits/short.ts), and a source for any other wait on an answer. Its own hidden tool, so that no turn pays for a field of chat.read. */
const answers = defineTool<{ after: string[] }>({
  name: 'chat.answers', hidden: 'chat.read',
  description: 'Only what others wrote after these lines, in several chats at once.',
  inputSchema: {
    type: 'object',
    properties: { after: { type: 'array', minItems: 1, maxItems: 20, items: { type: 'string', minLength: 1, maxLength: 200 }, description: 'My lines, e.g. ["1.1.2 #232"].' } },
    required: ['after'], additionalProperties: false,
  },
  category: 'read',
  suppressResultReplay: () => true, // as chat.read: who is in a chat may have changed
  needs: {},
  describe: (args) => internal('Read chat', args.after[0]),
  async run(args, ctx) { return text(othersAfter(ctx, args.after)); },
});

const readChat = defineTool<{ chat?: string; query?: string; beforeSeq?: number; afterSeq?: number; from?: string; limit?: number; seq?: number | string }>({
  name: 'chat.read',
  // 19.12.2026 (CEO: fewer and simpler tools): reading by words is reading – chat.search is an old name of this tool.
  replaces: { 'chat.search': true },
  oldFields: { chatId: 'chat' },
  description: `Reads a chat's messages as lines, newest last. Without arguments: this chat's last ${CHAT_DAYS} days, up to about ${READ_CHARS.toLocaleString('en-US')} characters. With query: lines that hold those words, from every chat of mine unless I name one.`,
  inputSchema: {
    type: 'object',
    properties: {
      chat: CHAT_ID_PROPERTY,
      query: { type: 'string', minLength: 1, description: 'Words to look for.' },
      seq: { ...SEQ_PROPERTY, description: 'One message whole: 232 in this chat, or "1.1.2 #232".' },
      beforeSeq: { type: 'integer', minimum: 0, description: 'Page back.' },
      afterSeq: { type: 'integer', minimum: 0, description: 'Page forward.' },
      from: { type: 'string', minLength: 4, description: 'From then on: 2026-11-10 or 2026-11-10T14:00.' },
      limit: { type: 'integer', minimum: 1, maximum: 100, description: `Lines: default 30; with query ${SEARCH_LIMIT}, at most ${SEARCH_MAX}.` },
    },
    additionalProperties: false,
  },
  category: 'read',
  // A search spans the agent's chats: only this company's own verified agent may make one (as chat.search). No result of
  // chat.read is replayed – membership may have changed, cached excerpts cannot be revalidated, and a resend under a search's
  // call id must not get its hits (the journal's rows say only the tool's name); a resend reads again with a fresh call.
  localAgentOnly: searches,
  suppressResultReplay: () => true,
  needs: {},
  describe: (args, ctx) => args.query !== undefined ? internal(`Search chats for "${clip(args.query, 60)}"`) : internal('Read chat', args.chat ?? ctx.conversationId),
  async run(args, ctx) {
    if (args.query !== undefined) return searchChats({ query: args.query, chat: args.chat, limit: args.limit }, ctx);
    if (args.seq !== undefined) {
      const found = namedMessage(ctx, args.seq, args.chat);
      const lines = found ? readLines(ctx, [found], { full: true }) : [];
      const key = lines.length && found ? personRevision(found) : undefined;
      if (key) noteWholeRead(ctx.services, ctx.runId, key); // the person's line stands whole in my session now: given
      if (lines.length) return whole(text(lines.join('\n'))); // one line comes whole
      const ref = parseMessageRef(args.seq);
      const gone = goneLine(ctx.services, ctx.agent.id, args.seq, args.chat ?? ctx.conversationId);
      return text(gone ?? (ref ? `No message #${ref.seq} in ${ref.chat ? `chat ${ref.chat}` : 'this chat'}.` : 'No such message.'));
    }
    const conversationId = resolveChat(ctx, args.chat);
    const limit = args.limit ?? 30;
    let afterSeq = args.afterSeq;
    if (args.from !== undefined) {
      // The person's wall time, or the written offset. A year is needed: a bare "27 Oct" would mean the next one to come.
      const at = /\d{4}/.test(args.from) ? parseWhen(args.from, ctx.services.clock.now(), profileZone(ctx.services)) : undefined;
      if (at === undefined) return text(`"${args.from}" is no date I can read – e.g. "2026-11-10" or "2026-11-10T14:00".`);
      const first = firstFrom(ctx, conversationId, at);
      if (first === undefined) return text(`No messages from ${args.from} on.`);
      afterSeq = Math.max(afterSeq ?? 0, first - 1); // the date and the page's place both bound it
    }
    let messages: Message[] = ctx.services.chats.messages(conversationId, { beforeSeq: args.beforeSeq, afterSeq, limit });
    const fetched = messages.length;
    const placed = args.beforeSeq !== undefined || afterSeq !== undefined;
    let older = '';
    if (!placed && messages.length) { // the reach: the last CHAT_DAYS before the newest line
      const reach = messages.at(-1)!.createdAt - CHAT_DAYS * DAY_MS;
      const inReach = messages.filter((message) => message.createdAt >= reach);
      if (inReach.length < messages.length) older = `(older lines before #${inReach[0]?.seq ?? messages.at(-1)!.seq} are past ${CHAT_DAYS} days: chat.read with from (a date) or beforeSeq)`;
      messages = inReach;
    }
    const forward = afterSeq !== undefined;
    const read = readLines(ctx, messages, { room: forward ? Infinity : READ_CHARS });
    let cut = 0;
    const lines = within(read, forward, (left) => {
      cut = left;
      return forward
        ? `(${left} more lines after these: chat.read with afterSeq = the last #seq shown)`
        : `(${left} older lines left out for space: chat.read with beforeSeq or from)`;
    });
    if (args.beforeSeq === undefined && args.from === undefined && conversationId === ctx.conversationId) {
      // B-050 round 4: what this read showed of the turn's own chat is seen when the turn ends done (no second turn for it).
      // Only what it showed: cut for space, at least as many messages as kept lines are there, from the kept end.
      const kept = read.length - cut;
      const shown = !cut ? messages : forward ? messages.slice(0, kept) : messages.slice(-kept);
      const cursor = ctx.services.chats.members(conversationId).find((member) => member.memberId === ctx.agent.id && !member.leftAt)?.readSeq ?? 0;
      // A page that lost lines to age or space is no short page: it covers from its first line only.
      noteTurnRead(ctx.services, ctx.runId, conversationId, readThrough(shown, { cursor, limit: shown.length < fetched ? shown.length : limit, afterSeq: args.afterSeq }));
    }
    // A look back that ends at the first line left says what was there before it.
    const gone = args.beforeSeq !== undefined || args.from !== undefined ? goneBefore(ctx.services, conversationId, messages[0]) : undefined;
    const all = gone ? [gone, ...lines] : older && !forward ? [older, ...lines] : lines;
    return text(all.length ? all.join('\n') : 'No messages.');
  },
});

const listChats = defineTool<{ query?: string }>({
  name: 'chat.list',
  oldFields: { search: 'query' },
  // 3.4.46 (11.12.2026): a Manager read "not in my list" as "does not exist" and cancelled a colleague's reminder to the
  // person's 1:1 with that colleague – ten runs over one chat id. The person has a 1:1 with each of us.
  description: "Lists the chats I am in with id, title, members and open tasks. Only mine: a colleague's chats, also their own 1:1 with the person, exist without being listed here. archived means off the person's list while work goes on, direct marks my default 1:1, parentId the chat above, keep how long it keeps its messages.",
  inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Words of the title.' } }, additionalProperties: false },
  category: 'read',
  needs: {},
  describe: () => internal('List chats'),
  async run(args, ctx) {
    const chats = ctx.services.chats.list({ forMember: ctx.agent.id, search: args.query, includeHidden: true });
    return json(chats.slice(0, 100).map((chat) => ({
      id: chat.id, title: viewTitle(ctx, chat, chat.members), lastSeq: chat.lastSeq, openTasks: chat.openTasks,
      // B-078: the chat tree I build with chat.update parentId.
      ...(chat.settings.parentId ? { parentId: chat.settings.parentId } : {}),
      ...(chat.settings.keep ? { keep: chat.settings.keep } : {}),
      ...(chat.settings.outsideLink ? { outsideLink: chat.settings.outsideLink } : {}), // a meeting's own Meet, Teams or Zoom link
      // K1: "direct" only for the agent's own default 1:1 – one others' default it joined is not.
      ...(chat.archivedAt !== undefined ? { archived: true } : {}), ...(directPair(chat.settings, chat.members.filter((member) => !member.leftAt))?.includes(ctx.agent.id) ? { direct: true } : {}),
      members: chat.members.filter((member) => !member.leftAt).map((member) => (member.memberId === HUMAN_ID ? 'human' : `${authorName(ctx, member.memberId)} (${member.memberId})`)),
    })));
  },
});

export const chatTools: ToolDef[] = [readChat, answers, listChats, ...chatRoomTools, ...chatUpdateTools, ...chatMessageTools, ...chatSendTools];
