// The voices Live (codex-live, gpt-live) speaks with: the catalog's OpenAI voices (shared/model/voice-catalog.ts) and ChatGPT's "cove",
// the default of an agent with no voice on the plan (tested 07.12.2026), never offered in a list. OpenAI's own API does not know it and
// answers the whole session with 403 "Session access denied", as for any unknown voice (real runs 25.12.2026): there it is Verse.
// The ChatGPT-plan route (codex dialect) speaks only ChatGPT's own voices (real runs 11.12.2026, task 23.1.101): any other name –
// the catalog's API voices too – gets a call that is created (201) but never starts: no media, and its control line answers 404
// after about 6 s. So that route gets the ChatGPT voice of the same tone; the agent's voice stays the catalog's.
// Owns: which voice a Live session opens with for an agent's voice name. Never: opens a session.

import { CHATGPT_VOICES, LIVE_ONLY_VOICES, speakAs, voiceIds } from '../../../shared/model/voice-catalog.ts';

export const LIVE_VOICES = [...LIVE_ONLY_VOICES, ...voiceIds('openai')];
/** On an API key: the voice that is Cove on the plan (CHATGPT_VOICES), so an agent keeps its tone when its call moves there. */
const COVE_ON_A_KEY = 'verse';

/** The voice Live knows for the agent's voice name: itself, the voice of its tone when it is another provider's, else the default – on the ChatGPT-plan route (`codex`) ChatGPT's voice of that tone, on an API key only voices OpenAI's API knows. */
export function liveVoice(name: string | undefined, dialect: 'codex' | 'public' = 'public'): string {
  const voice = speakAs('openai', name, { extra: LIVE_ONLY_VOICES, fallback: LIVE_ONLY_VOICES[0] });
  if (dialect === 'codex') return CHATGPT_VOICES[voice] ?? LIVE_ONLY_VOICES[0];
  return LIVE_ONLY_VOICES.includes(voice) ? COVE_ON_A_KEY : voice;
}
