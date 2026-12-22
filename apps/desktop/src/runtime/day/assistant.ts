// The member's personal assistant (B-041): shared/model/assistant.ts ownAssistant – the agent hired as an assistant that
// reports to them directly –, else, for the owner, their personal manager (one of the private space first), else none.
// It plans their day (the time on a to-do of theirs – tools/builtin/tasks-util.ts), hears of their new mail
// (apps/mail-wake.ts) and leads the room of a to-do that names no agent (tasks/thread.ts). No task goes to it by itself:
// a line that names nobody is the router's (tasks/give.ts).
// Owns: who the assistant is. Never: writes or places a task, or picks a colleague's agent for the owner.

import { HUMAN_ID } from '../../shared/ids.ts';
import { DOUBLE_TEMPLATE, isManager } from '../../shared/model/agent-kind.ts';
import { ownAssistant } from '../../shared/model/assistant.ts';
import { byId, memberOf } from '../../shared/model/org-chain.ts';
import { managerAgent } from '../../shared/text/manager-chat.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { RuntimeServices } from '../contracts.ts';

/** The assistant of `ownerId` ('human' or a per_… id) – shared/model/assistant.ts ownAssistant –, else (the owner) the manager below, or none. */
export function personalAssistant(s: Pick<RuntimeServices, 'org'>, ownerId: string): Agent | undefined {
  let all: Agent[];
  try { all = s.org.list({ includeArchived: true }); } catch { return undefined; }
  const own = ownAssistant(all, ownerId);
  if (own) return own;
  if (ownerId !== HUMAN_ID) return undefined; // a colleague's own space comes later (contract §7)
  const active = all.filter((agent) => agent.archivedAt === undefined);
  let privateSpace: string | undefined;
  try {
    privateSpace = s.org.spaces().filter((space) => space.kind === 'private' && space.archivedAt === undefined)
      .sort((a, b) => a.sort - b.sort || a.createdAt - b.createdAt)[0]?.id;
  } catch { privateSpace = undefined; }
  // A manager of the private space first, else the person's personal manager – one of the owner's own, never a colleague's,
  // and never a double, which a helper of its own makes a manager too: it answers only what it was given.
  const map = byId(all);
  const mine = active.filter((agent) => memberOf(map, agent) === HUMAN_ID && agent.template !== DOUBLE_TEMPLATE && isManager(agent, active));
  return managerAgent(mine.filter((agent) => privateSpace !== undefined && agent.spaceId === privateSpace)) ?? managerAgent(mine);
}
