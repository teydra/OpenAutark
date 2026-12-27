// What an agent's line says about itself besides its words (CEO 25.12.2026) – one rule for the runtime, the PC and the phone:
// - finished: the agent starts its text with FINISHED_WORD when something is finished and proven, no question is open and the
//   person need not do anything. The line is stored with FINISHED_SIGN in its place and `meta.finished`, so a notification, a
//   quote or an older app shows a plain check mark; the chat draws our own sign there, and the chat list a green mark instead
//   of the unread number, until a line comes that is not covered by it (onlyFinished).
// - a silent message (level 'quiet'): the chat list shows its first sentence without a number, the chat folds the rest away.
// `silent` alone is not that: a system line and a task room's normal line are silent too.
// Also here: where the first sentence of a text ends, and how many emojis a text of nothing else holds (drawn bigger).
// Owns: these rules. Never: posts, counts in SQL (runtime/chat/message-repo.ts) or draws (ui/chat).

import type { Message } from '../model/chat.ts';
import { ASK_TYPES } from '../blocks/catalog.ts';
import { appTodosOf, uiBlocksOf } from '../blocks/parse.ts';

/** What an agent writes at the start of its text to mark it finished. */
export const FINISHED_WORD = ':finished:';
/** What stands there in the stored text. */
export const FINISHED_SIGN = '✅';

const WORD_AT_START = new RegExp(`^\\s*(\\*\\*|__|)${FINISHED_WORD}\\s*`, 'i');

/** Whether a text asks the person something: an ask block or an ```app todo block in it (each becomes their to-do); a table or chart asks nothing. */
export function asks(body: string): boolean {
  return uiBlocksOf(body).some(({ block }) => ASK_TYPES.has(block.type)) || appTodosOf(body).length > 0;
}

/** An agent's text without FINISHED_WORD at its start, and whether it stood there. */
export function takeFinished(text: string): { finished: boolean; text: string } {
  const found = WORD_AT_START.exec(text);
  if (!found) return { finished: false, text };
  const rest = text.slice(found[0].length);
  const bold = found[1] ?? ''; // "**:finished:** Done" or "**:finished: Done**": the bold goes with the word, or stays with the words
  return { finished: true, text: bold && rest.startsWith(bold) ? rest.slice(bold.length).trimStart() : bold + rest };
}

/** The stored text of a finished line: the sign, then its words if it has any. A block or a heading starts on a line of its own. */
export function finishedBody(words: string): string {
  const rest = words.trim();
  if (!rest) return FINISHED_SIGN;
  return `${FINISHED_SIGN}${/^(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||```|~~~)/.test(rest) ? '\n\n' : ' '}${rest}`;
}

/** Whether a line carries the mark. */
export function isFinished(line: Pick<Message, 'kind' | 'meta'>): boolean {
  return line.kind === 'text' && line.meta.finished === true;
}

/** The words behind the sign of a finished line, as the chat draws them beside our own sign. */
export function finishedWords(body: string): string {
  return body.startsWith(FINISHED_SIGN) ? body.slice(FINISHED_SIGN.length).trimStart() : body;
}

/**
 * Whether a chat's unread lines say "finished, nothing to do": every one is marked, or its author marked a later one. So one
 * agent's mark hides no other agent's line, and never an ask block, an important line or one that says a turn failed. The
 * line of a finished task neither makes the mark nor stops it.
 */
export function onlyFinished(unread: ReadonlyArray<Pick<Message, 'kind' | 'meta' | 'seq' | 'authorId' | 'body' | 'priority' | 'state'>>): boolean {
  const marked = new Map<string, number>();
  for (const line of unread) if (isFinished(line)) marked.set(line.authorId, Math.max(line.seq, marked.get(line.authorId) ?? 0));
  if (!marked.size) return false;
  return unread.every((line) => isFinished(line) || line.meta.status?.type === 'task_done'
    || (line.priority !== 'important' && line.state !== 'failed' && line.seq < (marked.get(line.authorId) ?? 0) && !asks(line.body)));
}

/** A silent message an agent chose (not a system line, nor a task room's line that is silent by default). */
export function isNote(line: Pick<Message, 'kind' | 'meta' | 'silent' | 'authorKind'>): boolean {
  return line.silent && line.kind === 'text' && line.authorKind === 'agent' && line.meta.level === 'quiet';
}

/** isFinished and isNote for a `messages` row (test: chat-marks.test.ts holds each pair equal). */
export const FINISHED_SQL = `(kind = 'text' AND json_extract(meta, '$.finished') IS 1)`;
export const NOTE_SQL = `(silent = 1 AND kind = 'text' AND author_kind = 'agent' AND json_extract(meta, '$.level') IS 'quiet')`;

/** Words whose dot ends no sentence (lower case, without the last dot); a single letter ("z. B.") is treated as an initial. */
const ABBREVIATIONS = new Set(['bzw', 'ca', 'dr', 'prof', 'nr', 'etc', 'usw', 'evtl', 'ggf', 'inkl', 'max', 'min', 'std', 'st', 'str', 'vgl', 'e.g', 'i.e', 'z.b', 'd.h', 'u.a', 'vs', 'mr', 'mrs', 'ms', 'approx', 'incl', 'tel', 'bzgl', 'mio', 'mrd', 'abs', 'inc', 'ltd', 'zzgl', 'sog']);
/** In a folded message, keep reading past a short opening such as "Okay." before fading the rest. */
const SHORT = 24;

/** The first sentence boundary after at least minLength characters, or the end of the text. */
export function sentenceEnd(text: string, minLength = SHORT): number {
  const stop = /[.!?…]+["'”’»)\]]*(?=\s|$)/gu;
  for (let found = stop.exec(text); found; found = stop.exec(text)) {
    const end = found.index + found[0].length;
    if (!text.slice(end).trim()) return text.length;
    const word = /[^\s("'„“«[]*$/u.exec(text.slice(0, found.index))?.[0] ?? '';
    if (found[0] === '.' && (/^\p{L}$/u.test(word) || /^\p{L}(\.\s?\p{L})+$/u.test(word) || ABBREVIATIONS.has(word.toLowerCase()))) continue;
    // A list number or a German date continues the sentence. A count or a build number can end it.
    if (found[0] === '.' && /^\d+$/.test(word) && (minLength > 0 || text.slice(0, found.index).trim() === word
      || /^[^\S\n]+(?:Januar|Jänner|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)\b/iu.test(text.slice(end, end + 20)))) continue;
    if (found[0] === '.' && /^no$/i.test(word) && /^[^\S\n]+(#|\p{Lu}{0,4}[-/]?\d)/u.test(text.slice(end, end + 12))) continue; // "no. 5" and "no. A-17", but "The answer is no."
    if (minLength > 0 && /^\s+\p{Ll}/u.test(text.slice(end, end + 8))) continue; // let a fold run on, not a list preview
    if (text.slice(0, end).trim().length >= minLength) return end;
  }
  return text.length;
}

/** The chat list shows only the first sentence, even when it is short. */
export function firstSentence(text: string): string {
  return text.slice(0, sentenceEnd(text, 0)).trim();
}

/** How many emojis a text holds when it holds nothing else; 0 for every other text (and for more than `max`). */
export function emojiCount(text: string, max = 3): number {
  const bare = text.replace(/\s+/g, '');
  if (!bare || bare.length > max * 16) return 0;
  const signs = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(bare)];
  return signs.length <= max && signs.every(({ segment }) => /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u.test(segment)) ? signs.length : 0;
}
