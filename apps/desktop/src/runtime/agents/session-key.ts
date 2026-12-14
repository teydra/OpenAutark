// The tools a turn offers, and the key of the standing text a session started with. Claude Code and Codex replay a
// session's first system prompt on every resume, so a change to the agent's own standing text or mode starts it fresh
// (session-choice.ts); everything else in the prompt reaches it with the next fresh start.
// Owns: the offer (native dynamic tools and the MCP hub's list) and the key. Never: reads or writes session rows.

import { createHash } from 'node:crypto';
import type { RuntimeServices } from '../contracts.ts';
import type { EngineCaps } from '../engines/types.ts';
import type { ToolSpec } from '../tools/types.ts';
import type { TurnPlan } from './turn-types.ts';
import { engineOffer } from '../tools/learned.ts'; // B-049 F4

/** The prompt sections whose change starts a session fresh. */
const OWN_SECTIONS = new Set(['system-md', 'mode']);

export interface ToolOffer {
  /** Passed to engine.run as dynamic tools (engines with caps.dynamicTools). */
  native: ToolSpec[];
  /** The tool names the MCP hub serves this turn (its lease, mcp/hub.ts). */
  hub: string[];
  /** Every tool name the engine is offered (native and via the MCP hub), sorted and unique. */
  names: string[];
}

/** The tools this turn offers: the core set, the tools the agent learned and tools.find / tools.call (tools/learned.ts).
 *  `lean`: a model on this PC holds fewer (context/lean.ts). */
export function offeredTools(services: RuntimeServices, plan: Pick<TurnPlan, 'agent' | 'mode'>, caps: Pick<EngineCaps, 'dynamicTools' | 'mcp' | 'ownTools'>, lean = false): ToolOffer {
  const native = caps.dynamicTools ? engineOffer(services, plan.agent, plan.mode, { ownTools: caps.ownTools, via: 'native', ...(lean ? { lean } : {}) }) : [];
  const hub = caps.mcp ? engineOffer(services, plan.agent, plan.mode, { ownTools: true, via: 'mcp', ...(lean ? { lean } : {}) }).map((tool) => tool.name) : [];
  return { native, hub, names: [...new Set([...native.map((tool) => tool.name), ...hub])].sort() };
}

/** sha256 over the agent's own standing text and mode (the whole stable prompt where it has no sections). */
export function promptKey(prompt: { stable: string; stableSections?: ReadonlyArray<{ name: string; text: string }> }): string {
  const own = prompt.stableSections?.filter((section) => OWN_SECTIONS.has(section.name)).map((section) => section.text).join('\u0000');
  return createHash('sha256').update(own ?? prompt.stable).digest('hex');
}
