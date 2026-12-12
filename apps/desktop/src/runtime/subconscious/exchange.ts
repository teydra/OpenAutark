// What a call of the subconscious is told about the chat: as much of it as the main AI's own call asked for (askContext), and
// what the mind before a turn reads of it (chatSince, mind.ts: the recent lines once, then only the lines after the last it read,
// the agent's own replies named as its). All of it redacted; for askContext every line whole (B-080, live 07.11.2026: a cut at
// 1,500 characters hid 35% of the owner's words); the window keeps the newest agent lines within its cap and every line of
// the person's. The person's lines carry a neutral label: a name in front of every line read as something the message names
// and went into the queries (live 02.11.2026: 14 of 23).
// Owns: which lines go along and their form. Never: changes a message or calls a model.

import type { RuntimeServices } from '../contracts.ts';
import type { Message } from '../../shared/model/chat.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { fromOwnPerson, fromPerson } from '../agents/publishing.ts';
import { inputLines } from '../context/input-lines.ts';

const RECENT_CHARS = 6000;
const RECENT_LINES = 12;
const CHAT_LINES = 60;
const CHAT_CHARS = 12_000;
const PERSON = 'The person';

/** How much of the chat goes along with the main AI's own call. */
export type AskContext = 'none' | 'recent' | 'chat';

function redactor(services: RuntimeServices): (text: string) => string {
  return (text) => (services.secrets ? services.secrets.redact(text) : text);
}

function nameOf(services: RuntimeServices, authorId: string): string {
  try {
    if (authorId === HUMAN_ID) return PERSON;
    return services.org.get(authorId)?.name ?? services.people?.nameOf(authorId) ?? 'Contact';
  } catch {
    return PERSON;
  }
}

/** A line someone wrote or read: a status line is none of what goes along, and takes no place in its window. */
const isSaid = (message: Message) => message.kind !== 'status' && message.body.trim() !== '';

/** "Name: text" lines, each whole: the newest agent lines within `max` characters, every line of the person's (B-080). */
function linesOf(services: RuntimeServices, messages: readonly Message[], max: number, agentId: string): string[] {
  const redact = redactor(services);
  const lines: string[] = [];
  let used = 0;
  for (const message of [...messages].reverse()) {
    const line = `${nameOf(services, message.authorId)}: ${redact(message.body).trim()}`;
    const full = lines.length > 0 && used + line.length > max;
    if (full && !fromPerson(message, agentId)) continue;
    lines.unshift(line);
    used += line.length;
  }
  return lines;
}

/** A line of the agent's own (or a colleague's) beyond this many characters is cut in the mind's lines; a person's line stays whole up to PERSON_CHARS. */
const MIND_LINE_CHARS = 1500;
const PERSON_CHARS = 4000;
const SINCE_LIMIT = 40;
const SINCE_CHARS = 9000;

/**
 * What the mind (mind.ts) reads of a chat: the lines after `afterSeq`, oldest first – or, the first time it reads this chat, its
 * recent lines (RECENT_LINES) – as "Name: text", the agent's own lines named as its, each cut at MIND_LINE_CHARS (a person's at
 * PERSON_CHARS), within SINCE_CHARS (the person's lines always go along); the person's own lines among them apart (`person`, no
 * outside contact's: the only ground a note of a go-ahead may stand on, grounds.ts – 08.12.2026); and the newest seq read. Redacted.
 */
export function chatSince(services: RuntimeServices, input: { agentId: string; conversationId: string; afterSeq?: number }): { lines: string[]; person: string[]; seq?: number } {
  const redact = redactor(services);
  // status lines are none of the mind's: they take no place in its window, and its cursor passes them (`through`)
  const { lines: messages, through } = inputLines(services.chats, input.conversationId, {
    ...(input.afterSeq === undefined ? { limit: RECENT_LINES } : { afterSeq: input.afterSeq, limit: SINCE_LIMIT }),
    keep: isSaid,
  });
  const lines: string[] = [];
  const own: string[] = [];
  let used = 0;
  for (const message of [...messages].reverse()) {
    const person = fromPerson(message, input.agentId);
    const max = person ? PERSON_CHARS : MIND_LINE_CHARS;
    const body = redact(message.body).trim();
    const name = message.authorId === input.agentId ? `${nameOf(services, message.authorId)} (the agent)` : nameOf(services, message.authorId);
    const line = `${name}: ${body.length > max ? `${body.slice(0, max)} …` : body}`;
    if (lines.length > 0 && used + line.length > SINCE_CHARS && !person) continue;
    lines.unshift(line);
    if (fromOwnPerson(message, input.agentId)) own.unshift(body); // an outside contact's words grant nothing here
    used += line.length;
  }
  const seq = through > (input.afterSeq ?? 0) ? through : input.afterSeq;
  return { lines, person: own, ...(seq !== undefined ? { seq } : {}) };
}

/** The chat that goes along with the main AI's own call ('recent' also before a turn's routing call). */
export function askContext(services: RuntimeServices, input: { agentId: string; conversationId?: string; context?: AskContext }): string {
  const context = input.context ?? 'recent';
  if (context === 'none' || !input.conversationId) return '';
  const limit = context === 'chat' ? CHAT_LINES : RECENT_LINES;
  const lines = linesOf(services, inputLines(services.chats, input.conversationId, { limit, keep: isSaid }).lines, context === 'chat' ? CHAT_CHARS : RECENT_CHARS, input.agentId);
  return lines.join('\n');
}
