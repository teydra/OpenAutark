// A call voice slow to its first word (0.3.52 on a local model under load, 11.12.2026: every line was cut at 12 s before
// its first word, and the call stayed silent – no word, no note). An ask whose model has written nothing by its slow mark
// keeps waiting, and the call hears one calm line of the program while the card says why; only at its limit is the ask
// given up – the call hears that the answer comes in the chat, the card says why, and the person's line goes on to the
// agent (talker.ts) as before. An ask that a newer line replaced, or whose call ended, hears nothing of it.
// Owns: these two moments, their words and their card notes. Never: the ask itself, who answers, or a retry.

import type { RuntimeServices } from '../contracts.ts';
import { FREE_VOICE_NAME } from '../../shared/model/free-voice.ts';
import { noteOnCard, sayInCall } from './no-lane.ts';

export const SLOW_LINE = { en: 'This is taking a little longer – one moment, please.', de: 'Das dauert gerade etwas länger – einen Moment bitte.' } as const;
export const LATE_LINE = { en: 'The answer is taking too long here – it will come in the chat.', de: 'Die Antwort braucht hier zu lange – sie kommt im Chat.' } as const;

const seconds = (ms: number): number => Math.max(1, Math.round(ms / 1000));
export const slowNote = (ms: number): string => `${FREE_VOICE_NAME}: its model has said nothing for ${seconds(ms)} s – still waiting.`;
export const lateNote = (ms: number): string => `${FREE_VOICE_NAME}: its model gave no answer in ${seconds(ms)} s – the agent answers in the chat.`;

/**
 * Watches one ask of the call voice at `at`: `idle()` is true while the ask has written nothing and is still the call's
 * running one. At `slowMs` an idle ask makes the call hear SLOW_LINE and notes why on the card; at `limitMs` an idle ask
 * makes it hear LATE_LINE with its note, and the ask is stopped (`stop`) either way. The returned function ends the watch.
 */
export function watchSlow(
  s: Pick<RuntimeServices, 'chats' | 'settings' | 'log'>,
  at: { conversationId: string; callId: string; agentId: string },
  ms: { slowMs: number; limitMs: number },
  idle: () => boolean,
  stop: () => void,
): () => void {
  const tell = (words: { en: string; de: string }, note: string, after: number): void => {
    if (!idle()) return;
    sayInCall(s, at.conversationId, at.callId, words);
    noteOnCard(s, at, note);
    try { s.log.info('call voice slow', { callId: at.callId, ms: after }); } catch { /* log only */ }
  };
  const slow = setTimeout(() => tell(SLOW_LINE, slowNote(ms.slowMs), ms.slowMs), ms.slowMs);
  const limit = setTimeout(() => { tell(LATE_LINE, lateNote(ms.limitMs), ms.limitMs); stop(); }, ms.limitMs);
  return () => { clearTimeout(slow); clearTimeout(limit); };
}
