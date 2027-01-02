// Which call can be a wait's source: any tool the agent is offered, a command above all. It runs again and again without
// anybody looking on, so what goes out of the company each time – a message, a payment, a publication – is none.
// Owns: reading what the agent wrote as a source, and that one rule. Never: calls it (look.ts).

import type { ModeInfo } from '../../shared/model/knowledge.ts';
import { toErrorData } from '../../shared/errors.ts';
import { MCP_SERVER_NAME } from '../mcp/names.ts';
import { needsOf } from '../security/tool-gate.ts';
import { cannotWork } from '../tools/builtin/tools-meta.ts';
import { todaysCall } from '../tools/old-names.ts';
import { hiddenArgs } from '../tools/journal.ts';
import type { ToolContext } from '../tools/types.ts';
import { validate } from '../tools/validate.ts';
import type { WaitSource } from './record.ts';

export const WAKE_TOOL = 'wake.me';

/** What the agent writes: a command, or a tool with its arguments. */
export interface SourceInput { command?: string; tool?: string; args?: Record<string, unknown>; listen?: boolean }

export function sourceOf(ctx: ToolContext, input: SourceInput): WaitSource | { error: string } {
  if (Boolean(input.command) === Boolean(input.tool)) return { error: 'A source is either a command or a tool with its args.' };
  const asked = input.command ? { ...input.args, command: input.command } : input.args ?? {};
  const { name, args: given, tool } = todaysCall((one) => ctx.services.tools.get(one), input.command ? 'shell.exec' : registryName(ctx, input.tool!), asked);
  if (!tool) return { error: `There is no tool "${String(input.tool).slice(0, 100)}"; tools.find shows their names.` };
  const args = given as Record<string, unknown>;
  const command = name === 'shell.exec';
  if (name === WAKE_TOOL) return { error: 'A source is what I wait for, not another wait.' };
  if (input.listen && !(command && args.device === undefined)) return { error: 'Only a command on this PC can be listened to; any other source is read again and again (leave listen out).' };
  if (command && (typeof args.command !== 'string' || ['commands', 'background', 'wait', 'stop', 'waitFor'].some((key) => args[key] !== undefined))) return { error: 'As a source a command is one command line, with cwd, env, device or timeoutSeconds beside it in args.' };
  if (!offered(ctx, name)) return { error: cannotWork(name, tool) };
  const errors = validate(args, tool.inputSchema);
  if (errors.length) return { error: `The arguments of ${name} do not fit:\n${errors.join('\n')}` };
  const hidden = hiddenArgs(tool) ?? [];
  if (Object.keys(args).some((key) => hidden.includes(key) || hidden.includes('*'))) return { error: `${name} gets a value here that must not be kept, so it cannot be looked at again later.` };
  try {
    const action = tool.describe?.(args, ctx) ?? { summary: name, external: false };
    if (!command && (action.external || needsOf(tool, args, action, { agentId: ctx.agent.id }).some((need) => need.capability === 'publish'))) return { error: `${name} acts outside the company each time it runs, so it cannot run again and again as a source.` };
  } catch (error) { return { error: `The arguments of ${name} do not fit: ${toErrorData(error).message}` }; }
  return { tool: name, args, ...(input.listen ? { listen: true } : {}) };
}

/** Is the tool offered to this agent in this mode? Same rule as registry.call (no mode known → the registry judges). */
export function offered(ctx: ToolContext, name: string): boolean {
  let mode: ModeInfo | undefined;
  try { mode = ctx.services.modes.get(ctx.mode); } catch { return true; }
  if (!mode || ctx.services.tools.get(name)?.hidden) return true; // an old tool is in no list; the registry judges it
  return ctx.services.tools.specsFor(ctx.agent, mode).some((spec) => spec.name === name);
}

/** The registry name for what the agent wrote: dotted, its wire form (files__list) or mcp__workforce__files__list. */
export function registryName(ctx: ToolContext, given: string): string {
  const qualified = `mcp__${MCP_SERVER_NAME}__`;
  const bare = given.startsWith(qualified) ? given.slice(qualified.length) : given;
  return ctx.services.tools.get(bare) ? bare : bare.replaceAll('__', '.');
}
