// shell.exec as the registry runs it: with the stay around it (runtime/waits/late.ts), so a call that takes longer, or goes to the
// background at once, is answered before its end.
// Owns: that one line for the tests that bring their own shell and context. Never: the gate or the journal – wake-rig.ts has both.

import { fileTools, type ShellSpawn } from '../../../src/runtime/tools/builtin/files.ts';
import { stay } from '../../../src/runtime/waits/late.ts';
import type { ToolContext, ToolDef, ToolOutput } from '../../../src/runtime/tools/types.ts';

export function shellExec(shell: unknown): { run(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutput> } {
  const tool = fileTools({ shell: shell as ShellSpawn }).find((item) => item.name === 'shell.exec') as ToolDef;
  return {
    run: async (args, ctx) => (await stay(ctx, tool, args, { summary: 'Run command', guest: ctx.fromPc !== undefined || ctx.fromCompany !== undefined }, (own) => Promise.resolve(tool.run(args, own)))).output,
  };
}
