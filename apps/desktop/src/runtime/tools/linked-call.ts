// A tool call of an agent here that runs on a linked PC: sent as that PC's version knows it, and answered as a call here is.
// Owns: what is left out or refused for an older Autark there, and the words when that PC ran nothing. Never: places a call
// (placement.ts), gates it (that PC does), or keeps its time (waits/late.ts).

import { compareAppVersions } from '../../shared/model/devices.ts';
import { takeOver } from '../waits/go-on.ts';
import { WAIT_ARG } from '../waits/short.ts';
import { backLater, normalizeOutput, nothingRan } from './call-ends.ts';
import { failure, type ToolContext, type ToolDef, type ToolOutput } from './types.ts';

/** The first Autark that accepts shell.exec's `why` (3.4.26). */
const WHY_SINCE = '0.3.48';

export async function onLinkedPc(tool: ToolDef, input: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutput> {
  // Nothing ran there when the dial failed or was stopped (reachable: false) or that PC refused the call before
  // its tool ran (PEER_REFUSALS): a plain failure, never unknown.
  let result: unknown;
  // shell.exec's `why` only words that PC's permission ask, and an older Autark refuses the property. Decided before sending:
  // that PC journals its refusal under this callId, so a resend without `why` would only get the refusal back.
  const pc = ctx.services.devices.list().find((device) => device.id === ctx.deviceId);
  const pcName = pc?.name ?? ctx.deviceId;
  const before = (version: string) => compareAppVersions(pc?.caps?.version ?? '', version) < 0;
  const { why: _why, ...withoutWhy } = input;
  const args = input.why !== undefined && before(WHY_SINCE) ? withoutWhy : input;
  const { since, ...known } = tool.wire?.(args) ?? { name: tool.name, args };
  if (since && before(since)) return failure(`PC ${pcName} runs Autark ${pc?.caps?.version ?? 'in an unknown version'}, and this needs ${since} there – nothing ran. The same in single calls works, or update that PC.`);
  try {
    result = await ctx.services.devices.call(ctx.deviceId!, 'tools.call', {
      ...known, agentId: ctx.agent.id, agentName: ctx.agent.name, runId: ctx.runId, callId: ctx.callId, // point 24: a resend gets its result there
      conversationId: ctx.conversationId, taskId: ctx.taskId, mode: ctx.mode,
    }, ctx.signal);
  } catch (error) {
    if (!nothingRan(error)) throw error;
    // An Autark from before `waitFor` refuses the argument itself, as a property it does not know.
    if (input[WAIT_ARG] !== undefined && error.code === 'bad_request' && error.message.includes(`${WAIT_ARG}: unknown property`)) {
      return failure(`PC ${pcName} runs an Autark without ${WAIT_ARG} – nothing ran there. Run the step without it and look afterwards (phone.ui_tree, computer.ui_tree, browser.snapshot), or update that PC.`);
    }
    return failure(error.message + (ctx.look ? '' : backLater(ctx, error, ctx.deviceId)));
  }
  return takeOver(normalizeOutput(result), ctx, input);
}
