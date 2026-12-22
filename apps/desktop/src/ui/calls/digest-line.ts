// The line under an agent's face in a call. Alone in its file: the guest page in the browser ships it (apps/website/build.mjs).
// Owns: that wording. Never: reads stores or the clock.

import type { CallAgentState } from '../../shared/model/call-live.ts';

/** The line under a face: its Digest line, "working", or "idle". */
export function digestLine(agent: Pick<CallAgentState, 'doing' | 'working'>): string {
  if (agent.doing) return agent.doing;
  return agent.working ? 'working' : 'idle';
}
