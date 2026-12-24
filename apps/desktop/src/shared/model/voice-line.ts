// The one line a call screen shows when a voice fails (phone check 08.12.2026: it read a provider's raw error): what
// happened and which voice runs now – or that none is left. Without a known reason the line never guesses one (8.1.22: a PC
// without internet was told as a missing account); a missing account has its own reason in the offer. A reason is in it only
// when the person can act on it – sign in again, a limit, a refused key, no internet: whoever knows that marks its error with
// PERSON_CAN_ACT. Every other reason stays in the PC log and on the call's record (CallRecord.voiceFailures). The runtime
// and a device's call leg build the line here.
// Owns: these words, each voice's name and that mark. Never: decides which voice runs (runtime/calls/voice/engine-choice.ts).

import type { VoiceEngineId } from './call-live.ts';

/** Each voice's one name: the call screen's badge, the offer labels and the fallback line read it. */
export const VOICE_NAME: Record<VoiceEngineId, string> = { 'codex-live': 'ChatGPT Live', 'gpt-live': 'GPT-Live', 'gpt-realtime': 'GPT Realtime', 'gemini-live': 'Gemini Live' };

/** The service a WebRTC voice connects to, as the person knows it. */
export const VOICE_SERVICE: Partial<Record<VoiceEngineId, string>> = { 'codex-live': 'ChatGPT', 'gpt-live': 'OpenAI' };
/** Why a voice did not connect when its service gave no answer at all. A phone on the call reads it too, so it names the PC. */
export const noWay = (engine: VoiceEngineId): string => `the call's PC can't reach ${VOICE_SERVICE[engine] ?? 'the voice service'}; check its internet connection`;

/** WorkforceError details of a failure whose message is for the person: they can do something about it. */
export const PERSON_CAN_ACT = { act: true } as const;

/** `from` did not connect – or the running live voice 'ended'; `to`: the voice that runs now, if one does; `why`: only a reason the person can act on. */
export function fallbackLine(from: VoiceEngineId | 'ended', to?: VoiceEngineId, why?: string): string {
  const what = from === 'ended' ? 'The live voice ended' : `${VOICE_NAME[from]} didn't connect`;
  // 7-1.2 (company-6 1.1.2 #2/#94: "say clearly it cannot"): with no voice left the line says so in those words – no free voice takes over (Dropped)
  return `${what}${why ? `: ${why.replace(/[.\s]+$/, '')}` : ''}${to ? ` – using ${VOICE_NAME[to]}.` : (from === 'ended' ? '.' : (why ? ' – no voice available.' : ' – no voice available; try again in a moment.'))}`;
}
