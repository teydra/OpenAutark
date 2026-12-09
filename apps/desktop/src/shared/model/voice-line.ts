// The one line a call screen shows when a voice fails (phone check 08.12.2026: it read a provider's raw error): what
// happened and which voice runs now. A reason is in it only when the person can act on it – sign in again, a limit, a
// refused key: whoever knows that marks its error with PERSON_CAN_ACT. Every other reason stays in the PC log and on the
// call's record (CallRecord.voiceFailures). The runtime and a device's call leg build the line here.
// Owns: these words, each voice's name and that mark. Never: decides which voice runs (runtime/calls/voice/engine-choice.ts).

import type { VoiceEngineId } from './call-live.ts';
import { FREE_VOICE_NAME } from './free-voice.ts';

/** Each voice's one name: the call screen's badge, the offer labels and the fallback line read it. */
export const VOICE_NAME: Record<VoiceEngineId, string> = { 'codex-live': 'ChatGPT Live', 'gpt-live': 'GPT-Live', 'gpt-realtime': 'GPT Realtime', 'gemini-live': 'Gemini Live', talker: FREE_VOICE_NAME };

/** The name inside a sentence: "the free voice". */
const inSentence = (id: VoiceEngineId): string => (id === 'talker' ? `the ${VOICE_NAME.talker.toLowerCase()}` : VOICE_NAME[id]);

/** WorkforceError details of a failure whose message is for the person: they can do something about it. */
export const PERSON_CAN_ACT = { act: true } as const;

/** `from` did not connect – or the running live voice 'ended'; `to`: the voice that runs now, if one does; `why`: only a reason the person can act on. */
export function fallbackLine(from: VoiceEngineId | 'ended', to?: VoiceEngineId, why?: string): string {
  const what = from === 'ended' ? 'The live voice ended' : `${inSentence(from)} didn't connect`;
  return `${what}${why ? `: ${why.replace(/[.\s]+$/, '')}` : ''}${to ? ` – using ${inSentence(to)}` : ''}.`;
}
