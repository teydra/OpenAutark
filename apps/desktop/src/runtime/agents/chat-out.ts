// What an agent writes into chats (13.11.2026, owner: "nur was die KI adressiert"): everything an agent writes is its
// thinking and stays in its run log; a block `<chat to="ID [ID…]" [push|quiet] [files="a, b"]>text</chat>` in any of its
// texts – mid-turn (a text stream or a commentary segment) or the final text – is posted into each chat it names, the moment
// its closing tag arrives. Level: none = a normal message (unread, in-app), `push` = priority 'important' (a notification
// on phone and PC; in a chat with other agents it reaches every agent's running turn – chat/delivery-route.ts), `quiet` =
// silent (history only, no unread, wakes nobody) – one that @mentions a person is a normal line (chat/service.ts
// quietUnlessPerson). @Name in the text reaches exactly that member (chat/mentions.ts,
// chat/delivery.ts). Ask blocks and ```app todo blocks in a posted text become to-dos as before (tasks.ingestBlocks).
// A block to a chat the agent is no member of is not posted; the run log notes it in one line and the agent's next turn
// reads it (its repair notes). A block posts once per run into each chat (by its addresses and text), however often it is
// seen again; one that did not arrive gets another chance when it is written again after the text it came in (30.11.2026).
// Owns: the block format (chatBlocks), the idle mark's reading (stripIdle), the outbox of one run (ChatOutbox) and what it posted. Never: decides who is woken
// or notified (delivery does), posts a block before its closing tag (but the final text's last open block, at the end).
// 17.11.2026 (runtime fixes, BEFUND-RUNTIME-JAN §1): a whole text – a commentary segment before a tool call, or the final
// text – ends its blocks: an open last block closes at its end, a block left open before the next opener closes there
// (models often do not close a block right before a tool call). The stream buffer is emptied at every whole text and every
// attempt (attach), and a stale opener in it never pairs with a later block's closing tag. `<chat>` without to= or right
// after a backtick is prose. files= splits at , ; and line breaks. A block of a mid-turn text that was not posted (no
// member, missing files, a failed post) is told to the running turn at once (attach: engine.steer), besides the repair note.
// A call turn's blocks to the call's chat are not posted here: the outbox keeps them (held), mid-turn ones too, and the
// turn's end joins them to its call line (agents/turn-finish.ts).
// Quests 20.11.2026: `to="<task id>"` is that task's own thread (tasks/thread.ts) – made, or joined, when I write there
// (rebuild tasks P1: an id a task has, whatever its form); the not-member repair note otherwise. Rebuild tasks P4: a part's
// id is its top task's room – the line lands there and carries the task it names (Message.taskId: its part title shows,
// an ask in it becomes a part of that task – tasks/human.ts). Rebuild tasks P5 (plan §2.5, owner's answer Q5): progress is
// quiet – a line without a level in a task's room is posted quiet (no dot, no push, wakes only whom it @mentions) unless it
// asks (an ask block or an app to-do in it – asks()) or @mentions a person (chat/service.ts quietUnlessPerson makes that a
// normal line); `push` stays push. The end of a task tells whoever gave it, once (tasks/lifecycle.ts).
// 30.11.2026 (lost blocks in mid-turn text): words before a tool call that the model API returns only as a summary
// ('narration', engines/claude/stream.ts) are never scanned or posted – the summary is no block of mine. The running
// turn is told to write a missing block again; only when it cannot be told, the next turn is (untold). Neither counts
// as having addressed a chat, so the closing text still answers the person. Each chat of a block on its own: one that
// fails never keeps the block from the others; a failed block may be written again (release).
// 04.12.2026 (idle mark, DESIGN B1): chatBlocks also reads the mark – `<idle/>` (`<idle>`, `<idle />`,
// `<idle></idle>`), not inside a ``` fence, leaves `rest` and every block body (stripIdle), and `idle` is true for a whole
// text – so the mark never reaches a chat, a spoken answer or the live bar; finishTurn puts it on the turn's outcome.
// 08.12.2026 (Sara, 3.4.6: a short reply was stored as "ok<idle/>"): the mark counts anywhere, not only on a line of its
// own – beside words too. Quoted it stays: inside a ``` fence or an inline code span on one line. A line the mark leaves
// empty goes; one with words keeps them, without the space left at its end.
// 06.12.2026 (owner: "hier schreiben jetzt irgendwie alle"; five agents answered one group line within a minute, none
// seeing the others): the pre-send look. Just before a block posts into a chat, the lines others wrote there that this turn
// has not seen – after the turn's own input and what was folded in (`seenSeq`), else since the outbox started – hold it
// once: the running turn is told those lines and writes a new block or lets it go. One hold per chat and run, so it cannot
// loop; the held words written again in the stream go out. A turn that can no longer be told (its final text, an engine
// without steering) gets a wake with the held block instead (`wakeOnHold`); without that, the block posts as before.
// A confirmed pre-send hold blocks closing words from going there in its place. A refusal (authorization or an
// imitated tool call) does too; an ordinary failed send does not. Which chats already got an answer belongs to the message store.

// 06.12.2026 (feedback: a chat.send tool): where one line lands and how it posts is agents/chat-line.ts, shared with the
// chat.send tool; this outbox keeps the block syntax, the once-per-run rule, the hold and the notes. Which lines count as new
// is agents/pre-send.ts, shared with chat.send's own look.

import type { RuntimeServices } from '../contracts.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { imitatedCall } from '../engines/rebuild-text.ts';
import { roomOf } from '../tasks/thread.ts';
import { lineTarget, postLine, type ChatLevel } from './chat-line.ts';
import { lineList, linesSince, type NewLine } from './pre-send.ts';

export { asks, todos, type ChatLevel } from './chat-line.ts';
export type { NewLine } from './pre-send.ts';

/** One addressed block: its chats, level, files (workspace paths, file ids or stored-at paths) and text. */
export interface ChatBlock { to: string[]; level: ChatLevel; files: string[]; body: string }

const OPEN = /<chat\b([^>]*)>/g;
const CLOSE = '</chat>';

function attributes(raw: string): Pick<ChatBlock, 'to' | 'level' | 'files'> {
  const value = (name: string) => new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`).exec(raw)?.[1] ?? new RegExp(`\\b${name}\\s*=\\s*'([^']*)'`).exec(raw)?.[1];
  const bare = raw.replace(/\b\w+\s*=\s*("[^"]*"|'[^']*')/g, ' ');
  const level: ChatLevel = /\bpush\b/.test(bare) ? 'push' : /\bquiet\b/.test(bare) ? 'quiet' : 'normal';
  const to = [...new Set((value('to') ?? '').split(/[\s,]+/).map((id) => id.trim()).filter(Boolean))];
  const files = (value('files') ?? '').split(/[,;\n]/).map((file) => file.trim()).filter(Boolean);
  return { to, level, files };
}

/** 08.12.2026: an inline code span (group 1: its backticks – what it quotes is not meant), else the idle mark. */
const CODE_OR_IDLE = /(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)|<idle\s*\/?>(?:\s*<\/idle>)?/gi;
/** A ``` fence line (a mark inside a fence is quoted too); a line that closes its backticks again is a code span. */
const FENCE_LINE = /^\s*```+[^`]*$/;

/** `text` without its idle marks (outside ``` fences and inline code) and whether one was there; unchanged when none. */
export function stripIdle(text: string): { text: string; idle: boolean } {
  if (!/<idle/i.test(text)) return { text, idle: false };
  let fenced = false;
  let idle = false;
  const kept = text.split('\n').flatMap((line) => {
    if (FENCE_LINE.test(line)) { fenced = !fenced; return [line]; }
    if (fenced) return [line];
    let marked = false;
    const bare = line.replace(CODE_OR_IDLE, (found, ticks) => { if (ticks) return found; marked = true; return ''; });
    if (!marked) return [line];
    idle = true;
    return bare.trim() ? [bare.trimEnd()] : [];
  });
  return idle ? { text: kept.join('\n').trimEnd(), idle } : { text, idle: false }; // the blank line before the mark goes with it
}

/** An opener that addresses chats: it names to= and is no quote in prose (`<chat …>` right after a backtick). */
const addressing = (text: string, match: RegExpMatchArray): boolean => /\bto\s*=/.test(match[1] ?? '') && text[(match.index ?? 0) - 1] !== '`';

/**
 * The complete blocks in `text`, in order, and `rest` – the text outside them. `final`: `text` is a whole text (a
 * commentary segment or the final text) – an open block ends where the next opener begins, or at the end of the text.
 * Otherwise (a stream buffer) the last open block stays out of `blocks` (`open` is true), and an opener left open before
 * the next one is skipped: its own whole text posts it, it never takes a later block's closing tag.
 * 04.12.2026: idle marks (stripIdle) leave `rest` and the bodies; `idle` – one was there – only for a whole text (`final`).
 */
export function chatBlocks(text: string, options: { final?: boolean } = {}): { blocks: ChatBlock[]; rest: string; open: boolean; idle: boolean } {
  const blocks: ChatBlock[] = [];
  const outside: string[] = [];
  const openers = [...text.matchAll(OPEN)].filter((match) => addressing(text, match));
  let at = 0;
  let open = false;
  let marked = false;
  const unmarked = (body: string): string => { const stripped = stripIdle(body); marked ||= stripped.idle; return stripped.text; };
  for (const [index, match] of openers.entries()) {
    const from = match.index ?? 0;
    if (from < at) continue; // inside an earlier block
    const start = from + match[0].length;
    const close = text.indexOf(CLOSE, start);
    const next = openers.slice(index + 1).find((later) => (later.index ?? 0) >= start)?.index ?? -1;
    const closed = close >= 0 && (next < 0 || close < next);
    if (!closed && !options.final) {
      if (next < 0) { open = true; break; }
      continue; // a stale opener in a stream buffer: its whole text posts it
    }
    const end = closed ? close : next >= 0 ? next : text.length;
    outside.push(text.slice(at, from));
    blocks.push({ ...attributes(match[1] ?? ''), body: unmarked(text.slice(start, end)).trim() });
    at = closed ? close + CLOSE.length : end;
  }
  outside.push(text.slice(at));
  const rest = unmarked(outside.join(''));
  return { blocks, rest: rest.replace(/\n{3,}/g, '\n\n').trim(), open, idle: options.final === true && marked };
}

/** The repair note of a block to a chat I am no member of (the agent's next turn reads it). */
export const notMemberNote = (id: string) => `My <chat to="${id}"> block was not posted: I am no member of a chat ${id} (chat.list shows mine).`;

/** The repair note of a block whose to= holds no chat id the outbox can read. */
const UNREADABLE_NOTE = 'My <chat> block was not posted: its to= names no chat id in straight quotes (to="ch_…").';

/** The line about mid-turn words that arrived only as a summary (the running turn, else the next one, reads it). */
export const UNSEEN_NOTE = 'Text I wrote before a tool call reached Autark only as the model API\'s summary: nobody saw it, and no <chat> block in it was posted. If it held one that is not in its chat, I write that block again in my closing text, after my last tool call.';

/** One block as the outbox knows it: posted once per run into each of its chats. */
const blockKey = (block: ChatBlock) => `${block.level}|${block.to.join(',')}|${block.body}`;

/** 06.12.2026: the line the running turn reads when its block to `to` is held (its own voice). */
export const heldNote = (to: string, lines: readonly NewLine[]) =>
  `My <chat to="${to}"> block is held: since my turn began, others wrote there – ${lineList(lines)}. If mine still adds something, I write it anew (or the same words again) and it goes out; if not, I let it go.`;

/** 06.12.2026: the wake note when the turn could no longer be told – the lines stand in that chat above it. */
export const heldWakeNote = (to: string, body: string) =>
  `My <chat to="${to}"> block from the end of my last turn was held: others wrote there meanwhile, after what I had seen. It said: "${excerpt(body, 1500)}". If it still adds something to what is there now, I write it anew; if not, I end with only <idle/>.`;

/** The outbox of one run: posts each block once, as soon as it is complete. */
export class ChatOutbox {
  /** Chats this run posted into, in order (the run's visibility reads it). */
  readonly posted: string[] = [];
  /** One-line notes about blocks that were not posted. */
  readonly notes: string[] = [];
  /** Lines for the next turn that the running one could not be told; they address no chat. */
  readonly untold: string[] = [];
  /** The blocks to the call's chat (`skip`) it left out, in order – also those of a mid-turn text; the turn's end joins them to its call line. */
  readonly held: ChatBlock[] = [];
  private readonly seen = new Set<string>();
  /** Explicit rejections, not failed attempts or delivered messages. */
  private readonly refused = new Set<string>();
  /** `<chat>|<blockKey>` that arrived – never sent twice in a run. */
  private readonly delivered = new Set<string>();
  /** blockKeys with a chat they did not reach, until the whole text they came in is through. */
  private readonly failed = new Set<string>();
  /** The ids of the messages each block (blockKey) became. */
  private readonly sent = new Map<string, string[]>();
  private buffer = '';
  private queue: Promise<void> = Promise.resolve();
  private readonly services: RuntimeServices;
  private readonly agentId: string;
  private readonly runId: string;
  /** A call's chat: its blocks are spoken with the call's answer at the end, never posted on their own. */
  private readonly skip?: string;
  /** Tells the running turn about a mid-turn block that was not posted (engine.steer; false: it takes no line); absent: the repair note only. */
  private tell?: (line: string) => unknown;
  /** Whether this attempt's turn was already told about a summary: once per attempt, the run log keeps each one. */
  private toldUnseen = false;
  /** 06.12.2026: chats a block of this run was held for (once each); a later block there posts without a look. */
  readonly holds: string[] = [];
  /** blockKeys that were held, with where: 'stream', or the number of the whole text (`texts`) they came in. */
  private readonly heldKeys = new Map<string, 'stream' | number>();
  /** Whole texts taken so far (take with whole). */
  private texts = 0;
  /** The highest seq of a chat this turn has seen (its input, lines folded in); undefined: none – lines since `started` count. */
  private readonly seenSeq?: (conversationId: string) => number | undefined;
  /** Whether a held block that the turn can no longer be told about wakes the agent (false: it posts as before). */
  private readonly wakeOnHold: boolean;
  private readonly started: number;

  constructor(services: RuntimeServices, input: { agentId: string; runId: string; skip?: string; seenSeq?: (conversationId: string) => number | undefined; wakeOnHold?: boolean }) {
    this.services = services;
    this.agentId = input.agentId;
    this.runId = input.runId;
    this.skip = input.skip;
    this.seenSeq = input.seenSeq;
    this.wakeOnHold = input.wakeOnHold ?? false;
    this.started = services.clock.now();
  }

  /** Closing words must not stand in for a held or deliberately refused block. */
  blocksClosing(chatId: string): boolean {
    return this.holds.includes(chatId) || this.refused.has(chatId);
  }

  /** A new attempt (runAttempt): its engine's steer, and a stream buffer without the last attempt's leftovers. */
  attach(tell?: (line: string) => unknown): void {
    this.tell = tell;
    this.buffer = '';
    this.toldUnseen = false;
  }

  /** A streamed text delta: complete blocks post now, an open one waits for its closing tag (or its whole text). */
  text(delta: string): void {
    this.buffer += delta;
    const end = this.buffer.lastIndexOf(CLOSE);
    if (end < 0) return;
    this.take(this.buffer.slice(0, end + CLOSE.length), false, true);
    this.buffer = this.buffer.slice(end + CLOSE.length);
  }

  /**
   * A whole text – a commentary segment before a tool call, or the `final` text: its blocks post, an open last one closed
   * at its end (nothing more of this text comes). The stream buffer starts over after it.
   */
  segment(text: string, final = false, noteId?: string): ChatBlock[] {
    this.buffer = '';
    const blocks = this.take(text, true, !final);
    this.queue = this.queue.then(() => this.release());
    // The run note `noteId` (a commentary segment's 'Update') names the messages its blocks became – also those its stream
    // posted already –, so the ledger keeps those words in view through a fold like my closing text (context/ledger/store.ts postedItems).
    if (noteId) this.queue = this.queue.then(() => {
      const messageIds = blocks.flatMap((block) => this.sent.get(blockKey(block)) ?? []);
      if (messageIds.length) this.services.runs.updateItem(noteId, { data: { messageIds } });
    }).catch(() => { /* the note only stays unnamed */ });
    return blocks;
  }

  /** A turn that did not end done: a block still open in the stream is never posted – said, not dropped in silence. */
  cut(): void {
    const left = this.buffer;
    this.buffer = '';
    if (!chatBlocks(left).open) return;
    const to = chatBlocks(left, { final: true }).blocks.at(-1)?.to ?? [];
    this.note(`My <chat to="${to.join(' ')}"> block was cut off when the turn ended and was not posted.`);
  }

  /**
   * Mid-turn words arrived only as a summary: said in the run log each time, never posted from it. The running turn is
   * told once per attempt (Felix review 30.11.2026: a summary comes with ~1.5 % of tool calls, the same line again only costs).
   */
  unseen(): void {
    const tell = this.tell;
    const later = () => { if (!this.untold.includes(UNSEEN_NOTE)) this.untold.push(UNSEEN_NOTE); };
    this.record(UNSEEN_NOTE, 'mid-turn text arrived only as a summary');
    this.queue = this.queue.then(async () => {
      if (this.toldUnseen) return;
      if (!tell || (await tell(`[chat delivery] ${UNSEEN_NOTE}`)) === false) later();
      else this.toldUnseen = true;
    }).catch(later);
  }

  /** Waits for every post started so far. */
  async done(): Promise<void> {
    await this.queue;
  }

  private take(text: string, whole: boolean, live: boolean): ChatBlock[] {
    if (whole) this.texts++;
    const source: 'stream' | number = whole ? this.texts : 'stream';
    const { blocks } = chatBlocks(text, { final: whole });
    for (const block of blocks) {
      const key = blockKey(block);
      if (!block.body) continue;
      if (this.seen.has(key)) {
        // A held block written again goes out: from the stream, which sees each written block once; from a whole text only
        // when the stream never brought it and it is another text than the one it was held in (a whole text – a
        // commentary segment, the final text – repeats what the stream already brought).
        const held = this.heldKeys.get(key);
        if (held === undefined || (whole && (held === 'stream' || held === this.texts))) continue;
        this.heldKeys.delete(key);
      }
      this.seen.add(key);
      // 30.11.2026 (feedback CC08DBC5): an address that cannot be read is told, never dropped in silence.
      if (!block.to.length) { this.note(UNREADABLE_NOTE, live); continue; }
      // 20.11.2026 (feedback 33b2e3af): a block that only imitates a call ("[ran …]") never reaches a chat, like a final text.
      if (imitatedCall(block.body)) {
        for (const to of block.to) this.refuseTarget(to);
        this.note(`My <chat to="${block.to.join(' ')}"> block only imitated a tool call ("[ran …]") and was not posted: nothing of it ran; a tool runs only as a real tool call.`, live);
        continue;
      }
      if (this.skip && block.to.includes(this.skip)) this.held.push(block);
      this.queue = this.queue.then(() => this.post(block, live, key, source));
    }
    return blocks;
  }

  /**
   * 06.12.2026: the lines others wrote in `conversationId` that this turn has not seen – after `seenSeq` there, else since the
   * outbox started; text lines only, none of mine, no quiet or streaming ones. A failing read holds nothing.
   */
  private newLines(conversationId: string): NewLine[] {
    try {
      return linesSince(this.services, this.agentId, conversationId, this.seenSeq?.(conversationId), this.started);
    } catch (error) {
      this.services.log.warn('the pre-send look failed', { runId: this.runId, conversationId, error: String(error) });
      return [];
    }
  }

  /**
   * 06.12.2026: holds `block` for `to` (once per chat and run): the running turn is told the lines it missed; when it can no
   * longer be told, a wake brings them (`wakeOnHold`). False: nobody could be told – the block posts as before.
   */
  private async hold(block: ChatBlock, to: string, conversationId: string, news: NewLine[], key: string, source: 'stream' | number): Promise<boolean> {
    const line = heldNote(to, news);
    const tell = this.tell;
    const told = tell ? await Promise.resolve().then(() => tell(`[chat delivery] ${line}`)).catch(() => false) : false;
    if (told !== false) {
      this.holds.push(conversationId);
      this.heldKeys.set(key, source);
      this.record(line, 'chat block held');
      return true;
    }
    if (!this.wakeOnHold) return false;
    try {
      this.services.wakes.wake({ agentId: this.agentId, reason: 'message', conversationId, note: heldWakeNote(to, block.body), coalesceKey: `held:${conversationId}` });
    } catch (error) {
      this.services.log.warn('the wake for a held block failed', { runId: this.runId, conversationId, error: String(error) });
      return false;
    }
    this.holds.push(conversationId);
    this.record(`${line} (My turn had ended: a new turn brings it.)`, 'chat block held');
    return true;
  }

  /** A refusal before delivery must also stop the fallback in the task part's room. */
  private refuseTarget(to: string): void {
    this.refused.add(to);
    try { const task = this.services.tasks.get(to); if (task) this.refused.add(roomOf(task)); } catch { /* retain the literal target */ }
  }

  private async post(block: ChatBlock, live: boolean, key: string, source: 'stream' | number = 'stream'): Promise<void> {
    for (const to of block.to) {
      const target = `${to}|${key}`;
      if (to === this.skip || this.delivered.has(target)) continue;
      // Each chat on its own: one that fails never keeps the block from the others, and the note names only it.
      let chatId = to;
      try {
        // A task's id is its room – a part's line goes into its top task's room and names the part (one log per task, P4).
        const where = lineTarget(this.services, this.agentId, to);
        if (!('conversationId' in where)) {
          this.refuseTarget(to);
          this.failed.add(key);
          this.note('refused' in where ? `My <chat to="${to}"> block was not posted: ${where.refused}` : notMemberNote(to), live);
          continue;
        }
        chatId = where.conversationId;
        // 06.12.2026: the pre-send look – once per chat and run.
        if (!this.holds.includes(where.conversationId)) {
          const news = this.newLines(where.conversationId);
          if (news.length && await this.hold(block, to, where.conversationId, news, key, source)) continue;
        }
        const { message, fileErrors } = await postLine(this.services, { agentId: this.agentId, runId: this.runId, to, target: where, level: block.level, body: block.body, files: block.files });
        if (fileErrors.length) this.note(`Files of my block to ${to}: ${fileErrors.join(' ')} The text went out without them.`, live);
        this.delivered.add(target);
        this.posted.push(where.conversationId);
        this.sent.set(key, [...(this.sent.get(key) ?? []), message.id]);
      } catch (error) {
        if (error instanceof WorkforceError && error.code === 'forbidden') this.refused.add(chatId);
        this.failed.add(key);
        this.services.log.warn('chat block not posted', { runId: this.runId, error: String(error) });
        this.note(`My <chat to="${to}"> block failed to post (${String(error).slice(0, 200)}); it did not arrive.`, live);
      }
    }
  }

  /** After a whole text: a block that did not arrive may be written again (its chats that got it are left out). */
  private release(): void {
    for (const key of this.failed) this.seen.delete(key);
    this.failed.clear();
  }

  private note(line: string, live = false): void {
    this.notes.push(line);
    if (live && this.tell) { try { this.tell(`[chat delivery] ${line}`); } catch { /* the repair note stays */ } }
    this.record(line, 'chat block not posted');
  }

  /** The line in the run log and the app's log. */
  private record(line: string, event: string): void {
    try { this.services.runs.item(this.runId, { kind: 'note', data: { chatOut: line }, effectStatus: 'none' }); } catch { /* the log line below stays */ }
    this.services.log.info(event, { runId: this.runId, note: line });
  }
}
