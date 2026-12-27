// The voices Live (codex-live, gpt-live) speaks with: the catalog's OpenAI voices (shared/model/voice-catalog.ts) and ChatGPT's "cove",
// the default of an agent with no voice on the plan (tested 07.12.2026), never offered in a list. OpenAI's own API does not know it and
// answers the whole session with 403 "Session access denied", as for any unknown voice (real runs 25.12.2026): there it is Verse.
// The ChatGPT-plan route (codex dialect) speaks only ChatGPT's own voices (real runs 11.12.2026, task 23.1.101): any other name –
// the catalog's API voices too – gets a call that is created (201) but never starts: no media, and its control line answers 404
// after about 6 s. So that route gets the ChatGPT voice of the same tone; the agent's voice stays the catalog's.
// Owns: which voice a Live session opens with for an agent's voice name. Never: opens a session.

import { LIVE_ONLY_VOICES, voiceIds } from '../../../shared/model/voice-catalog.ts';

export { liveVoice } from '../../../shared/model/voice-catalog.ts'; // one rule with the profile, which says who sounds alike

export const LIVE_VOICES = [...LIVE_ONLY_VOICES, ...voiceIds('openai')];
