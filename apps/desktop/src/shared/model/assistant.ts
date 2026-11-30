// Whose personal assistant an agent is (B-041), as a pure rule over the agent list – the runtime's personalAssistant
// (day/assistant.ts) asks it first, and the Tasks page names the default receiver of its one field with it (rebuild tasks
// P5: a typed job goes to the person's assistant unless the chip says otherwise). An agent works for the first person up
// its chain of command ('human' – the owner – at the top, or a colleague's per_… id); the member's assistant is the active
// agent hired as an assistant (agent-kind.ts isAssistant) that works for them – the shallowest, then the oldest.
// Owns: that rule. Never: the runtime's fallback for the owner without an assistant (a manager – day/assistant.ts), reads
// a store or the org.

import { HUMAN_ID } from '../ids.ts';
import { isAssistant } from './agent-kind.ts';
import type { Agent } from './org.ts';
import { isHumanActor } from './people.ts';

type Staff = Pick<Agent, 'id' | 'managerId' | 'archivedAt' | 'createdAt' | 'template' | 'mode'>;

/** The member `agent` works for: the first person up its chain ('human' at the top; `byId` holds archived agents too). */
export function memberOf(byId: ReadonlyMap<string, Staff>, agent: Staff): string {
  let current: Staff | undefined = agent;
  for (let hops = 0; current && hops < 20; hops++) {
    const boss = current.managerId;
    if (!boss) return HUMAN_ID;
    if (isHumanActor(boss)) return boss; // a person, 'human' or the CEO's 'owner' alias on an employee's PC (Einfach-Runde 2 point 2)
    current = byId.get(boss);
  }
  return HUMAN_ID;
}

/** How many active managers stand above `agent` (an archived or missing one ends the chain, as OrgService.managers). */
function depthOf(byId: ReadonlyMap<string, Staff>, agent: Staff): number {
  const seen = new Set([agent.id]);
  let depth = 0;
  let current: Staff | undefined = agent;
  while (current?.managerId && !seen.has(current.managerId)) {
    seen.add(current.managerId);
    const boss = byId.get(current.managerId);
    if (!boss || boss.archivedAt !== undefined) break;
    depth++;
    current = boss;
  }
  return depth;
}

/** The assistant of `ownerId` ('human' or a per_… id) among `agents` (archived ones may be in it; they never count), or none. */
export function ownAssistant<A extends Staff>(agents: readonly A[], ownerId: string): A | undefined {
  const byId = new Map<string, Staff>(agents.map((agent) => [agent.id, agent]));
  return agents
    .filter((agent) => agent.archivedAt === undefined && isAssistant(agent) && memberOf(byId, agent) === ownerId)
    .sort((a, b) => depthOf(byId, a) - depthOf(byId, b) || a.createdAt - b.createdAt || a.id.localeCompare(b.id))[0];
}
