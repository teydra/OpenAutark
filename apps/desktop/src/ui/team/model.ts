// Pure helpers for the team views: the org tree (managers → reports), agent status lines and pairing of run items
// (tool call ↔ result).
// Owns: these rules (unit-tested in test/unit/ui/team-model.test.ts).
// Never: imports the store, rpc or the DOM – callers pass data in.

import { stoppedNow, type Agent } from '../../shared/model/org.ts';
import type { AgentActivity, RunItem } from '../../shared/model/runs.ts';
import { doingText } from '../chat/live-text.ts';

export interface OrgEntry { agent: Agent; reports: OrgEntry[] }

/**
 * Builds the responsibility tree from `managerId`. Agents whose manager is missing or archived
 * report to the human (roots). Cycles are broken (an agent appears once). Siblings stand by name.
 */
export function buildOrg(agents: readonly Agent[]): OrgEntry[] {
  const active = agents.filter((agent) => !agent.archivedAt);
  const byId = new Map(active.map((agent) => [agent.id, agent]));
  const children = new Map<string, Agent[]>();
  const roots: Agent[] = [];
  for (const agent of active) {
    const manager = agent.managerId && agent.managerId !== agent.id ? byId.get(agent.managerId) : undefined;
    if (!manager) { roots.push(agent); continue; }
    const list = children.get(manager.id);
    if (list) list.push(agent); else children.set(manager.id, [agent]);
  }
  const seen = new Set<string>();
  const sort = (a: OrgEntry, b: OrgEntry) => a.agent.name.localeCompare(b.agent.name);
  const build = (agent: Agent): OrgEntry => {
    seen.add(agent.id);
    const reports = (children.get(agent.id) ?? []).filter((child) => !seen.has(child.id)).map(build).sort(sort);
    return { agent, reports };
  };
  const tree = roots.map(build);
  // Agents only reachable through a cycle (a manages b manages a) become roots too.
  for (const agent of active) if (!seen.has(agent.id)) tree.push(build(agent));
  return tree.sort(sort);
}

/** The one-line status under an agent's name: what its own run does now (live-text.ts doingText), "Working" while only
 *  parts of it run, "Paused" or "Stopped", else its role. */
export function agentStatusLine(agent: Pick<Agent, 'status' | 'role' | 'stoppedAt' | 'goesOnAt'>, own: AgentActivity | undefined, working: boolean): string {
  if (own) return doingText(own);
  if (working) return 'Working';
  if (agent.status === 'paused') return 'Paused';
  if (stoppedNow(agent)) return 'Stopped';
  return agent.role;
}

export type RunEntry =
  | { kind: 'tool'; call: RunItem; result?: RunItem }
  | { kind: 'item'; item: RunItem };

/** Run items in order, each tool call joined with its result (by data.callId). */
export function runEntries(items: readonly RunItem[]): RunEntry[] {
  const sorted = items.slice().sort((a, b) => a.seq - b.seq);
  const results = new Map<string, RunItem>();
  for (const item of sorted) {
    const callId = item.data.callId;
    if (item.kind === 'tool_result' && typeof callId === 'string') results.set(callId, item);
  }
  const used = new Set<string>();
  const out: RunEntry[] = [];
  for (const item of sorted) {
    const callId = typeof item.data.callId === 'string' ? item.data.callId : undefined;
    if (item.kind === 'tool_call') {
      const result = callId ? results.get(callId) : undefined;
      if (result) used.add(result.id);
      out.push({ kind: 'tool', call: item, result });
    } else if (item.kind === 'tool_result' && used.has(item.id)) {
      continue;
    } else {
      out.push({ kind: 'item', item });
    }
  }
  return out;
}

/** Short, safe preview of arbitrary JSON-ish data (already truncated by the runtime). */
export function previewData(value: unknown, max = 2000): string {
  if (value === undefined || value === null) return '';
  let text: string;
  if (typeof value === 'string') text = value;
  else {
    try { text = JSON.stringify(value, null, 2); } catch { text = String(value); }
  }
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
