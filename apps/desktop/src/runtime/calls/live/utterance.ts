// 7-1.4 (batch 7 #422–#428: "Der Bus / war / heute / wieder / ein / bisschen / spät" stood as seven lines): a speech
// recogniser that ends a segment at every short pause sends one sentence as many finals. A final that follows the same
// speaker's line of the same call within UTTERANCE_MS – nothing else written between, that line not ended by . ? ! – is
// the same utterance: its words go onto that line (chats.amendCallLine) instead of a new one.
// Owns: when a call's transcript line goes on. Never: what the hub does with the words (it hears every final as it came).

import type { Message } from '../../../shared/model/chat.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { volumeWord } from '../../../shared/model/volume-word.ts';
import { saidInCall } from '../../person/said.ts';
import { quiet } from '../call-row.ts';

/** Words of one utterance arrive within this of the line before (the audit's came 150–550 ms apart). */
export const UTTERANCE_MS = 2_000;
const ENDED = /[.!?…][)"'»«“”]*$/;

type Heard = Pick<RuntimeServices, 'chats' | 'clock'> & Partial<Pick<RuntimeServices, 'db' | 'myId'>>;
interface Line { authorId: string; meta?: { call?: { id: string; participant: string } } }

/** When a line last got words (createdAt is its first word's): message id → time; only the newest few matter. */
const grown = new Map<string, number>();
const wrote = (id: string, at: number) => { grown.delete(id); grown.set(id, at); if (grown.size > 64) grown.delete(grown.keys().next().value!); };

/** The line `next` goes on, if it is the same utterance: the chat's newest line, same call, same speaker, recent, open. */
export function utteranceOf(last: Message | undefined, next: Line, now: number): Message | undefined {
  const call = next.meta?.call;
  const was = last?.meta?.call;
  if (!last || !call || !was || last.kind !== 'text' || last.state === 'streaming') return undefined;
  if (last.authorId !== next.authorId || was.id !== call.id || was.participant !== call.participant || was.spoken) return undefined;
  if (now - Math.max(last.createdAt, grown.get(last.id) ?? 0) > UTTERANCE_MS || ENDED.test(last.body.trim())) return undefined;
  return last;
}

/**
 * Writes a call's transcript line: onto the utterance it continues, else as a new line (`send`). Returns the line written to.
 * A failing amend writes the new line – no words are lost. `apart`: always a new line (another voice at the same microphone).
 */
export function writeHeard(s: Heard, conversationId: string, row: Line & { body: string; readOn?: string }, send: () => Message, apart = false): Message {
  const line = write(s, conversationId, row, send, apart);
  saidInCall(s, line, row.readOn);
  return line;
}

function write(s: Heard, conversationId: string, row: Line & { body: string }, send: () => Message, apart: boolean): Message {
  const amend = apart ? undefined : s.chats.amendCallLine?.bind(s.chats);
  const last = amend ? quiet(() => s.chats.messages(conversationId, { limit: 1 }).at(-1), undefined) : undefined;
  const now = quiet(() => s.clock.now(), Date.now());
  // "leiser" / "lauter" stands alone: a command, not a word of the sentence before.
  const open = amend && volumeWord(row.body) === 0 && utteranceOf(last, row, now);
  if (open) {
    try { const line = amend(open.id, `${open.body.trimEnd()} ${row.body.trim()}`); wrote(line.id, now); return line; } catch { /* a new line below */ }
  }
  return send();
}
