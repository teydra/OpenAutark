// The voices Live (codex-live, gpt-live) speaks with: the catalog's OpenAI voices (shared/model/voice-catalog.ts) and "cove", which only
// Live knows – the default of an agent with no voice (tested 07.12.2026), never offered in a list.
// Owns: which voice a Live session opens with for an agent's voice name. Never: opens a session.

import { voiceIds, voiceOn } from '../../../shared/model/voice-catalog.ts';

export const LIVE_VOICES = ['cove', ...voiceIds('openai')];

/** The voice Live knows for the agent's voice name: itself, the voice of its tone when it is another provider's, else the default. */
export function liveVoice(name: string | undefined): string {
  const known = name?.trim().toLowerCase();
  return known && LIVE_VOICES.includes(known) ? known : voiceOn('openai', name) ?? LIVE_VOICES[0];
}
