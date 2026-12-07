// Whose personal assistant an agent is (B-041), as a pure rule over the agent list – the runtime's personalAssistant
// (day/assistant.ts) asks it first. The member's assistant is the active agent hired as an assistant (agent-kind.ts
// isAssistant) that reports to them directly (as both assistant templates do – `reportsTo: human`): one placed under
// another agent is that lead's staff, whatever it was hired from (07.12.2026: such an agent silently got every task the
// person typed). The oldest when there are several.
// Owns: that rule. Never: the runtime's fallback for the owner without an assistant (a manager – day/assistant.ts), reads
// a store or the org.

import { isAssistant } from './agent-kind.ts';
import type { Agent } from './org.ts';
import { byId, depthOf, memberOf } from './org-chain.ts';

type Staff = Pick<Agent, 'id' | 'managerId' | 'archivedAt' | 'createdAt' | 'template' | 'mode'>;

/** The assistant of `ownerId` ('human' or a per_… id) among `agents` (archived ones may be in it; they never count), or none. */
export function ownAssistant<A extends Staff>(agents: readonly A[], ownerId: string): A | undefined {
  const map = byId(agents);
  return agents
    .filter((agent) => agent.archivedAt === undefined && isAssistant(agent) && depthOf(map, agent) === 0 && memberOf(map, agent) === ownerId)
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))[0];
}
