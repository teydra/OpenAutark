// Browser-Ask in the person's browser (Konrad 05.12.2026): the steps of browser.act go to main as one act call, so a run with a
// step that could send, post or pay is cut here: the steps before it run, then the driver describes that step (action
// 'describe', runs nothing), the gate asks (commit-gate.ts), and the step goes out with `expect` – the role and name the
// driver must still find at the click. A declined or timed-out step stops the batch: it and everything after never start.
// Used only when a switch is not open (commitAsks); otherwise tools.ts sends one act call as before.
// Owns: the cutting of a side batch and the merging of its results. Never: decides what a step is or whether it may run.

import type { SideActStep, SideBrowserCall, SideBrowserResult } from '../../shared/model/side-browser.ts';
import type { ToolContext } from '../tools/types.ts';
import { commitVerdict, mayCommit } from './commit-gate.ts';
import { sideCall, type SideOn } from './side.ts';

const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error)).slice(0, 600);

/** Runs `steps` like one act call would, in segments; `submits[i]` is the agent's own mark on step i. */
export async function sideActAsking(
  ctx: ToolContext, steps: readonly SideActStep[], submits: readonly boolean[], on: SideOn, how: Pick<SideBrowserCall, 'motion' | 'pace'>,
): Promise<SideBrowserResult> {
  const total: SideBrowserResult = { ok: true, done: 0 };
  const changes: string[] = [];
  const result = (): SideBrowserResult => ({ ...total, ...(changes.length ? { changes: changes.join('\n') } : {}) });
  const failed = (error: string): SideBrowserResult => ({ ...result(), ok: false, error });
  let pending: SideActStep[] = [];
  let ends: boolean[] = []; // whether a waiting step is the last of the caller's (a draw goes out stroke by stroke)

  /** Runs what waits; false when the batch must stop (`total` then says why). */
  const flush = async (): Promise<boolean> => {
    if (!pending.length) return true;
    const group = pending, last = ends;
    pending = [];
    ends = [];
    let answer: SideBrowserResult;
    try { answer = await sideCall(ctx, { action: 'act', steps: group, ...how, ...on }, true); } catch (error) { Object.assign(total, { ok: false, error: reason(error) }); return false; }
    total.done = (total.done ?? 0) + last.slice(0, answer.done ?? (answer.ok ? group.length : 0)).filter(Boolean).length;
    for (const key of ['tab', 'url', 'title'] as const) if (answer[key] !== undefined) total[key] = answer[key];
    // each segment's note and, when most of the page changed, its whole page – in the order they happened
    for (const part of [answer.changes, answer.text]) if (part) changes.push(part);
    if (answer.humanCheck) total.humanCheck = true;
    if (answer.ok && !answer.timeUp) return true;
    Object.assign(total, { ok: answer.ok, ...(answer.error ? { error: answer.error } : {}), ...(answer.timeUp ? { timeUp: true } : {}), ...(answer.personActive ? { personActive: true } : {}) });
    return false;
  };

  // a stroke presses like a click where it starts, and what is there may only appear with the stroke before it
  const parts = steps.flatMap((step, index) => {
    if (!step.strokes) return [{ step, index, end: true, n: 0, of: 0 }];
    let gone = 0;
    return step.strokes.map((stroke, n) => {
      const one = { ...step, x: stroke.points[0]!.x, y: stroke.points[0]!.y, strokes: [{ ...stroke, t: Math.max(0, stroke.t - gone) }] };
      gone = stroke.t + stroke.d;
      return { step: one, index, end: n === step.strokes!.length - 1, n, of: step.strokes!.length };
    });
  });
  // part way through a drawing the refusal or error says what of it is already on the page
  const partly = (drawn: number, of: number, why: string) => (drawn > 0 ? `Stopped after ${drawn} of ${of} strokes (those are drawn). The next one: ${why}` : why);
  const stopped = (drawn: number, of: number): SideBrowserResult => (total.error ? { ...result(), error: partly(drawn, of, total.error) } : result());
  let last = { n: 0, of: 0 };
  for (const { step, index, end, n, of } of parts) {
    last = { n, of };
    const asked = { action: step.strokes ? 'click' : step.action, ...(step.key ? { key: step.key } : {}), ...(step.value !== undefined ? { value: step.value } : {}), submit: submits[index] === true };
    if (!mayCommit(asked)) { pending.push(step); ends.push(end); continue; }
    if (!(await flush())) return stopped(n - 1, of); // the steps before it come first – and are described right before this one runs
    let verdict: Awaited<ReturnType<typeof commitVerdict>>;
    try {
      verdict = await commitVerdict(ctx, asked, async () => (await sideCall(ctx, { action: 'describe', steps: [step], ...on })).target ?? null);
    } catch (error) {
      return failed(partly(n, of, `BLOCKED – not executed. The step could not be checked before it ran (${reason(error)}). Nothing of this step happened.`));
    }
    if (verdict.blocked) return failed(partly(n, of, verdict.blocked));
    pending.push(verdict.expect ? { ...step, expect: verdict.expect } : step);
    ends.push(end);
  }
  return (await flush()) ? result() : stopped(last.n, last.of);
}
