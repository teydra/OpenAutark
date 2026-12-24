// The agent a tool's argument names: by id, or by its whole name in any case.
// Owns: agentByRef, managerRef, severalNamed and noAgent (agents.update, agents.archive, agents.create, agents.log). An active
// agent goes before an archived one of the same name, and an archived one that worked before one that left no trace. Two active
// ones of one name exist: each PC guards only the names it knows, so two PCs can both hire a Nora before they sync. Then nobody
// is meant and the refusal lists the ids. Never: takes part of a name – these tools change or archive whom they find, so a near
// guess is refused (chat.open guesses: chat-joins.ts namedOne).

import type { Agent } from '../../../shared/model/org.ts';
import { isHumanActor } from '../../../shared/model/people.ts';
import type { ToolContext } from '../types.ts';
import { clip } from './util.ts';

/** Everyone `ref` fits; absent, "me" or "self": the caller. An empty one names nobody: it must not archive the caller. */
function agentsNamed(ctx: ToolContext, ref: string | undefined): Agent[] {
  const org = ctx.services.org;
  const wanted = ref?.trim() ?? 'me';
  if (!wanted) return [];
  if (/^(?:me|self)$/i.test(wanted)) return [org.get(ctx.agent.id) ?? ctx.agent];
  const byId = org.get(wanted);
  if (byId) return [byId];
  const name = wanted.toLocaleLowerCase();
  const named = (agent: Agent) => agent.name.toLocaleLowerCase() === name;
  for (const which of [{}, { includeArchived: true }, { includeArchived: true, untouched: true }]) {
    const found = org.list(which).filter(named);
    if (found.length) return found;
  }
  return [];
}

/** The one agent `ref` names; undefined when nobody or more than one fits (noAgent says which). */
export function agentByRef(ctx: ToolContext, ref: string | undefined): Agent | undefined {
  const found = agentsNamed(ctx, ref);
  return found.length === 1 ? found[0] : undefined;
}

/** A `manager` argument as an id: an agent by id or name; "" (the person) and a person's id stay, OrgService checks them. */
export function managerRef(ctx: ToolContext, ref: string): string {
  const wanted = ref.trim();
  return isHumanActor(wanted) ? wanted : wanted && (agentByRef(ctx, wanted)?.id ?? ref);
}

/** Why `ref` is not clear: more than one agent has this name. */
export function severalNamed(ctx: ToolContext, ref: string | undefined): string | undefined {
  const found = agentsNamed(ctx, ref);
  return found.length > 1 ? `"${clip(ref!.trim(), 80)}" fits ${found.slice(0, 5).map((agent) => `${agent.name} (${agent.id})`).join(', ')}: name one by id.` : undefined;
}

export function noAgent(ctx: ToolContext, ref: string | undefined): string {
  return severalNamed(ctx, ref) ?? `No agent has the id or name "${clip(ref ?? '', 80)}". agents.list shows them all.`;
}
