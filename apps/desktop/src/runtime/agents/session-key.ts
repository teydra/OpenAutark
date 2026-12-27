// The tools a turn offers, and the key of the standing text a session started with. Claude Code and Codex replay a
// session's first system prompt on every resume, so a change to who the agent is, an own "How I work" or what the company
// settled starts it fresh (session-choice.ts); a changed Autark text reaches it as changed lines (stable-delta.ts), the rest
// with the next fresh start.
// Owns: the offer (native dynamic tools and the MCP hub's list) and the key. Never: reads or writes session rows.

import { createHash } from 'node:crypto';
import type { RuntimeServices } from '../contracts.ts';
import type { EngineCaps } from '../engines/types.ts';
import type { ToolSpec } from '../tools/types.ts';
import type { RoutedTurn, TurnPlan } from './turn-types.ts';
import { engineOffer } from '../tools/core-sets.ts';

/** The prompt sections whose change starts a session fresh. */
const OWN_SECTIONS = new Set(['me', 'how', 'company-page']);

export interface ToolOffer {
  /** Passed to engine.run as dynamic tools (engines with caps.dynamicTools). */
  native: ToolSpec[];
  /** The tool names the MCP hub serves this turn (its lease, mcp/hub.ts). */
  hub: string[];
  /** Every tool name the engine is offered (native and via the MCP hub), sorted and unique. */
  names: string[];
}

/** The tools this turn offers: the core set and tools.find / tools.call (tools/core-sets.ts); `engine`: the engine's id, for how it writes a tool's name. */
export function offeredTools(services: RuntimeServices, plan: Pick<TurnPlan, 'agent' | 'mode'>, caps: Pick<EngineCaps, 'dynamicTools' | 'mcp' | 'ownTools'>, engine?: string): ToolOffer {
  const id = engine ? { id: engine } : {};
  const native = caps.dynamicTools ? engineOffer(services, plan.agent, plan.mode, { ownTools: caps.ownTools, via: 'native', ...id }) : [];
  const hub = caps.mcp ? engineOffer(services, plan.agent, plan.mode, { ownTools: true, via: 'mcp', ...id }).map((tool) => tool.name) : [];
  return { native, hub, names: [...new Set([...native.map((tool) => tool.name), ...hub])].sort() };
}

/** sha256 over the agent's own standing text (`own`: without Autark's standard in its place) and the company page (the whole stable prompt where it has no sections). */
export function promptKey(prompt: { stable: string; stableSections?: ReadonlyArray<{ name: string; text: string; own?: string }> }): string {
  // Domain-separate an editable whole from the legacy per-section key, even for an empty layout.
  if (prompt.stableSections?.some((part) => part.name === 'instructions')) {
    return createHash('sha256').update('instructions\0').update(prompt.stable).digest('hex');
  }
  const own = prompt.stableSections?.filter((section) => OWN_SECTIONS.has(section.name)).map((section) => section.own ?? section.text).join('\u0000');
  return createHash('sha256').update(own ?? prompt.stable).digest('hex');
}

/**
 * The key the session `ref` is bound with after this turn: the session the turn resumed keeps the one it started with (a
 * native fork its parent's), a new one started with this turn's prompt; a session from before the key was kept takes this turn's.
 */
export function boundKey(turn: Pick<RoutedTurn, 'session' | 'promptKey'>, ref: string): RoutedTurn['promptKey'] {
  return (turn.session?.ref === ref ? turn.session.promptKey : undefined) ?? turn.promptKey;
}
