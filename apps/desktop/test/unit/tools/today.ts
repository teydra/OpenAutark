// A call under any name a tool answers to, as the registry reads it (old-names.ts todaysCall): today's tool of a list and the
// arguments it takes. For harnesses that run a tool straight from its list, so an old name in a test still reaches it.
// Owns: test helper only. Never imported by src/.

import { todaysCall } from '../../../src/runtime/tools/old-names.ts';
import type { ToolContext, ToolDef, ToolOutput } from '../../../src/runtime/tools/types.ts';

/** Today's tool for `name` in `tools` (its own name or one it replaces) with `args` in today's shape; undefined tool: none. */
export function todayIn(tools: readonly ToolDef[], name: string, args: Record<string, unknown> = {}): { tool: ToolDef; args: Record<string, unknown> } {
  const today = todaysCall((wanted) => tools.find((tool) => tool.name === wanted || Object.hasOwn(tool.replaces ?? {}, wanted)), name, args);
  return { tool: today.tool!, args: today.args as Record<string, unknown> };
}

/** Runs `name` from `tools` the way a call under that name runs today. */
export async function runToday(tools: readonly ToolDef[], name: string, args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutput> {
  const today = todayIn(tools, name, args);
  return today.tool.run(today.args as never, ctx);
}
