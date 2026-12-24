// An agent of this device and My ID (23.12.2026): in Trust AI mode (Full Autark is on only there), and only in a company whose
// CEO sits at this PC. What it does reaches every company of the person, so on a member's PC the company's agents have no part
// in it, and a company that does not know yet whose PC this is counts as that.
// Owns: what own-screen.ts asks about this company. Never: the check itself, what a step does.

import type { RuntimeServices } from '../contracts.ts';
import { memberHere } from '../numbers/entries.ts';
import { modeOf } from '../security/policy.ts';
import type { AgentRule } from './own-screen.ts';

export const agentRule = (s: RuntimeServices): AgentRule => ({
  trusted: () => modeOf(s.security) === 'trust',
  ceo: () => { try { return s.numbers?.self() !== undefined && !memberHere(s.db); } catch { return false; } },
  name: (agentId) => s.org.get(agentId)?.name,
});

/** Whether the tools of My ID are there at all in this company. */
export function agentsMay(s: RuntimeServices): boolean {
  const rule = agentRule(s);
  return s.myId !== undefined && rule.trusted() && rule.ceo();
}
