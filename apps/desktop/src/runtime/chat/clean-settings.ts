// The settings cleaner: undefined keys dropped. A chat carries no model, effort or temperature choice (15.12.2026) –
// the agent's own model (agents.model_policy) or the AI's own pick decides.
// Owns: that rule. Never: writes rows (the chat service persists the conversation).

import type { ConversationSettings } from '../../shared/model/chat.ts';

export function cleanSettings(settings: ConversationSettings): ConversationSettings {
  const out: ConversationSettings = { ...settings };
  for (const key of Object.keys(out) as Array<keyof ConversationSettings>) if (out[key] === undefined) delete out[key];
  return out;
}
