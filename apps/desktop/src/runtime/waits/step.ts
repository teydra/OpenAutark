// `waitFor` on a step: a tool that declares `waitsOn` gets the argument at registration (withWaitArg), and the registry
// runs such a call as prepare → step → wait on the PC where the step runs. The wait is checked and its probe made before
// the step (a file's old state, a chat's next line); it starts after a step that went through. Once the step ran, nothing
// here turns it into a failure – a failed or stopped wait is a line under the step's answer, so nobody repeats a step.
// A tool that waits before it answers (ToolDef.waitsFirst) or between its own steps (steps.ts) gets the same wait from the
// call's context (ToolContext.stepWait).
// Owns: the argument on a tool, and that order. Never: decides what a step is, or waits after a failed or held one.

import type { SurfaceWatch, ToolContext, ToolDef, ToolOutput } from '../tools/types.ts';
import { toErrorData, WorkforceError } from '../../shared/errors.ts';
import { lineTarget } from '../agents/chat-line.ts';
import { conditionOf, fileNeed, WAIT_ARG, WAIT_FOR_PROPERTY, waitNeeds, type Condition, type WaitSurface } from './condition.ts';
import { waitLine, waitUntil, type Probe } from './engine.ts';
import { fileProbe, processProbe, replyProbe, type Verdict } from './probes.ts';
import type { Need } from '../security/needs.ts';

/** A tool with `waitsOn` takes `waitFor`, and passes the gate for what waiting reads; returns a copy. */
export function withWaitArg(tool: ToolDef): ToolDef {
  const on = tool.waitsOn;
  if (!on) return tool;
  const properties = (tool.inputSchema.properties ?? {}) as Record<string, unknown>;
  if (Object.hasOwn(properties, WAIT_ARG)) throw new Error(`Tool ${tool.name} must not define its own "${WAIT_ARG}" argument.`);
  const own = tool.needs;
  if (!own) throw new Error(`Tool ${tool.name} has waitsOn but no needs, so what its wait reads would pass no gate.`);
  return {
    ...tool,
    inputSchema: { ...tool.inputSchema, properties: { ...properties, [WAIT_ARG]: WAIT_FOR_PROPERTY } },
    needs: { ...own, more: (args, ctx) => [...(own.more?.(args, ctx) ?? []), ...waitNeeds(args, own.gate, on)] },
  };
}

/** What came of a wait. `came`: it came, or it was only a pause; `line`: how the answer says it; `seen`: what came. */
export interface StepWaited { came: boolean; line: string; seen?: string }

/** A call's `waitFor`, checked and made ready before its step. */
export interface ReadyWait {
  /** The step's arguments, without `waitFor`. */
  args: Record<string, unknown>;
  /** `changed`: reads the surface as it is before the step. Without this call the wait's own first read counts. */
  before?(): Promise<void>;
  /** Waits, once the step gave `output`; throws when it was stopped or what it reads failed. */
  wait(output: ToolOutput): Promise<StepWaited>;
  /** Ends what the probe listens to. */
  close(): void;
}

/** `refused`: why this `waitFor` cannot work, so the step does not run. */
export type StepWait = ReadyWait | { refused: string };

/** The chats a `reply` listens in: the one named, else those the step writes to (chat.send's `to`), else this turn's. */
function chatsOf(value: string, args: Record<string, unknown>, ctx: ToolContext): Set<string> {
  const to = value || args.to || ctx.conversationId || ctx.split?.parentConversationId;
  const ids = (Array.isArray(to) ? to : [to]).flatMap((item) => (item ? String(item).split(/[\s,]+/) : [])).filter(Boolean);
  const chats = ids.map((id) => {
    const target = lineTarget(ctx.services, ctx.agent.id, id);
    if (!('conversationId' in target)) throw new WorkforceError('bad_request', `${WAIT_ARG}.reply: I am no member of a chat ${id}.`);
    return target.conversationId;
  });
  if (!chats.length) throw new WorkforceError('bad_request', `${WAIT_ARG}.reply: name the chat – this turn has none.`);
  return new Set(chats);
}

interface Prepared { make(output: ToolOutput): Probe | undefined | Promise<Probe | undefined>; early?: Probe; before?(): Promise<void> }

/** The probe of a condition that must be there before the step (`early`), or the surface that makes it afterwards. */
function prepared(condition: Condition, on: WaitSurface | 'none', args: Record<string, unknown>, ctx: ToolContext, watcher: (surface: WaitSurface) => SurfaceWatch | undefined, verdict: (need: Need) => Verdict): Prepared {
  const { kind, value } = condition;
  if (!kind) return { make: () => undefined };
  if (kind === 'file' || kind === 'process' || kind === 'reply') {
    const early = kind === 'file' ? fileProbe(value, () => verdict(fileNeed(value)))
      : kind === 'process' ? processProbe(value) : replyProbe(ctx.services, ctx.agent.id, chatsOf(value, args, ctx));
    return { make: () => early, early };
  }
  const surface = kind === 'window' && on !== 'phone' ? 'screen' : on as WaitSurface;
  if (surface === 'page' && args.where === 'chrome') throw new WorkforceError('unavailable', `The person's own Chrome is read on the screen: ${WAIT_ARG}.window, or computer.ui_tree with ${WAIT_ARG}.`);
  const watch = watcher(surface);
  if (!watch) throw new WorkforceError('unavailable', `Nothing here reads the ${surface}, so ${WAIT_ARG}.${kind} cannot work.`);
  if (kind !== 'changed') return { make: (output) => watch.probe({ kind, value }, { args, output }, ctx) };
  // One probe for both reads: its first look is what the later ones are held against (probes.ts changedProbe).
  let made: Probe | Promise<Probe> | undefined;
  const probe = () => (made ??= watch.probe({ kind, value }, { args, output: { content: [] } }, ctx));
  return {
    make: probe,
    async before() { const own = await probe(); if ('check' in own) await own.check(ctx.signal); },
  };
}

/** The call's `waitFor` made ready, undefined without one. */
export function prepareWait(tool: ToolDef, input: Record<string, unknown>, ctx: ToolContext, watcher: (surface: WaitSurface) => SurfaceWatch | undefined, verdict: (need: Need) => Verdict): StepWait | undefined {
  const on = tool.waitsOn;
  if (!on || input[WAIT_ARG] === undefined) return undefined;
  const { [WAIT_ARG]: wanted, ...args } = input;
  let condition: Condition;
  let ready: Prepared;
  try {
    condition = conditionOf(wanted as Record<string, unknown>, on, tool.name);
    ready = prepared(condition, on, args, ctx, watcher, verdict);
  } catch (error) {
    return { refused: `Nothing ran. ${toErrorData(error).message}` };
  }
  let probe = ready.early;
  return {
    args,
    before: ready.before,
    close: () => probe?.close?.(),
    async wait(output) {
      ctx.status(condition.kind ? `waiting for ${condition.kind}` : 'waiting');
      probe = await ready.make(output);
      const waited = await waitUntil(probe, { timeoutMs: condition.timeoutMs, signal: ctx.signal });
      return { came: waited.met || !condition.kind, line: waitLine(waited, { condition: Boolean(condition.kind) }), seen: waited.seen };
    },
  };
}

/** Whether a step took effect: it did not when it failed, was held back (a line, a question without a ✓) or ran only in
 *  part (steps with done < total) – the one place that decides. */
function wentThrough(output: ToolOutput): boolean {
  const { held, done, total } = (output.structured ?? {}) as { held?: boolean; done?: number; total?: number };
  return !(output.isError || held || (typeof done === 'number' && typeof total === 'number' && done < total));
}

/** The step, then its wait, whose line ends the answer. `came`: the step went through and what it waited for came. */
export async function stepThenWait(ready: ReadyWait, ctx: ToolContext, step: () => Promise<ToolOutput>): Promise<{ output: ToolOutput; came: boolean }> {
  try {
    // A read that fails now fails again after the step, where it is said.
    await ready.before?.().catch(() => ctx.signal.throwIfAborted());
    const output = await step();
    if (!wentThrough(output)) return { output, came: false };
    const { came, line } = await ready.wait(output).catch((error: unknown) => ({
      came: false, line: `The step is done; waiting after it ${ctx.signal.aborted ? 'was stopped' : `failed: ${toErrorData(error).message}`}`,
    }));
    return { output: { ...output, content: [...output.content, { type: 'text', text: line }] }, came };
  } finally { ready.close(); }
}
