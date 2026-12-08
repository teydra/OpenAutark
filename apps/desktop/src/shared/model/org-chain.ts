// Where an agent stands in the chain of command, as pure reads over the agent list: whom it works for (memberOf) and how
// many agents lead it (depthOf). One walk for every rule that ranks by level – the person's manager, the personal
// assistant, who takes work over, a chat's lead.
// Owns: those two walks. Never: reads a store or the org.

import { HUMAN_ID } from '../ids.ts';
import type { Agent } from './org.ts';
import { isHumanActor } from './people.ts';

type Chained = Pick<Agent, 'id' | 'managerId' | 'archivedAt'>;

export const byId = <A extends Chained>(agents: readonly A[]): ReadonlyMap<string, A> => new Map(agents.map((agent) => [agent.id, agent]));

/** The member `agent` works for: the first person up its chain ('human' at the top; `map` holds archived agents too). */
export function memberOf(map: ReadonlyMap<string, Chained>, agent: Chained): string {
  let current: Chained | undefined = agent;
  for (let hops = 0; current && hops < 20; hops++) {
    const boss = current.managerId;
    if (!boss) return HUMAN_ID;
    if (isHumanActor(boss)) return boss; // a person, 'human' or the CEO's 'owner' alias on an employee's PC (Einfach-Runde 2 point 2)
    current = map.get(boss);
  }
  return HUMAN_ID;
}

/** How many active agents stand above `agent` (a person, an archived or a missing manager ends the chain, as OrgService.managers). */
export function depthOf(map: ReadonlyMap<string, Chained>, agent: Chained): number {
  const seen = new Set([agent.id]);
  let depth = 0;
  let current: Chained | undefined = agent;
  while (current?.managerId && !seen.has(current.managerId)) {
    seen.add(current.managerId);
    const boss = map.get(current.managerId);
    if (!boss || boss.archivedAt !== undefined) break;
    depth++;
    current = boss;
  }
  return depth;
}
