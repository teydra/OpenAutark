// The block format of an agent's text: `<chat to="ID [ID…]" [push|quiet] [files="a, b"]>text</chat>` (13.11.2026), read out of a
// stream buffer or a whole text; moved out of agents/chat-out.ts on 25.12.2026 as it stood, which posts what is read here.
// 04.12.2026 (idle mark, DESIGN B1): chatBlocks also reads the mark – `<idle/>` (`<idle>`, `<idle />`,
// `<idle></idle>`), not inside a ``` fence, leaves `rest` and every block body (stripIdle), and `idle` is true for a whole
// text – so the mark never reaches a chat, a spoken answer or the work view; finishTurn puts it on the turn's outcome.
// 08.12.2026 (Sara, 3.4.6: a short reply was stored as "ok<idle/>"): the mark counts anywhere, not only on a line of its
// own – beside words too. Quoted it stays: inside a ``` fence or a multiline inline code span. A line the mark leaves
// empty goes; one with words keeps them, without the space left at its end.
// 09.12.2026 (task 24.4.47, follow-up of #392): a `</chat>` inside inline code or a ``` fence is quoted text – the block closes
// at the first real one (as an opener right after a backtick is prose); `</chat >` in any case closes a block too; chat.send
// strips the idle mark from its text (stripIdle) – it never shows in a chat and does not make the turn idle.
// Owns: what is a block, its attributes and body, and what is left around it. Never: posts, holds or judges one.

import type { ChatLevel } from './chat-line.ts';
import { quotedTags, type InlineSeen } from './chat-quoted.ts';
import { idleMarks, markedAt, tidy } from './idle-mark.ts';

/** One addressed block: its chats, level, files (workspace paths, file ids or stored-at paths) and text. */
export interface ChatBlock { to: string[]; level: ChatLevel; files: string[]; body: string }

const OPEN = /<chat\b([^>]*)>/g;
/** A closing tag: `</chat>`, also `</chat >` and any case (09.12.2026). */
const CLOSE = /<\/chat\s*>/gi;

function attributes(raw: string): Pick<ChatBlock, 'to' | 'level' | 'files'> {
  const value = (name: string) => new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`).exec(raw)?.[1] ?? new RegExp(`\\b${name}\\s*=\\s*'([^']*)'`).exec(raw)?.[1];
  const bare = raw.replace(/\b\w+\s*=\s*("[^"]*"|'[^']*')/g, ' ');
  const level: ChatLevel = /\bpush\b/.test(bare) ? 'push' : /\bquiet\b/.test(bare) ? 'quiet' : 'normal';
  const to = [...new Set((value('to') ?? '').split(/[\s,]+/).map((id) => id.trim()).filter(Boolean))];
  const files = (value('files') ?? '').split(/[,;\n]/).map((file) => file.trim()).filter(Boolean);
  return { to, level, files };
}

/** The closing tags of `text` outside code, in order – matched in the text as written, a tag counts when it starts in no quote. */
const closingTags = (text: string, quoted: ReadonlySet<number>): Array<{ at: number; length: number }> =>
  [...text.matchAll(CLOSE)].filter((match) => !quoted.has(match.index ?? 0)).map((match) => ({ at: match.index ?? 0, length: match[0].length }));

/** Whether a closing tag was completed past `before`: it begins at the last `<` before it at the earliest. */
export const closesTag = (text: string, before: number): boolean => {
  const from = Math.max(0, text.lastIndexOf('<', before - 1));
  return [...text.slice(from).matchAll(CLOSE)].some((match) => from + match.index + match[0].length > before);
};

/** An opener that addresses chats: it names to= and is no quote in prose (`<chat …>` right after a backtick). */
const addressing = (text: string, match: RegExpMatchArray): boolean => /\bto\s*=/.test(match[1] ?? '') && text[(match.index ?? 0) - 1] !== '`';

/**
 * The complete blocks in `text`, in order, `rest` – the text outside them – and `around`, that text piece by piece:
 * before each block and after the last (blocks.length + 1, for a reader that needs the order). `final`: `text` is a whole text (a
 * commentary segment or the final text) – an open block ends where the next opener begins, or at the end of the text.
 * Otherwise (a stream buffer) the last open block stays out of `blocks` (`open` is true), and an opener left open before
 * the next one is skipped: its own whole text posts it, it never takes a later block's closing tag.
 * 04.12.2026: idle marks leave `rest` and the bodies; `idle` – one was there – only for a whole text (`final`).
 * 09.12.2026 (#503): tags and marks are matched in the text as written; quotedTags only says which of them are code. A
 * stream buffer is always read from its start (`from`: only openers at or after it count) – a cut-off remainder would not know
 * whether its first line begins inside a fence or a code span – and `through` is where the last real closing tag ends.
 */
export function chatBlocks(text: string, options: { final?: boolean; from?: number; seen?: InlineSeen } = {}): { blocks: ChatBlock[]; rest: string; around: string[]; open: boolean; idle: boolean; through: number; waiting: boolean } {
  const blocks: ChatBlock[] = [];
  const outside: string[] = [];
  const first = options.from ?? 0;
  const candidates = [...text.matchAll(OPEN)].filter((match) => addressing(text, match));
  const leadingSpace = /\s*/y;
  const bodies = candidates.map((match) => {
    leadingSpace.lastIndex = match.index + match[0].length;
    leadingSpace.exec(text);
    return { tag: match.index, body: leadingSpace.lastIndex };
  });
  const { at: quoted, waiting } = quotedTags(text, { streaming: !options.final, bodies, seen: options.seen });
  const openers = candidates.filter((match) => match.index >= first && !quoted.has(match.index)); // quoted: prose
  const closes = closingTags(text, quoted).filter((tag) => tag.at >= first);
  const marks = idleMarks(text, quoted).filter((mark) => mark.at >= first);
  let at = first;
  let open = false;
  for (const [index, match] of openers.entries()) {
    const from = match.index ?? 0;
    if (from < at) continue; // inside an earlier block
    const start = from + match[0].length;
    const found = closes.find((tag) => tag.at >= start);
    const close = found?.at ?? -1;
    const next = openers.slice(index + 1).find((later) => (later.index ?? 0) >= start)?.index ?? -1;
    const closed = close >= 0 && (next < 0 || close < next);
    if (!closed && !options.final) {
      if (next < 0) { open = true; break; }
      continue; // a stale opener in a stream buffer: its whole text posts it
    }
    const end = closed ? close : next >= 0 ? next : text.length;
    outside.push(markedAt(text, marks, at, from));
    blocks.push({ ...attributes(match[1] ?? ''), body: tidy(markedAt(text, marks, start, end)).text.trim() });
    at = closed ? close + found!.length : end;
  }
  outside.push(markedAt(text, marks, at, text.length));
  const rest = tidy(outside.join('')).text;
  const last = closes.at(-1);
  const around = outside.map((piece) => tidy(piece).text);
  return { blocks, rest: rest.replace(/\n{3,}/g, '\n\n').trim(), around, open, idle: options.final === true && marks.length > 0, through: Math.max(at, last ? last.at + last.length : 0), waiting };
}
