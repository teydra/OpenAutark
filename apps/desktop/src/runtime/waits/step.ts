// `waitFor` on a step: a tool that declares `waitsOn` gets the argument at registration (withWaitArg), and the registry
// runs such a call as prepare → step → wait on the PC where the step runs. What is waited for is a source and a condition
// like every wait here (short.ts), looked at with the same look (look.ts), only closer together and while the call stays.
// What is not the step's own surface is looked at once before the step: so a file's old state is known, and what the agent may
// not look at is said before anything ran. Once the step ran, nothing here turns it into a failure – a failed or stopped wait
// is a line under the step's answer, so nobody repeats a step. What takes longer than the call stays goes on (go-on.ts).
// A tool that waits before it answers (ToolDef.waitsFirst) or between its own steps (steps.ts) gets the same wait from the
// call's context (ToolContext.stepWait).
// Owns: the argument on a tool, and that order with its time. Never: decides what a step is, or waits after a failed or held one.

import { setTimeout as sleep } from 'node:timers/promises';
import type { ToolContext, ToolDef, ToolOutput } from '../tools/types.ts';
import { toErrorData, WorkforceError } from '../../shared/errors.ts';
import { waitLine } from './engine.ts';
import { canGoOn, goOn, type OpenWait } from './go-on.ts';
import { look, type Looked } from './look.ts';
import { clipEnd, type Wait } from './record.ts';
import { conditionOf, readingOf, WAIT_ARG, WAIT_FOR_PROPERTY, type Condition, type Reading, type WaitSurface } from './short.ts';
import { aboutSteps, holds } from './when.ts';

/** How long a step stays for what goes on after it; the call itself is answered soon after that (late.ts). */
const STAY_MS = 50_000;
/** One look that itself waits; look.ts ends one that takes much longer. */
const LONG_LOOK_MS = 45_000;
/** A look that itself waits may still read what came (a page's snapshot) once its time is over. */
const LOOK_GRACE_MS = 15_000;
const FAILS = 3;
const SEEN_MAX = 2_000;

/** A tool with `waitsOn` takes `waitFor`; returns a copy. */
export function withWaitArg(tool: ToolDef): ToolDef {
  if (!tool.waitsOn) return tool;
  const properties = (tool.inputSchema.properties ?? {}) as Record<string, unknown>;
  if (Object.hasOwn(properties, WAIT_ARG)) throw new Error(`Tool ${tool.name} must not define its own "${WAIT_ARG}" argument.`);
  if (!tool.needs) throw new Error(`Tool ${tool.name} has waitsOn but no needs, so nobody knows which gate its step passed.`);
  return { ...tool, inputSchema: { ...tool.inputSchema, properties: { ...properties, [WAIT_ARG]: WAIT_FOR_PROPERTY } } };
}

/** What came of a wait. `came`: it came, or it was only a pause; `line`: how the answer says it; `brief`: the same without the lines that were seen. */
export interface StepWaited { came: boolean; line: string; brief: string }

/** A call's `waitFor`, checked and made ready before its step. */
export interface ReadyWait {
  /** The step's arguments, without `waitFor`. */
  args: Record<string, unknown>;
  /** Looks as it is before the step, where that is needed; answers why the step does not run when it may not look there. */
  before(): Promise<string | undefined>;
  /** Waits, once the step gave `output`; throws when it was stopped or what it reads failed. */
  wait(output: ToolOutput): Promise<StepWaited>;
}

/** `refused`: why this `waitFor` cannot work, so the step does not run. */
export type StepWait = ReadyWait | { refused: string };

const now = () => performance.now();

/** The call's `waitFor` made ready, undefined without one. `open`: gets what is still waited for when the agent lives on another PC. */
export function prepareWait(tool: ToolDef, input: Record<string, unknown>, ctx: ToolContext, watcher: (surface: WaitSurface) => ToolDef | undefined, open: (wait: OpenWait) => void): StepWait | undefined {
  if (!tool.waitsOn || input[WAIT_ARG] === undefined) return undefined;
  const { [WAIT_ARG]: wanted, ...args } = input;
  let condition: Condition;
  let reading: Reading | undefined;
  try {
    condition = conditionOf(wanted as Record<string, unknown>, tool.waitsOn, tool.name);
    reading = readingOf(condition, tool, args, ctx, watcher);
  } catch (error) {
    return { refused: `Nothing ran. ${toErrorData(error).message}` };
  }
  return reading ? seeing(new Seer(ctx, reading), condition, { tool: tool.name, args, ctx, open }) : pausing(condition.timeoutMs, args, ctx);
}

const pausing = (ms: number, args: Record<string, unknown>, ctx: ToolContext): ReadyWait => ({
  args,
  before: async () => undefined,
  async wait() {
    ctx.status('waiting');
    const started = now();
    await sleep(ms, undefined, { signal: ctx.signal });
    const line = waitLine({ met: true, afterMs: now() - started }, { condition: false });
    return { came: true, line, brief: line };
  },
});

function seeing(seer: Seer, condition: Condition, step: { tool: string; args: Record<string, unknown>; ctx: ToolContext; open(wait: OpenWait): void }): ReadyWait {
  const { ctx, args } = step;
  const { reading } = seer;
  return {
    args,
    before: () => seer.before(),
    async wait(output) {
      ctx.status(`waiting for ${condition.kind ?? 'its source'}`);
      const started = now();
      const goesOn = !reading.ends && canGoOn(ctx);
      const value = await seer.comes(output, goesOn ? Math.min(condition.timeoutMs, STAY_MS) : condition.timeoutMs);
      const afterMs = now() - started;
      if (value !== undefined) {
        const seen = shown(reading, value);
        return { came: true, line: waitLine({ met: true, afterMs, ...(seen ? { seen } : {}) }), brief: waitLine({ met: true, afterMs, ...(seen && !seen.startsWith('\n') ? { seen } : {}) }) };
      }
      const line = waitLine({ met: false, afterMs });
      if (reading.ends || ctx.look) return { came: false, line, brief: line };
      const left = seer.left(output, `${WAIT_ARG} ${reading.label} after ${step.tool}`);
      const said = goesOn ? `${line} ${goOn(ctx, left)}` : line;
      if (!goesOn && ctx.fromPc) step.open(left);
      return { came: false, line: said, brief: said };
    },
  };
}

/** What came, in the line: a few words behind it, more as a block below. */
function shown(reading: Reading, value: string): string {
  if (reading.says) return reading.says(value);
  const seen = clipEnd(value.trim(), SEEN_MAX);
  return seen.includes('\n') ? `\n${seen}` : seen;
}

/** Looks at one reading, and knows what it gave last. */
class Seer {
  readonly reading: Reading;
  private readonly ctx: ToolContext;
  /** A person was asked at the look before the step. */
  private asked = false;
  private last: Looked | undefined;

  constructor(ctx: ToolContext, reading: Reading) { this.ctx = ctx; this.reading = reading; }

  /** `again`: one of many, for which nobody is asked any more – the step itself passed the gate of its own surface. */
  private async look(signal: AbortSignal, ms: number, output: ToolOutput | undefined, again: boolean): Promise<Looked> {
    const { ctx, reading } = this;
    const source = { ...reading.source(ms, output, this.last?.value), ...(again && (this.asked || reading.own) ? { asked: true as const } : {}) };
    const wait: Wait = { id: 'step', agentId: ctx.agent?.id ?? '', mode: ctx.mode, note: '', made: 0, source, everyMs: Math.max(1000, reading.everyMs) };
    const seen = await look(ctx.services, wait, signal, ctx, undefined, again);
    if (!again && wait.source?.asked) this.asked = true;
    return seen;
  }

  async before(): Promise<string | undefined> {
    const { reading, ctx } = this;
    if (reading.own && !aboutSteps(reading.when)) return undefined;
    const seen = await this.look(ctx.signal, 0, undefined, reading.own === true);
    ctx.signal.throwIfAborted();
    if (seen.refused) return `Nothing ran. ${WAIT_ARG} cannot look there: ${seen.failed}`;
    // A look that fails now fails again after the step, where it is said.
    if (seen.failed === undefined && seen.cut === undefined) this.last = seen;
    return undefined;
  }

  /** The value for which the condition holds, undefined when it does not come within `limit`. */
  async comes(output: ToolOutput, limit: number): Promise<string | undefined> {
    const { reading, ctx } = this;
    const over = now() + limit;
    const steps = aboutSteps(reading.when);
    let judged: string | undefined;
    let fails = 0;
    let why = '';
    // A state that cannot be read for a moment (a page between two addresses, a dark phone) is no change yet.
    const ended = (): undefined => { if (fails >= FAILS) throw new WorkforceError('unavailable', why); return undefined; };
    for (;;) {
      const asked = now();
      const span = Math.min(over - asked, LONG_LOOK_MS);
      const deadline = AbortSignal.timeout(Math.ceil(over - asked) + (reading.longMs === undefined ? 0 : LOOK_GRACE_MS));
      const seen = await this.look(AbortSignal.any([ctx.signal, deadline]), span, output, true);
      ctx.signal.throwIfAborted();
      const failed = seen.failed ?? (seen.cut === undefined ? undefined : `exit ${seen.cut}`);
      if (failed !== undefined) {
        if (deadline.aborted) return ended();
        fails += 1;
        why = failed;
        if (seen.refused || (fails === FAILS && !reading.ends)) throw new WorkforceError('unavailable', failed);
      } else {
        fails = 0;
        const before = this.last;
        this.last = seen;
        // Compared with the value before it, and the first one of all has none. A short form says the same of the same value.
        const judge = (!steps || before !== undefined) && !(reading.short && judged === seen.value);
        judged = seen.value;
        if (judge && await holds(reading.when, { value: seen.value, before: before?.value ?? seen.value, ...(seen.code === undefined ? {} : { code: seen.code }) })) return seen.value;
        ctx.signal.throwIfAborted();
      }
      // One that waited itself is looked at again at once; one that gave up early (a closed tab) is not asked in a loop.
      const waited = reading.longMs !== undefined && failed === undefined && now() - asked >= Math.min(span, reading.longMs) / 2;
      const left = over - now();
      if (left <= 0) return ended();
      if (!waited) await sleep(Math.min(left, reading.everyMs), undefined, { signal: ctx.signal });
      if (now() >= over) return ended();
    }
  }

  /** What is still waited for. */
  left(output: ToolOutput, note: string): OpenWait {
    const { reading, last } = this;
    return {
      source: { ...reading.source(1000, output, last?.value), ...(this.asked ? { asked: true as const } : {}) }, note,
      ...(reading.when === undefined ? {} : { when: reading.when }), ...(last ? { value: last.value } : {}), ...(last?.code ? { code: last.code } : {}),
    };
  }
}

/** Whether a step took effect: it did not when it failed, was held back (a line, a question without a ✓) or ran only in
 *  part (steps with done < total) – the one place that decides. */
function wentThrough(output: ToolOutput): boolean {
  const { held, done, total } = (output.structured ?? {}) as { held?: boolean; done?: number; total?: number };
  return !(output.isError || held || (typeof done === 'number' && typeof total === 'number' && done < total));
}

/** The step, then its wait, whose line ends the answer. `came`: the step went through and what it waited for came;
 *  `refused`: why the step did not run. */
export async function stepThenWait(ready: ReadyWait, ctx: ToolContext, step: () => Promise<ToolOutput>): Promise<{ output: ToolOutput; came: boolean } | { refused: string }> {
  const refused = await ready.before();
  if (refused !== undefined) return { refused };
  const output = await step();
  if (!wentThrough(output)) return { output, came: false };
  const { came, line } = await ready.wait(output).catch((error: unknown) => ({
    came: false, line: `The step is done; waiting after it ${ctx.signal.aborted ? 'was stopped' : `failed: ${toErrorData(error).message}`}`,
  }));
  return { output: { ...output, content: [...output.content, { type: 'text', text: line }] }, came };
}
