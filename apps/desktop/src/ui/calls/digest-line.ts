// The line under an agent's face in a call. Alone in its file: the guest page in the browser ships it (apps/website/build.mjs).
// Owns: that wording. Never: reads stores or the clock.

import type { CallAgentState } from '../../shared/model/call-live.ts';

/** The line under a face: on hold (with what it was doing), its Digest line, "working", or "idle". */
export function digestLine(agent: Pick<CallAgentState, 'doing' | 'working' | 'held'>, stopDoing?: string): string {
  if (agent.held) {
    const was = stopDoing ?? agent.doing;
    return was ? `on hold (was: ${was})` : 'on hold';
  }
  if (agent.doing) return agent.doing;
  return agent.working ? 'working' : 'idle';
}
