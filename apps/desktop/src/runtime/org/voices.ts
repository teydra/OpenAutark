// The voices this company's calls can speak, each with who has it now (3.4.24). One list for the app's RPC
// agents.voices (rpc/handlers/org-voice.ts) and the agents' tool of the same name (tools/builtin/agents.ts).
// Owns: that list. Never: sets a voice (agents.update does).

import { offeredVoices, voiceOn } from '../../shared/model/voice-catalog.ts';
import type { RuntimeServices } from '../contracts.ts';

export function voiceList(services: RuntimeServices) {
  const agents = services.org.list();
  return offeredVoices(services.accounts.list()).map((entry) => ({
    id: entry.id, label: entry.label, tone: entry.tone, provider: entry.provider,
    takenBy: agents.filter((agent) => voiceOn(entry.provider, agent.voice?.name) === entry.id).map((agent) => agent.name),
  }));
}
