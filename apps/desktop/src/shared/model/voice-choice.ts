// The call voice is one plain choice, settings.voice.engine – no Auto (the CEO, 17.12.2026: "Auto always ends up using
// something"). The one rule for its default: while nothing is picked, a ChatGPT (Codex) plan login sets it to ChatGPT; once it
// holds a value – the person's pick by hand, or that default – nothing the app does changes it again, so a local or API voice
// the person chose stays when more engines are added.
// Owns: that rule. Never: writes settings (runtime/calls/voice/wiring.ts does).

import type { VoiceEngineId } from './call-live.ts';

/** The voice setting after the accounts changed: the setting itself when set, else ChatGPT once a ChatGPT plan is there, else none. */
export function stickyVoiceEngine(engine: VoiceEngineId | undefined, accounts: ReadonlyArray<{ provider: string }>): VoiceEngineId | undefined {
  if (engine) return engine;
  return accounts.some((account) => account.provider === 'codex') ? 'codex-live' : undefined;
}
