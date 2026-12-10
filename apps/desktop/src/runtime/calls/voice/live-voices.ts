// The voices Live (codex-live, gpt-live) speaks with: the catalog's OpenAI voices (shared/model/voice-catalog.ts) and "cove", which only
// Live knows – the default of an agent with no voice (tested 07.12.2026), never offered in a list.
// Owns: which voice a Live session opens with for an agent's voice name. Never: opens a session.

import { speakAs, voiceIds } from '../../../shared/model/voice-catalog.ts';

/** The voice only Live knows, and Live's default. */
export const LIVE_ONLY_VOICES = ['cove'];
export const LIVE_VOICES = [...LIVE_ONLY_VOICES, ...voiceIds('openai')];

/** The voice Live knows for the agent's voice name: itself, the voice of its tone when it is another provider's, else the default. */
export function liveVoice(name: string | undefined): string {
  return speakAs('openai', name, { extra: LIVE_ONLY_VOICES, fallback: LIVE_ONLY_VOICES[0] });
}
