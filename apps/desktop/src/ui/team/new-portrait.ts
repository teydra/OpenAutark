// "Make a new portrait" (3.4.24, faces & voices): the person asks the agent for a fresh face. The agent makes it in its own run
// with the agent-portrait skill – a task for it, one per click (the stable one-time key belongs to the agent's own first task,
// runtime/org/own-face.ts). Owns: that task's words and key. Never: draws, saves an avatar or looks at the agent's picture.

import type { Agent } from '../../shared/model/org.ts';

/** The task the person gives the agent: a new look line and portrait; a photo the person chose stays until they change it. */
export function newPortraitTask(agent: Pick<Agent, 'id' | 'name'>, now: number): { to: string; title: string; notes: string; clientId: string } {
  return {
    to: agent.id,
    title: 'Make a new portrait',
    notes: 'The person asked for a new portrait. I follow the skill agent-portrait: fresh seeds, a new look line (agents.update look), a new portrait as my avatar. '
      + 'If agents.update says a photo the person chose stays, I say so in this task and leave it: they can pick Initials in Settings first.',
    clientId: `new-portrait:${agent.id}:${now}`,
  };
}
