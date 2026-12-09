// `waitFor` on a step: a tool that declares `waitsOn` gets the argument at registration (withWaitArg), and the registry
// runs such a call as prepare → step → wait on the PC where the step runs. The wait is checked and its probe made before
// the step (a file's old state, a chat's next line); it starts after a step that went through. Once the step ran, nothing
// here turns it into a failure – a failed or stopped wait is a line under the step's answer, so nobody repeats a step.
// Owns: the argument on a tool, and that order. Never: runs the step itself, or waits after a failed or held one.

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

export type StepWait =
  | { refused: string }
  | { args: Record<string, unknown>; after(output: ToolOutput): Promise<ToolOutput>; close(): void };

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

interface Prepared { make(output: ToolOutput): Probe | undefined | Promise<Probe | undefined>; early?: Probe }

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
  if (surface === 'page' && args.where === 'chrome') throw new WorkforceError('unavailable', `The person's own Chrome is read on the screen: ${WAIT_ARG}.window, or computer.wait.`);
  const watch = watcher(surface);
  if (!watch) throw new WorkforceError('unavailable', `Nothing here reads the ${surface}, so ${WAIT_ARG}.${kind} cannot work.`);
  return { make: (output) => watch.probe({ kind, value }, { args, output }, ctx) };
}

/** The call's `waitFor` made ready, undefined without one. `close` ends what the probe listens to. */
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
    close: () => probe?.close?.(),
    async after(output) {
      // Nothing to wait for when the step did not take effect: it failed, was held back (a line, a question without a ✓)
      // or ran only in part (a batch with done < total) – the one place that decides.
      const { held, done, total } = (output.structured ?? {}) as { held?: boolean; done?: number; total?: number };
      if (output.isError || held || (typeof done === 'number' && typeof total === 'number' && done < total)) return output;
      let line: string;
      try {
        ctx.status(condition.kind ? `waiting for ${condition.kind}` : 'waiting');
        probe = await ready.make(output);
        const waited = await waitUntil(probe, { timeoutMs: condition.timeoutMs, signal: ctx.signal });
        line = waitLine(waited, { condition: Boolean(condition.kind) });
      } catch (error) {
        line = `The step is done; waiting after it ${ctx.signal.aborted ? 'was stopped' : `failed: ${toErrorData(error).message}`}`;
      }
      return { ...output, content: [...output.content, { type: 'text', text: line }] };
    },
  };
}
