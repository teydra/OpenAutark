// The person-send rule of the wf terminal client: without an agent's shell and without a terminal (stdin and stdout a TTY,
// wf.ts) nothing posts as the person unless --as-me says so – a script's line must never read as the person's.
// Owns: that rule. Never: sends anything itself.

import { flag } from './args.ts';
import type { Ctx } from './commands.ts';
import { CliError } from './errors.ts';

/**
 * Throws (forbidden) when this wf would post as the person without the person at the keyboard: no agent's shell, no
 * terminal and no --as-me – a script or a scheduled task. `what` names the step in the message.
 */
export function checkPersonSend(ctx: Pick<Ctx, 'parsed' | 'agent' | 'interactive'>, what: string): void {
  if (ctx.agent || ctx.interactive || flag(ctx.parsed, 'as-me')) return;
  throw new CliError('forbidden', `${what} from a script would post as the person who owns this PC, so nothing was sent. `
    + 'Only the person themselves adds --as-me.');
}