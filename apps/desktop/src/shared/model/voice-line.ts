// The one line a call screen shows when a voice fails (phone check 08.12.2026: it read a provider's raw error): what
// happened and which voice runs now – or, with none left, one plain line to connect an account. A reason is in it only
// when the person can act on it – sign in again, a limit, a refused key: whoever knows that marks its error with
// PERSON_CAN_ACT. Every other reason stays in the PC log and on the call's record (CallRecord.voiceFailures). The runtime
// and a device's call leg build the line here.
// Owns: these words, each voice's name and that mark. Never: decides which voice runs (runtime/calls/voice/engine-choice.ts).

import type { VoiceEngineId } from './call-live.ts';

/** Each voice's one name: the call screen's badge, the offer labels and the fallback line read it. */
export const VOICE_NAME: Record<VoiceEngineId, string> = { 'codex-live': 'ChatGPT Live', 'gpt-live': 'GPT-Live', 'gpt-realtime': 'GPT Realtime', 'gemini-live': 'Gemini Live' };

/** WorkforceError details of a failure whose message is for the person: they can do something about it. */
export const PERSON_CAN_ACT = { act: true } as const;

/** `from` did not connect – or the running live voice 'ended'; `to`: the voice that runs now, if one does (else: connect an account); `why`: only a reason the person can act on. */
export function fallbackLine(from: VoiceEngineId | 'ended', to?: VoiceEngineId, why?: string): string {
  const what = from === 'ended' ? 'The live voice ended' : `${VOICE_NAME[from]} didn't connect`;
  // 7-1.2 (company-6 1.1.2 #2/#94: "say clearly it cannot"): with no voice left the line says so in those words – no free voice takes over (Dropped)
  return `${what}${why ? `: ${why.replace(/[.\s]+$/, '')}` : ''}${to ? ` – using ${VOICE_NAME[to]}.` : (from === 'ended' ? '.' : ' – no voice available; connect an account to call.')}`;
}
