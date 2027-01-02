// What a step's `waitFor` could not stay for goes on as a wait of its agent, like one it set with wake.me: the same record,
// looks and message (record.ts, service.ts, deliver.ts). So "it did not come in time" is no end at which an agent stands still.
// On a linked PC the step only hands back what it waited for: waits are kept where the agent lives (tools/linked-call.ts).
// Owns: that record, for both who sets one, and the line about it. Never: looks or keeps time.

import { newId } from '../../shared/ids.ts';
import { dueText } from '../context/time.ts';
import { dayZone } from '../day/clock.ts';
import { workTask } from '../tools/work-task.ts';
import type { ToolContext, ToolOutput } from '../tools/types.ts';
import { clipEnd, type Wait, type WaitSource } from './record.ts';
import { SHORT_WHENS, WAIT_ARG } from './short.ts';

/** More than an agent keeps in mind. */
export const MAX_WAITS = 50;
/** Most agents wait for a minute or two more; a word comes then in any case. */
const LATEST_MS = 10 * 60_000;
const EVERY_MS = 5_000;
/** What travels back from a linked PC is no file. */
const VALUE_MAX = 20_000;

/** What a step still waited for when it ended. */
export interface OpenWait { source: WaitSource; when?: string; value?: string; code?: number; note: string }

/** A new wait of the agent whose turn `ctx` is, at the place where it works now. */
export function waitFrom(ctx: ToolContext, now: number, note: string): Wait {
  const split = ctx.split;
  const taskId = split?.parentTaskId ?? workTask(ctx).taskId ?? ctx.taskId;
  const chat = ctx.conversationId ?? split?.parentConversationId;
  return {
    id: newId('wt', now), agentId: ctx.agent.id, mode: ctx.mode, note, made: now,
    ...(split ? { splitId: split.splitId } : {}), ...(taskId ? { taskId } : {}), ...(chat ? { conversationId: chat } : {}),
    ...(ctx.deviceId ? { deviceId: ctx.deviceId } : {}),
  };
}

/** Whether what a step of this turn waits for can go on here after it: not inside a look, and not for somebody else's agent. */
export const canGoOn = (ctx: ToolContext): boolean => Boolean(ctx.services.waits && ctx.agent?.id && !ctx.fromCompany && !ctx.fromPc && !ctx.look
  && ctx.services.waits.list(ctx.agent.id, ctx.split?.splitId).length < MAX_WAITS);

/** Sets it, and says so. */
export function goOn(ctx: ToolContext, open: OpenWait): string {
  const now = ctx.services.clock.now();
  const wait: Wait = {
    ...waitFrom(ctx, now, open.note), step: true, source: open.source, everyMs: EVERY_MS, at: now + LATEST_MS,
    ...(open.when === undefined ? {} : { when: open.when }), ...(open.value === undefined ? {} : { value: open.value, held: false }), ...(open.code ? { code: open.code } : {}),
  };
  ctx.services.waits!.goOn(wait);
  return `It is waited for on (${wait.id}): I am woken when it comes, at the latest ${dueText(wait.at!, dayZone(ctx.services), now)}. wake.me with off: "${wait.id}" ends it.`;
}

const OPEN = 'openWait';

/** The answer of a step for an agent that lives on another PC, with what it still waited for. */
export function handBack(output: ToolOutput, open: OpenWait): ToolOutput {
  const { structured } = output;
  if (structured !== undefined && (typeof structured !== 'object' || structured === null || Array.isArray(structured))) return output;
  return { ...output, structured: { ...structured, [OPEN]: open.value === undefined ? open : { ...open, value: clipEnd(open.value, VALUE_MAX) } } };
}

/** The conditions this call itself sent: a condition is code that runs here, so none is taken from the other PC. */
function sentWhens(input: Record<string, unknown>): unknown[] {
  const steps = Array.isArray(input.steps) ? input.steps as Array<Record<string, unknown> | null> : [];
  return [input, ...steps].map((step) => (step?.[WAIT_ARG] as { when?: string } | undefined)?.when?.trim());
}

/** What the linked PC of this call (`input`) handed back goes on here, looked at on that PC (`ctx.deviceId`). */
export function takeOver(output: ToolOutput, ctx: ToolContext, input: Record<string, unknown>): ToolOutput {
  const given = output.structured as Record<string, unknown> | undefined;
  if (typeof given !== 'object' || given === null || !Object.hasOwn(given, OPEN)) return output;
  const { [OPEN]: raw, ...rest } = given;
  const open = raw as Partial<OpenWait> | undefined;
  const { structured: _structured, ...answer } = output;
  const own: ToolOutput = { ...answer, ...(Object.keys(rest).length ? { structured: rest } : {}) };
  const known = typeof open?.source?.tool === 'string' && typeof open.source.args === 'object' && open.source.args !== null && typeof open.note === 'string'
    && (open.source.tool === 'chat.answers' || ctx.services.tools.get(open.source.tool)?.remote)
    && (open.when === undefined || SHORT_WHENS.has(open.when) || sentWhens(input).includes(open.when));
  if (!known || !canGoOn(ctx)) return own;
  const { tool, args: { device: _device, ...args }, asked } = open.source!;
  const line = goOn(ctx, {
    source: { tool, args, ...(asked === true ? { asked } : {}) }, note: clipEnd(open.note!, 300),
    ...(typeof open.when === 'string' ? { when: open.when } : {}), ...(typeof open.value === 'string' ? { value: open.value } : {}), ...(typeof open.code === 'number' ? { code: open.code } : {}),
  });
  return { ...own, content: [...own.content, { type: 'text', text: line }] };
}
