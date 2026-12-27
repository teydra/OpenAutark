// How a tool call ends when it does not simply return: a thrown error in words the agent can act on, a wake for when an
// unreachable linked PC is back (B-080), a call forwarded to another company's runtime on this PC (B-075), and any
// value a tool or device gave as a valid ToolOutput. Split out of registry.ts, which calls them.
// Owns: these four answers. Never: runs a tool or decides whether it may run (registry.ts, security/tool-gate.ts).

import type { RuntimeServices } from '../contracts.ts';
import { toErrorData, WorkforceError } from '../../shared/errors.ts';
import type { ToolContext, ToolDef, ToolOutput } from './types.ts';
import { failure } from './types.ts';
import { safeSelfId, type CompanyTarget } from './placement.ts';
import { safeRedact } from './outputs.ts';
import { callResting } from '../root/companies.ts';
import { NO_COMPANY, signedAs } from '../root/company-caller.ts';
import { missed } from '../devices/back-wake.ts';
import { wakeResting } from '../devices/rest-wake.ts';
import { askNearOnce } from '../devices/sync/wake-near.ts';

/** A known error as it is; a plain throw by its own words, masked and logged ("Something went wrong" leaves nothing to fix). */
export function thrownText(services: RuntimeServices, name: string, error: unknown): string {
  const data = toErrorData(error), said = error instanceof Error ? safeRedact(services.secrets, error.message).slice(0, 300) : '';
  if (data.code !== 'internal' || !said) return data.message;
  services.log?.warn('tool threw', { tool: name, error: said });
  return `The tool failed: ${said}`;
}

/**
 * B-080: for a call that could not reach a linked PC (unavailable, reachable false; not a refusal, never this PC): the
 * agent is noted for a wake when that PC is back (devices/back-wake.ts), and the sentence that says so; else ''.
 * `forwardedTo`: the PC a forwarded call went to. An error naming another PC came from that PC's own dial of a third
 * one (a files.send there): this PC may well reach the third PC, so no online change and no wake would come –
 * the plain failure then.
 */
export function backLater(ctx: ToolContext, error: unknown, forwardedTo?: string): string {
  if (!(error instanceof WorkforceError) || error.code !== 'unavailable' || error.details?.reachable !== false || error.details.refused) return '';
  const named = typeof error.details.deviceId === 'string' ? error.details.deviceId : undefined;
  if (forwardedTo !== undefined && named !== undefined && named !== forwardedTo) return '';
  const id = named ?? forwardedTo;
  if (!id || id === safeSelfId(ctx.services)) return '';
  // 8-L3: my own linked PC may sleep – a Wake-on-LAN packet by its learned MACs (devices/wol.ts), at most once per RESEND_MS
  void (ctx.services.devices as { lanWake?: (deviceId: string) => Promise<boolean> } | undefined)?.lanWake?.(id).catch(() => false);
  if (ctx.services.devices) void askNearOnce(ctx.services, id); // the same from my other PCs, one of which may stand in its network
  if (ctx.services.devices) wakeResting(ctx.services, id); // perhaps its company stood still and ended itself: asked to start for this
  return missed(ctx.services, id, { agentId: ctx.agent.id, conversationId: ctx.conversationId, taskId: ctx.taskId }) ? ' I hear it here when it is back.' : '';
}

const PEER_REFUSALS: ReadonlySet<string> = new Set(['forbidden', 'bad_request']); // that PC's or company's checks and arguments (devices/tools.ts, builtin/companies.ts)

/** Nothing ran there: the call never reached it (reachable: false) or it refused before its tool ran (PEER_REFUSALS). */
export const nothingRan = (error: unknown): error is WorkforceError => error instanceof WorkforceError && (error.details?.reachable === false || PEER_REFUSALS.has(error.code));

/** B-075: runs a call in another company's runtime on this PC (its companies.tool), started for it where that company rests, and
 *  signed where this PC has several users (root/company-caller.ts); the result names that company, unless it says that it is not
 *  there. The target is one of the same user's companies already (placement.ts): no other is started for a call. */
export async function forward(company: CompanyTarget, tool: ToolDef, input: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutput> {
  let result: unknown;
  try {
    const call = { name: tool.name, args: input, agentId: ctx.agent.id, agentName: ctx.agent.name, runId: ctx.runId, callId: ctx.callId, mode: ctx.mode, from: company.from };
    result = await callResting(ctx.services.host, company, 'companies.tool', { ...call, ...signedAs(ctx.services.host.app, company.dir, call) }, { signal: ctx.signal });
  } catch (error) {
    if (!nothingRan(error)) throw error;
    return failure(error.message === NO_COMPANY ? company.unknown : `${company.name}: ${error.message}`);
  }
  const output = normalizeOutput(result);
  return { ...output, content: [{ type: 'text', text: `In ${company.name}:` }, ...output.content] };
}

/** Accepts plain strings or partial outputs from tools/devices and returns a valid ToolOutput. */
export function normalizeOutput(value: unknown): ToolOutput {
  if (typeof value === 'string') return { content: [{ type: 'text', text: value }] };
  if (value && typeof value === 'object' && Array.isArray((value as ToolOutput).content)) return value as ToolOutput;
  return { content: [{ type: 'text', text: JSON.stringify(value ?? null) }], structured: value };
}
