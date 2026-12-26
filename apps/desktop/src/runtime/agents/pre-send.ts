// The pre-send look (06.12.2026, owner: "hier schreiben jetzt irgendwie alle" – five agents answered one group line within
// a minute, none seeing the others): the lines others wrote in a chat that a running turn has not seen, just before a line
// of its own goes there. One copy for both senders: a <chat> block (agents/chat-out.ts holds it once per chat and run) and
// the chat.send tool (tools/builtin/chat-send.ts: in a chat with a person it posts nothing and answers with the lines,
// unless `force`).
// What a turn has seen of a chat – its input, steered lines, lines folded in from other chats – is the turn's own
// (agents/turn.ts); it is noted here by run id for the tool, which has no other way to it (noteSeen, released at the turn's
// end; a run that never released its entry is dropped with the oldest beyond SEEN_RUNS).
// Owns: which lines count as new, how a hold shows them, the run → seen registry. Never: holds or posts a line itself.

import type { RuntimeServices } from '../contracts.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { wordsOf } from '../../shared/text/plugin-label.ts';
import { memberName } from '../chat/titles.ts';
import { clockText, profileZone } from '../context/time.ts';

/** A line someone else wrote in a chat, as a hold shows it. */
export interface NewLine { author: string; at: string; seq: number; text: string }

/** What of each chat a turn has seen: the highest seq, undefined for a chat it has none of. */
export type SeenSeq = (conversationId: string) => number | undefined;

const seenByRun = new Map<string, SeenSeq>();
const SEEN_RUNS = 200;

/** Notes what run `runId` has seen (agents/turn.ts); the returned function releases it. */
export function noteSeen(runId: string, seen: SeenSeq): () => void {
  seenByRun.delete(runId);
  seenByRun.set(runId, seen);
  while (seenByRun.size > SEEN_RUNS) seenByRun.delete(seenByRun.keys().next().value!);
  return () => { if (seenByRun.get(runId) === seen) seenByRun.delete(runId); };
}

/** What run `runId` has seen, while it runs. */
export const seenOf = (runId: string): SeenSeq | undefined => seenByRun.get(runId);

/**
 * The lines others wrote in `conversationId` after `seen` there (none or 0: those since `since`, ms): text lines only, none
 * of `agentId`'s, no quiet or streaming ones. Throws when the chat cannot be read.
 */
export function linesSince(services: RuntimeServices, agentId: string, conversationId: string, seen: number | undefined, since: number): NewLine[] {
  const lines = seen !== undefined && seen > 0
    ? services.chats.messages(conversationId, { afterSeq: seen, limit: 50 })
    : services.chats.messages(conversationId, { limit: 50 }).filter((message) => message.createdAt >= since);
  const zone = profileZone(services);
  return lines
    .filter((message) => message.kind === 'text' && message.authorId !== agentId && !message.silent && message.state !== 'streaming' && message.body.trim())
    .map((message) => ({ author: memberName(services, message.authorId) ?? 'someone', at: clockText(message.createdAt, zone), seq: message.seq, text: excerpt(wordsOf(message.authorId, message.body), 160) }));
}

/** Lines a hold names at most; beyond, "+N earlier". */
const HELD_SHOWN = 5;

/** The new lines as one short text: the last HELD_SHOWN, each with author, time and number. */
export function lineList(lines: readonly NewLine[]): string {
  const shown = lines.slice(-HELD_SHOWN).map((line) => `${line.author} at ${line.at} (#${line.seq}): "${line.text}"`);
  return `${lines.length > HELD_SHOWN ? `(+${lines.length - HELD_SHOWN} earlier) ` : ''}${shown.join('; ')}`;
}

/** Whether a person is a current member of the chat (the person, or a colleague of the organisation). */
export function withPerson(services: RuntimeServices, conversationId: string): boolean {
  return services.chats.members(conversationId).some((member) => !member.leftAt && (member.memberId === HUMAN_ID || member.kind === 'human'));
}

/** 06.12.2026: the line the running turn reads when its block to `to` is held (its own voice). */
export const heldNote = (to: string, lines: readonly NewLine[]) =>
  `My <chat to="${to}"> block is held: since my turn began, others wrote there – ${lineList(lines)}. If mine still adds something, I write it anew (or the same words again) and it goes out; if not, I let it go.`;

/** 06.12.2026: the wake note when the turn could no longer be told – the lines stand in that chat above it. */
export const heldWakeNote = (to: string, body: string) =>
  `My <chat to="${to}"> block from the end of my last turn was held: others wrote there meanwhile, after what I had seen. It said: "${excerpt(body, 1500)}". If it still adds something to what is there now, I write it anew; if not, I end with only <idle/>.`;
