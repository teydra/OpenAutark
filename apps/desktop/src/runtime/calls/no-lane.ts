// The program's own line in a call that no model can answer (KI-Runde 17.11.2026: the one call of company-2 ended in
// silence): when the call voice's ask finds no lane at all (the router has no model that can run now – 'unavailable'),
// the call hears that at once – in words true on every PC (07.12.2026, 1.4.7679: the agent may still answer from its home PC,
// as Emil did; 'No model can answer' was wrong there). It is a line of the call (shared/model/call.ts callLine), never the chat's: the device reads a system line of its own
// call aloud (shared/voice/conversation.ts), in the profile's language (German or English). It goes out without delivery,
// so it wakes nobody, and it is said once per call – every further line that finds no lane adds nothing. The person's
// line still goes to the agent's delivery (talker.ts), so the answer follows once a model is free.
// The same way carries the program's other lines of a call – a call voice slow to its first word, and one whose answer was
// cut or failed (23.1.105, 11.12.2026; talker.ts) – and the notes on the call card (voice-calls.ts).
// Owns: when a failure means "no lane", the program's call lines and notes, and how it speaks in a call and notes on its card. Never:
// speaks as an agent, wakes anyone, or retries.

import { WorkforceError } from '../../shared/errors.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import type { RuntimeServices } from '../contracts.ts';
import { FREE_VOICE_NAME } from '../../shared/model/free-voice.ts';

export const NO_LANE_LINE = {
  en: 'One moment, please – the answer is coming.',
  de: 'Einen Moment bitte – die Antwort kommt.',
} as const;
/** A call voice whose model has written nothing by its slow mark: the ask waits on, and the call hears this once per ask. */
export const SLOW_LINE = { en: 'This is taking a little longer – one moment, please.', de: 'Das dauert gerade etwas länger – einen Moment bitte.' } as const;
/** A call voice's ask cut at its limit or failed: the person's line goes on to the agent, who answers in the chat. */
export const LATE_LINE = { en: 'The answer will come in the chat.', de: 'Die Antwort kommt im Chat.' } as const;
const seconds = (ms: number): number => Math.max(1, Math.round(ms / 1000));
export const slowNote = (ms: number): string => `${FREE_VOICE_NAME}: its model has said nothing for ${seconds(ms)} s – still waiting.`;
/** The voice's model runs on this PC (a local fallback): answers can be slow – the card says it once per call. */
export const localNote = (model: string): string => `${FREE_VOICE_NAME}: answers with a local model (${model}) on this PC – can be slow.`;
/** `ms`: the ask was cut at that limit; none: its model stopped with an error. */
export const lateNote = (ms?: number): string => `${FREE_VOICE_NAME}: its model ${ms ? `gave no answer in ${seconds(ms)} s` : 'stopped with an error'} – the agent answers in the chat.`;

/** The failure says that no model can run now (the router found none), not that one answer went wrong. */
export function noLane(error: unknown): boolean {
  return error instanceof WorkforceError && error.code === 'unavailable';
}

/** The rows of the call looked at to see whether it has already heard the line. */
const ROWS = 40;

/** The line in the call `callId` of the chat, read aloud by the device – once per call, delivered to nobody (never throws). */
export function sayNoLane(s: Pick<RuntimeServices, 'chats' | 'settings' | 'log'>, conversationId: string, callId: string | undefined): void {
  sayInCall(s, conversationId, callId, NO_LANE_LINE, true);
}

/** The program's line `words` in the call, in the profile's language, read aloud by the device and delivered to nobody; `once`: not when this call already heard it (never throws). */
export function sayInCall(s: Pick<RuntimeServices, 'chats' | 'settings' | 'log'>, conversationId: string, callId: string | undefined, words: { en: string; de: string }, once = false): void {
  if (!callId) return;
  let language = '';
  try { language = s.settings.get().profile?.language?.trim().toLowerCase() ?? ''; } catch { language = ''; }
  const body = language.startsWith('de') ? words.de : words.en;
  let said = false;
  if (once) try { said = s.chats.messages(conversationId, { limit: ROWS }).some((row) => row.authorKind === 'system' && row.kind === 'text' && row.meta.call?.id === callId && row.body === body); } catch { said = false; }
  if (said) return; // this call has heard it: a further line that finds no lane says nothing more
  try {
    s.chats.send({ conversationId, body, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { call: { id: callId, participant: 'system', name: 'Autark' } }, deliver: false });
  } catch (error) {
    s.log.warn('program call line not stored', { conversationId, error: String(error) });
  }
}

/** One short English line on the call's card about its voice (as shared/model/voice-line.ts), from the voice's agent when one is named (never throws). */
export function noteOnCard(s: Pick<RuntimeServices, 'chats'>, at: { conversationId: string; callId?: string; agentId?: string }, text: string): void {
  try { s.chats.status(at.conversationId, { type: 'note', text, ...(at.callId ? { details: { callId: at.callId } } : {}) }, at.agentId ? { authorId: at.agentId } : {}); } catch { /* the chat is gone */ }
}

/** The program's line `words` in the call and its `note` on the card, at the call's place `at` (never throws). */
export function tellCall(s: Pick<RuntimeServices, 'chats' | 'settings' | 'log'>, at: { conversationId: string; callId: string; agentId: string }, words: { en: string; de: string }, note: string): void {
  sayInCall(s, at.conversationId, at.callId, words);
  noteOnCard(s, at, note);
  try { s.log.info('call voice line', { callId: at.callId, note }); } catch { /* log only */ }
}
