// The voices Live (codex-live, gpt-live) speaks with: the catalog's OpenAI voices (shared/model/voice-catalog.ts) and "cove", which only
// Live knows – the default of an agent with no voice (tested 07.12.2026), never offered in a list.
// The ChatGPT-plan route (codex dialect) speaks only ChatGPT's own voices (real runs 11.12.2026, task 23.1.101): any other name –
// the catalog's API voices too – gets a call that is created (201) but never starts: no media, and its control line answers 404
// after about 6 s. So that route gets the ChatGPT voice of the same tone; the agent's voice stays the catalog's.
// Owns: which voice a Live session opens with for an agent's voice name. Never: opens a session.

import { speakAs, voiceIds } from '../../../shared/model/voice-catalog.ts';

/** The voice only Live knows, and Live's default. */
export const LIVE_ONLY_VOICES = ['cove'];
export const LIVE_VOICES = [...LIVE_ONLY_VOICES, ...voiceIds('openai')];

/** The ChatGPT voice the ChatGPT-plan route speaks for each Live voice: the same tone (low: male voices, high: female). */
export const CHATGPT_VOICES: Readonly<Record<string, string>> = {
  cove: 'cove', cedar: 'spruce', ash: 'arbor', echo: 'ember', ballad: 'breeze', verse: 'cove',
  marin: 'vale', coral: 'juniper', sage: 'sol', shimmer: 'maple', alloy: 'vale',
};

/** The voice Live knows for the agent's voice name: itself, the voice of its tone when it is another provider's, else the default; on the ChatGPT-plan route (`codex`) ChatGPT's voice of that tone. */
export function liveVoice(name: string | undefined, dialect: 'codex' | 'public' = 'public'): string {
  const voice = speakAs('openai', name, { extra: LIVE_ONLY_VOICES, fallback: LIVE_ONLY_VOICES[0] });
  return dialect === 'codex' ? CHATGPT_VOICES[voice] ?? LIVE_ONLY_VOICES[0] : voice;
}
