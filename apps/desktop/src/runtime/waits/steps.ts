// Several steps in one call (browser.act `steps`): each is read and checked like a call of its own, and may carry its own
// `waitFor`. The steps up to one that waits run together, then the wait, then the rest; a step that fails or a wait that
// does not come ends the run, and the answer says what ran and what did not.
// Owns: reading a step by its tool's fields, and that order with its counts (done and total over all steps). Never: runs a
// step itself, or goes on after a step or a wait that did not work out.

import { failure, type JsonSchema, type ToolContext, type ToolOutput } from '../tools/types.ts';
import { toErrorData, WorkforceError } from '../../shared/errors.ts';
import { coerce, validate } from '../tools/validate.ts';
import { conditionOf, WAIT_ARG, WAIT_FOR_PROPERTY, type WaitsOn } from './short.ts';
import { stepThenWait } from './step.ts';

export type WithWait<S> = S & { waitFor?: Record<string, unknown> };

/** The steps as their tool reads them: each with the fields of one action (`one`) and its `waitFor`. Throws naming the
 *  step and the field, so a call with a wrong step runs none of them. */
export function readSteps<S>(given: readonly unknown[], one: { tool: string; properties: JsonSchema; required: readonly string[]; on: WaitsOn }): Array<WithWait<S>> {
  const schema = { type: 'object', properties: { ...one.properties, [WAIT_ARG]: WAIT_FOR_PROPERTY }, required: one.required, additionalProperties: false };
  return given.map((raw, index) => {
    const step = coerce(raw, schema) as WithWait<S>;
    const wrong = validate(step, schema, 'a step');
    if (wrong.length) throw new WorkforceError('bad_request', wrong.map((line) => `steps[${index}].${line}`).join('\n'));
    try { if (step.waitFor) conditionOf(step.waitFor, one.on, one.tool); } catch (error) {
      throw new WorkforceError('bad_request', `steps[${index}]: ${toErrorData(error).message}`);
    }
    return step;
  });
}

/** "Steps 3–5 did not run.", '' when none is left. */
export function notRun(from: number, total: number): string {
  if (from >= total) return '';
  return `${from + 1 === total ? `Step ${total}` : `Steps ${from + 1}–${total}`} did not run.`;
}

const EFFECTS = ['confirmed', 'failed', 'unknown'] as const;

/** Runs the steps in order, as many together as no wait parts: `run` gets them without `waitFor` and how many ran before
 *  them, and answers with `done` and `total` of its part. `place`: what the call says for every step (tab, where).
 *  `sends`: whether a step has an outside effect – a run that stopped after one is open, one that stopped before it sent nothing. */
export async function runWithWaits<S extends object>(steps: ReadonlyArray<WithWait<S>>, ctx: ToolContext, { place, sends }: { place: Record<string, unknown>; sends(step: S): boolean }, run: (part: S[], before: number) => Promise<ToolOutput>): Promise<ToolOutput> {
  if (!ctx.stepWait && steps.some((step) => step.waitFor)) throw new WorkforceError('unavailable', `Nothing here can wait between steps: one call per step, each with its ${WAIT_ARG}.`);
  const parts: ToolOutput[] = [];
  const say = (line: string) => { if (line) parts.push({ content: [{ type: 'text', text: line }] }); };
  let before = 0;
  let done = 0;
  while (before < steps.length) {
    const waits = steps.findIndex((step, index) => index >= before && step.waitFor !== undefined);
    // `changed` is held against the screen right before its own step, so what stands before it runs first.
    const alone = waits > before && (steps[waits]!.waitFor as { changed?: unknown }).changed === true;
    const end = waits < 0 ? steps.length : alone ? waits : waits + 1;
    const part = steps.slice(before, end).map(({ waitFor: _, ...step }) => step as unknown as S);
    const ready = waits < 0 || alone ? undefined : ctx.stepWait!({ ...place, ...steps[waits]! });
    const refused = (why: string) => say(`${notRun(before, steps.length)} ${why.replace(/^Nothing ran\. /, '')}`);
    if (ready && 'refused' in ready) {
      if (!before) return failure(ready.refused);
      refused(ready.refused);
      break;
    }
    let came = true;
    try {
      const ran = ready ? await stepThenWait(ready, ctx, () => run(part, before)) : { output: await run(part, before), came: true };
      if ('refused' in ran) { // its source could not be read, so the step itself did not run
        if (!before) return failure(ran.refused);
        refused(ran.refused);
        break;
      }
      parts.push(ran.output);
      const counted = (ran.output.structured as { done?: number } | undefined)?.done;
      done = before + (counted ?? (ran.output.isError ? 0 : part.length));
      came = ran.came && done === end;
      if (done === end && !came) say(notRun(end, steps.length));
    } catch (error) {
      if (!before) throw error; // nothing ran yet: a plain failure
      say(`${before} of ${steps.length} steps done, then: ${toErrorData(error).message}`);
      parts.push({ content: [], effect: { status: 'unknown' } });
      came = false;
    }
    if (!came) break;
    before = end;
  }
  const last = parts.findLast((part) => part.structured !== undefined);
  const worst = EFFECTS.findLast((status) => parts.some((part) => part.effect?.status === status));
  const effect = !steps.some(sends) ? undefined
    : worst === 'unknown' || done === steps.length ? worst
      : steps.slice(0, done).some(sends) ? 'unknown' : 'failed';
  return {
    content: parts.flatMap((part) => part.content),
    structured: { ...(last?.structured as object | undefined), done, total: steps.length },
    ...(done === 0 && parts.some((part) => part.isError) ? { isError: true } : {}),
    ...(effect ? { effect: { ...parts.findLast((part) => part.effect?.status === effect)?.effect, status: effect } } : {}),
  };
}

