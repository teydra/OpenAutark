// What an agent writes into chats (13.11.2026, owner: "nur was die KI adressiert"): everything an agent writes is its
// thinking and stays in its run log; a block `<chat to="ID [ID…]" [push|quiet] [files="a, b"]>text</chat>` in any of its
// texts – mid-turn (a text stream or a commentary segment) or the final text – is posted into each chat it names, the moment
// its closing tag arrives. Level: none = a normal message (unread, in-app), `push` = priority 'important' (a notification
// on phone and PC; in a chat with other agents it reaches every agent's running turn – chat/delivery-route.ts), `quiet` =
// silent (no unread, wakes nobody; the chat list shows its first sentence, the chat folds the rest) – one that @mentions a
// person is a normal line (chat/service.ts quietUnlessPerson). One that starts with `:finished:` gets the finished mark
// (chat-line.ts postLine). @Name reaches exactly that member (chat/mentions.ts). Ask and ```app todo blocks become to-dos (tasks.ingestBlocks).
// A block to a chat the agent is no member of is not posted; the run log notes it in one line and the agent's next turn
// reads it (its repair notes). A block posts once per run into each chat (by its addresses and text), however often it is
// seen again; one that did not arrive gets another chance when it is written again after the text it came in (30.11.2026).
// Owns: the outbox of one run (ChatOutbox) and what it posted; the block format is agents/chat-blocks.ts. Never: decides who is woken
// or notified (delivery does), posts a block before its closing tag (but the final text's last open block, at the end).
// 17.11.2026 (runtime fixes, BEFUND-RUNTIME-JAN §1): a whole text – a commentary segment before a tool call, or the final
// text – ends its blocks: an open last block closes at its end, a block left open before the next opener closes there
// (models often do not close a block right before a tool call). The stream buffer is emptied at every whole text and every
// attempt (attach), and a stale opener in it never pairs with a later block's closing tag. `<chat>` without to= or right
// after a backtick is prose. files= splits at , ; and line breaks. A block of a mid-turn text that was not posted (no
// member, missing files, a failed post) is told to the running turn at once (attach: an app note), besides the repair note.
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
// ('narration', engines/claude/stream.ts and, 10.12.2026, engines/http/anthropic.ts) are never scanned or posted – the
// summary is no text of mine. The running turn is told to write again what is missing (an aside: no call waits for it);
// only when it cannot be told, the next turn is (untold). Neither counts as having addressed a chat. Each chat of a block
// on its own: one that fails never keeps the block from the others; a failed block may be written again (release).
// 06.12.2026 (owner: "hier schreiben jetzt irgendwie alle"; five agents answered one group line within a minute, none
// seeing the others): the pre-send look. Just before a block posts into a chat, the lines others wrote there that this turn
// has not seen – after the turn's own input and what was folded in (`seenSeq`), else since the outbox started – hold it
// once: the running turn is told those lines and writes a new block or lets it go. One hold per chat and run, so it cannot
// loop; the held words written again in the stream go out. The note is an app note (app-notes.ts, CEO 19.12.2026); a turn
// that can no longer be told (final text, or it ended before its next Autark tool result: `lost`) gets a wake with the held
// block instead (`wakeOnHold`), else the block posts as before. A confirmed hold or a refusal (authorization, an imitated
// tool call) keeps a written call's failed line (turn-finish.ts) from going there; an ordinary failed send does not.
// 06.12.2026 (feedback: a chat.send tool): where one line lands and how it posts is agents/chat-line.ts, shared with the
// chat.send tool; this outbox keeps the once-per-run rule, the hold and the notes. Which lines count as new
// is agents/pre-send.ts, shared with chat.send's own look.
// 25.12.2026: into a chat where another part of me stays (splits/stays.ts) no block goes out beside it: agents/chat-out-stay.ts.

import type { RuntimeServices } from '../contracts.ts';
import type { StayingPart } from '../context/stay-words.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { imitatedCall } from '../engines/call-rules.ts';
import { roomOf } from '../tasks/thread.ts';
import { chatBlocks, closesTag, type ChatBlock } from './chat-blocks.ts';
import { lineTarget, postLine, refuseOutsideCall } from './chat-line.ts';
import { handWords, handedNote, otherPartIn, staysNote } from './chat-out-stay.ts';
import type { InlineSeen } from './chat-quoted.ts';
import { heldNote, heldWakeNote, linesSince, type NewLine } from './pre-send.ts';
import { refusalText } from './declined.ts';
import { groupNotAsked, notMineNote, notMineText } from './not-mine.ts';

export { chatBlocks, type ChatBlock } from './chat-blocks.ts';

/** The repair note of a block to a chat I am no member of (the agent's next turn reads it). */
export const notMemberNote = (id: string) => `My <chat to="${id}"> block was not posted: I am no member of a chat ${id} (chat.list shows mine).`;

/** The repair note of a block whose to= holds no chat id the outbox can read. */
const UNREADABLE_NOTE = 'My <chat> block was not posted: its to= names no chat id in straight quotes (to="ID", the id exactly as My chats shows it).';

/** The line about mid-turn words that arrived only as a summary (the running turn, else the next one, reads it). */
export const UNSEEN_NOTE = 'Text I wrote before a tool call reached Autark only as the model API\'s summary: nobody saw it, and no <chat> block in it was posted. Words someone waits for, or a block it held that is not in its chat, I write again as a <chat> block after my last tool call.';

/** One block as the outbox knows it: posted once per run into each of its chats. */
const blockKey = (block: ChatBlock) => `${block.level}|${block.to.join(',')}|${block.body}`;
/** A block held for one of its chats. `line` is what the turn is told: the lines it missed there, or that `part` stays there. */
interface HeldFor { block: ChatBlock; to: string; chatId: string; key: string; line: string; part: StayingPart | undefined }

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
  private readonly refusing: Array<{ block: ChatBlock; live: boolean; key: string; source: 'stream' | number }> = [];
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
  /** Where in `buffer` the last real closing tag ends: what lies before it is posted (the buffer itself is kept whole – see chatBlocks). */
  private consumed = 0;
  /** Whether the last reading of `buffer` left a tag waiting on an open code span. */
  private waiting = false;
  /** What its readings keep for the next one (chat-quoted.ts). */
  private readonly inline: InlineSeen = new Map();
  private queue: Promise<void> = Promise.resolve();
  private readonly services: RuntimeServices;
  private readonly agentId: string;
  private readonly runId: string;
  /** A call's chat: its blocks are spoken with the call's answer at the end, never posted on their own. */
  private readonly skip?: string;
  /** Tells the running turn about a mid-turn block that was not posted (an app note, app-notes.ts; false: it takes none); absent: the repair note only. */
  private tell?: (line: string, aside?: boolean, lost?: () => void) => unknown;
  /** Whether this attempt's turn was already told about a summary: once per attempt, the run log keeps each one. */
  private toldUnseen = false;
  /** 06.12.2026: chats a block of this run was held for (once each); a later block there posts without a look. */
  readonly holds: string[] = [];
  /** Chats of which this run was told that another part of me stays there; a later block there goes out. */
  private readonly asked = new Set<string>();
  /** blockKeys that were held, with where: 'stream', or the number of the whole text (`texts`) they came in. */
  private readonly heldKeys = new Map<string, 'stream' | number>();
  /** Whole texts taken so far (take with whole). */
  private texts = 0;
  /** The highest seq of a chat this turn has seen (its input, lines folded in); undefined: none – lines since `started` count. */
  private readonly seenSeq?: (conversationId: string) => number | undefined;
  /** Whether a held block that the turn can no longer be told about wakes the agent (false: it posts as before). */
  private readonly wakeOnHold: boolean;
  /** Set when a part of me writes: its own chat holds nothing for it. */
  private readonly splitId?: string;
  private readonly started: number;

  constructor(services: RuntimeServices, input: { agentId: string; runId: string; skip?: string; seenSeq?: (conversationId: string) => number | undefined; wakeOnHold?: boolean; splitId?: string }) {
    this.services = services;
    this.agentId = input.agentId;
    this.runId = input.runId;
    this.skip = input.skip;
    this.seenSeq = input.seenSeq;
    this.wakeOnHold = input.wakeOnHold ?? false;
    this.splitId = input.splitId;
    this.started = services.clock.now();
  }

  /** A written call's failed line must not stand in for a held or deliberately refused block (turn-finish.ts). */
  blocksClosing(chatId: string): boolean { return this.holds.includes(chatId) || this.refused.has(chatId); }

  /** A new attempt (runAttempt): how it is told a note (app-notes.ts; false: it cannot be), and a fresh stream buffer. */
  attach(tell?: (line: string, aside?: boolean, lost?: () => void) => unknown): void {
    this.tell = tell;
    this.restart();
    this.toldUnseen = false;
  }

  private restart(): void {
    this.buffer = '';
    this.consumed = 0;
    this.waiting = false;
    this.inline.clear();
  }

  /** A streamed text delta: complete blocks post now, an open one waits for its closing tag (or its whole text). */
  text(delta: string): void {
    const before = this.buffer.length;
    this.buffer += delta;
    // Only a new closing tag can make a block ready – or a new line, when one waits on an open code span. Reading the
    // buffer at every delta cost seconds of CPU on a long reply that quotes the tag (#503).
    if (!(this.waiting && delta.includes('\n')) && !(delta.includes('>') && closesTag(this.buffer, before))) return;
    // 09.12.2026 (#503): the buffer is read whole, from its start – cutting it after each block made a remainder that begins
    // mid-line ("</chat> ```") look like the start of a fence, so one reply posted differently by where the stream split.
    const { blocks, through, waiting } = chatBlocks(this.buffer, { from: this.consumed, seen: this.inline });
    this.consumed = through;
    this.waiting = waiting;
    this.take(blocks, false, true);
  }

  /**
   * A whole text – a commentary segment before a tool call, or the `final` text: its blocks post, an open last one closed
   * at its end (nothing more of this text comes). The stream buffer starts over after it.
   */
  segment(text: string, final = false, noteId?: string): ChatBlock[] {
    this.restart();
    const blocks = this.take(chatBlocks(text, { final: true }).blocks, true, !final);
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
    const from = this.consumed;
    this.restart();
    if (!chatBlocks(left, { from }).open) return;
    const to = chatBlocks(left, { final: true, from }).blocks.at(-1)?.to ?? [];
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
      if (!tell || (await tell(`[chat delivery] ${UNSEEN_NOTE}`, true, later)) === false) later();
      else this.toldUnseen = true;
    }).catch(later);
  }

  /** ★2: the blocks that only refused, held till the turn's end – posted as written (`post`), else dropped; their words for the run log. */
  refusals(post: boolean): string[] {
    const taken = this.refusing.splice(0);
    for (const { block, live, key, source } of post ? taken : []) {
      if (this.skip && block.to.includes(this.skip)) this.held.push(block);
      this.queue = this.queue.then(() => this.post(block, live, key, source));
    }
    return taken.map(({ block }) => block.body);
  }

  /** Waits for every post started so far. */
  async done(): Promise<void> {
    await this.queue;
  }

  private take(blocks: ChatBlock[], whole: boolean, live: boolean): ChatBlock[] {
    if (whole) this.texts++;
    const source: 'stream' | number = whole ? this.texts : 'stream';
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
      // 10.12.2026 (★2, agents/declined.ts): a block that only refuses waits for the turn's end – another model's answer may take its place.
      if (refusalText(block.body)) { this.refusing.push({ block, live, key, source }); continue; }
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

  /** 06.12.2026: the running turn is told of a held block; when it can no longer be, the words go `elsewhere`. False: nobody could be told – it posts as before. */
  private async hold(held: HeldFor, source: 'stream' | number): Promise<boolean> {
    const tell = this.tell;
    const lost = () => { this.queue = this.queue.then(() => this.heldLost(held)).catch(() => { /* logged in post */ }); };
    const told = tell ? await Promise.resolve().then(() => tell(`[chat delivery] ${held.line}`, false, lost)).catch(() => false) : false;
    if (told === false) return this.elsewhere(held);
    this.holds.push(held.chatId);
    if (held.part) this.asked.add(held.chatId);
    this.heldKeys.set(held.key, source);
    this.record(held.line, 'chat block held');
    return true;
  }

  /** A held block the turn can no longer be told about: the part that stays there gets its words, else a wake brings it with the lines (`wakeOnHold`). False: neither. */
  private async elsewhere({ block, to, chatId, key, line, part }: HeldFor): Promise<boolean> {
    if (part ? !(await handWords(this.services, this.agentId, this.splitId, part, to, block)) : !this.wakeHeld(block, to, chatId)) return false;
    if (part) { this.notes.push(handedNote(to, part)); this.asked.delete(chatId); } // the next block there is the part's too
    if (!this.holds.includes(chatId)) this.holds.push(chatId);
    this.delivered.add(`${to}|${key}`);
    this.record(part ? handedNote(to, part) : `${line} (My turn had ended: a new turn brings it.)`, 'chat block held');
    return true;
  }

  private wakeHeld(block: ChatBlock, to: string, conversationId: string): boolean {
    if (!this.wakeOnHold) return false;
    try {
      this.services.wakes.wake({ agentId: this.agentId, reason: 'message', conversationId, note: heldWakeNote(to, block.body), coalesceKey: `held:${conversationId}` });
      return true;
    } catch (error) {
      this.services.log.warn('the wake for a held block failed', { runId: this.runId, conversationId, error: String(error) });
      return false;
    }
  }

  /** The note of a held block never reached the turn: unless it was written again meanwhile, it goes `elsewhere`, else out as written. */
  private async heldLost(held: HeldFor): Promise<void> {
    if (!this.heldKeys.has(held.key) || this.delivered.has(`${held.to}|${held.key}`)) return; // written again: it went its way
    if (!(await this.elsewhere(held))) await this.post({ ...held.block, to: [held.to] }, false, held.key);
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
        refuseOutsideCall(this.services, this.agentId, this.runId, chatId); // before any hold: a held block goes on to that chat's part or wake
        if (notMineText(block.body) && groupNotAsked(this.services, this.agentId, where.conversationId)) { this.delivered.add(target); this.record(notMineNote(to), 'chat block not posted'); continue; } // audit 20.12.2026
        // 06.12.2026: the pre-send look – once per chat and run. In a chat where another part of me stays, what is new there is that part's.
        const part = this.asked.has(chatId) ? undefined : otherPartIn(this.services, this.agentId, chatId, this.splitId);
        const news = part || this.holds.includes(chatId) ? [] : this.newLines(chatId);
        const line = part ? staysNote(to, part) : news.length ? heldNote(to, news) : undefined;
        if (line && await this.hold({ block, to, chatId, key, line, part }, source)) continue;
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
