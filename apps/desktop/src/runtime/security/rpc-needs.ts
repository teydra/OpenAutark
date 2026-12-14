// What an RPC method needs from an owner session that is not the person – an agent's own `wf` (owner scope with its id)
// or anything that read <data>/runtime.json (owner scope without `person`). Every method declares it where it is
// registered (rpc/table.ts add); security/rpc-guard.ts reads the declaration. The kinds:
// - 'open': reads and the team's own work (chats, tasks, to-dos, knowledge …);
// - a switch: a method that changes something passes the switch a tool call of its kind passes (settings, agents, skills,
//   modes … → setup, secrets/accounts/apps → accounts, bridges/feedback → message, browser → web, …);
// - 'person': the person's own step in every mode – the security setup, its answers and the links that mint a device or
//   person token; 'person-secure': the person's own step in Secure mode – what hands out power (the secrets' values, a
//   linked PC, a restore of old data) –, an agent's `wf` in Trust AI mode as any other call;
// - a function: a need that depends on the call – a file method's path (filePath), chats.export into a folder
//   (exportNeed), a change of my own agent (ownAgent), a company's removal (crossCompany), the security part of
//   settings.update (settingsNeed).
// Owns: the vocabulary and resolveNeed. Never: decides open/ask (policy.ts), asks or refuses (rpc-guard.ts).

import type { SecuritySwitch } from '../../shared/model/security-settings.ts';

/** A declared need, resolved for one call. */
export type MethodNeed =
  | { kind: 'person'; always?: true }
  | { kind: 'open' }
  | { kind: 'switch'; capability: SecuritySwitch; path?: string };

/** What a method declares (see the file header). `agentId`: the calling agent, when the session names one. */
export type RpcNeed = 'open' | 'person' | 'person-secure' | SecuritySwitch | ((params: Record<string, unknown>, agentId?: string) => MethodNeed);

const OPEN: MethodNeed = { kind: 'open' };

/** One call's need from its method's declaration. */
export function resolveNeed(need: RpcNeed, params: Record<string, unknown>, agentId?: string): MethodNeed {
  if (typeof need === 'function') return need(params, agentId);
  if (need === 'open') return OPEN;
  if (need === 'person') return { kind: 'person', always: true };
  if (need === 'person-secure') return { kind: 'person' };
  return { kind: 'switch', capability: need };
}

/** A method on a path of this PC (or of the linked PC in `device`, which gates it once more): reading or changing that path. */
export const filePath = (capability: 'read' | 'write'): RpcNeed => (params) => ({ kind: 'switch', capability, ...(typeof params.path === 'string' ? { path: params.path } : {}) });

/** chats.export: into a folder it names, the write switch for that folder; else the company's own exports folder. */
export const exportNeed: RpcNeed = (params) => (typeof params.dir === 'string' ? { kind: 'switch', capability: 'write', path: params.dir } : OPEN);

/** A method on one agent: open when it is the calling agent itself (its own instructions, home), else `other`. */
export const ownAgent = (other: SecuritySwitch): RpcNeed => (params, agentId) => (agentId && (params.id ?? params.agentId) === agentId ? OPEN : { kind: 'switch', capability: other });

/**
 * What another company's main calls here with this company's runtime.json token (no agent name): the removal the person
 * started there – open. From an agent's own `wf` (named) it is this company's setup.
 */
export const crossCompany: RpcNeed = (_params, agentId) => (agentId ? { kind: 'switch', capability: 'setup' } : OPEN);

/** Security and the local calendar polling opt-in belong to the person in every mode. */
export const settingsNeed: RpcNeed = (params) => {
  const calendar = params.calendar;
  if (Object.hasOwn(params, 'security') || (calendar && typeof calendar === 'object' && Object.hasOwn(calendar, 'rangeSync'))) return { kind: 'person', always: true };
  return { kind: 'switch', capability: 'setup' };
};
