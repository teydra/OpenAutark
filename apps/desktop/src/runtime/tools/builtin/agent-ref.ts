// The agent a tool's argument names: by id, or by its whole name in any case.
// Owns: agentByRef, managerRef and noAgent (agents.update, agents.archive, agents.create, agents.log). An active agent goes
// before an archived one of the same name. Never: takes part of a name – these tools change or archive whom they find, so a
// near guess is refused (chat.open is the one that guesses: chat-joins.ts namedOne).

import type { Agent } from '../../../shared/model/org.ts';
import type { ToolContext } from '../types.ts';
import { clip } from './util.ts';

/** The agent `ref` names; absent, "me" or "self": the caller. An empty one names nobody: it must not archive the caller. */
export function agentByRef(ctx: ToolContext, ref: string | undefined): Agent | undefined {
  const org = ctx.services.org;
  const wanted = ref?.trim() ?? 'me';
  if (!wanted) return undefined;
  if (/^(?:me|self)$/i.test(wanted)) return org.get(ctx.agent.id) ?? ctx.agent;
  const name = wanted.toLocaleLowerCase();
  const named = (agent: Agent) => agent.name.toLocaleLowerCase() === name;
  return org.get(wanted) ?? org.list().find(named) ?? org.list({ includeArchived: true }).find(named);
}

/** A `manager` argument as an id: an agent by id or name; "" (the person) and a person's id stay, OrgService checks them. */
export function managerRef(ctx: ToolContext, ref: string): string {
  return ref.trim() ? agentByRef(ctx, ref)?.id ?? ref : '';
}

export function noAgent(ref: string | undefined): string {
  return `No agent has the id or name "${clip(ref ?? '', 80)}". agents.list shows them all.`;
}
