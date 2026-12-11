// The program's own line in a call that no model can answer (KI-Runde 17.11.2026: the one call of company-2 ended in
// silence): when the call voice's ask finds no lane at all (the router has no model that can run now – 'unavailable'),
// the call hears that at once – in words true on every PC (07.12.2026, 1.4.7679: the agent may still answer from its home PC,
// as Emil did; 'No model can answer' was wrong there). It is a line of the call (shared/model/call.ts callLine), never the chat's: the device reads a system line of its own
// call aloud (shared/voice/conversation.ts), in the profile's language (German or English). It goes out without delivery,
// so it wakes nobody, and it is said once per call – every further line that finds no lane adds nothing. The person's
// line still goes to the agent's delivery (talker.ts), so the answer follows once a model is free.
// The same way carries the program's other lines of a call (slow-voice.ts) and the notes on the call card (voice-calls.ts).
// Owns: when a failure means "no lane", that line, and how the program speaks in a call and notes on its card. Never:
// speaks as an agent, wakes anyone, or retries.

import { WorkforceError } from '../../shared/errors.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import type { RuntimeServices } from '../contracts.ts';

export const NO_LANE_LINE = {
  en: 'One moment, please – the answer is coming.',
  de: 'Einen Moment bitte – die Antwort kommt.',
} as const;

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
