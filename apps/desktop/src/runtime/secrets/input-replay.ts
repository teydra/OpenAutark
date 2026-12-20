// The one replay flow of an input recording (input-sequence.ts) for phone.enter_input and computer.enter_input, and the
// save of a new recording for phone.record_input and computer.record_input. owner 06.12.2026: the agent names only
// the handle; Autark checks that the screen is the recorded one ("dass es nicht verrutscht"), enters it once, and looks
// whether the screen changed the way it did at record time. A replay after which the screen looks the same marks the
// secret 'check needed': the next replay needs the person's OK first (on the phone in the bubble, on the PC in Settings ›
// Secrets), so a wrong PIN or pattern is never repeated into a lockout. Every record, replay and refusal is logged in the
// value (agent, time, device, result), which Settings › Secrets shows (secrets.inputLog).
// Owns: that order of steps and the texts agents read. Never: returns, logs or journals a point, a label, a stroke
// count or the value; touches anything before every check passed; tries twice in one call.

import { WorkforceError } from '../../shared/errors.ts';
import type { SecretInfo } from '../../shared/model/security.ts';
import type { ToolContext } from '../tools/types.ts';
import { handlesIn, judgeHandles } from './handles.ts';
import {
  buildValue, describeInput, INPUT_KIND, INPUT_TAG, judgeAfter, logged, NO_LABELS, parseInput, planReplay, serializeInput,
  type InputLogEntry, type InputValue, type PlannedStroke, type RawRecording, type ScreenNow, type Surface,
} from './input-sequence.ts';

/** What the flow needs of a phone or a PC window. */
export interface InputTarget {
  surface: Surface;
  /** The device the replay runs on (the phone's device id; the PC's device id). */
  device: string;
  /** For texts: "S23 Alex", "this PC". */
  name: string;
  /** Before the first look: brings the recorded screen up where the replay can (the phone wakes and swipes up to a recorded lock
   *  screen). A plain reason refuses the replay with nothing touched; undefined goes on to the check. */
  prepare?(value: InputValue): Promise<string | undefined>;
  /** The screen as it is now (size, app, readable elements – compared, never shown); `value` for a size the device cannot read. */
  screen(value: InputValue): Promise<ScreenNow>;
  /** Enters the planned strokes once, with the expectation the device checks itself right before. */
  enter(strokes: PlannedStroke[], value: InputValue, now: ScreenNow): Promise<void>;
  /** The person's OK for one more try after a replay that seemed to fail; undefined: this device cannot ask (the PC). */
  approve?(label: string): Promise<boolean>;
  /** Waits a moment between looks after the replay. */
  pause(ms: number): Promise<void>;
}

export interface ReplayOutcome { ok: boolean; text: string }

const nowOf = (ctx: ToolContext): number => ctx.services.clock?.now?.() ?? Date.now();
const agentOf = (ctx: ToolContext): string => ctx.agent?.name ?? ctx.agent?.id ?? 'agent';

/** The input recording a handle names, or a plain refusal (not a handle, not this kind). */
export function inputSecretOf(ctx: ToolContext, handle: string): SecretInfo {
  const ids = handlesIn([handle]);
  if (ids.length !== 1) throw new WorkforceError('bad_request', 'Give one secret:// handle of an input recording (secrets.list shows them with the tag input-sequence).');
  const judged = judgeHandles(ctx, ids);
  if ('problem' in judged) throw new WorkforceError('not_found', judged.problem);
  const info = judged.infos[0];
  if (info.kind !== INPUT_KIND) throw new WorkforceError('bad_request', `secret://${info.id} is not an input recording. phone.act or computer.act (type) types a text secret.`);
  return info;
}

/** Saves a new recording and returns the handle and the description an agent may read. */
export async function saveRecording(ctx: ToolContext, args: { name: string; description: string }, raw: RawRecording,
  meta: { surface: Surface; device: string; model?: string; deviceName: string }): Promise<{ secret: string; description: string }> {
  const value = buildValue(raw, { ...meta, at: nowOf(ctx), agent: agentOf(ctx) });
  const description = describeInput(args.description, value, meta.deviceName);
  const saved = await ctx.services.secrets.save({
    label: args.name.trim().slice(0, 120), kind: INPUT_KIND, value: serializeInput(value), description, tags: [INPUT_TAG], route: 'logins',
    ...(ctx.agent?.id ? { createdBy: ctx.agent.id } : {}),
  });
  return { secret: `secret://${saved.id}`, description };
}

const AFTER_MS = 3_000;
const LOOK_MS = 700;

/** One replay, start to end (see the header). Throws only for a handle that is no input recording; every other outcome is a result. */
export async function replayInput(ctx: ToolContext, handle: string, target: InputTarget): Promise<ReplayOutcome> {
  const info = inputSecretOf(ctx, handle);
  const vault = ctx.services.secrets;
  let value = parseInput(await vault.use(info.id, ctx.agent.id, target.device, true));
  const withLog = (action: InputLogEntry['action'], result: string, status = value.status): InputValue =>
    logged({ ...value, status }, { at: nowOf(ctx), agent: agentOf(ctx), device: target.device, action, result });
  const store = (next: InputValue) => vault.save({ id: info.id, label: info.label, kind: INPUT_KIND, value: serializeInput(next) });
  const refuse = async (reason: string, log = true): Promise<ReplayOutcome> => {
    if (log) await store(withLog('refused', reason));
    return { ok: false, text: `Not entered: ${reason} Nothing was touched.` };
  };

  if (value.surface !== target.surface) return refuse(`it was recorded on ${value.surface === 'android' ? 'a phone' : 'a PC'}; use ${value.surface === 'android' ? 'phone.enter_input' : 'computer.enter_input'}.`, false);
  if (value.device !== target.device) return refuse(`it was recorded on ${value.model ?? value.device}, and this is ${target.name}. An input recording replays only on the device it was recorded on.`);
  if (value.status === 'check') {
    if (!target.approve) return refuse('the last replay looked like it did not work, so the person allows one more try first (Settings › Secrets › this entry), or records it again.');
    const yes = await target.approve(info.label);
    if (!yes) return refuse('the last replay looked like it did not work, and the person did not OK another try on the phone.');
    value = withLog('approved', 'the person allowed one more try');
  }

  const unready = await target.prepare?.(value);
  if (unready) return refuse(unready, false);
  const before = await target.screen(value);
  const plan = planReplay(value, before);
  if (!plan.ok) return refuse(plan.reason);

  try {
    await target.enter(plan.strokes, value, before);
  } catch (error) {
    // Part of it may have reached the screen: the next replay waits for the person's OK, like after a miss.
    const why = error instanceof Error ? error.message.slice(0, 200) : 'the device refused the step';
    const sent = !(error instanceof WorkforceError && (error.code === 'conflict' || error.code === 'bad_request') && /nothing was touched/i.test(why));
    await store(withLog('replay', `stopped: ${why}`, sent ? 'check' : value.status));
    return { ok: false, text: sent
      ? `The replay stopped part-way (${why}). Part of it may have reached the screen, so the next replay waits for the person's OK. I do not try again now.`
      : `Not entered: ${why}` };
  }

  // Did the screen change the way it did at record time? Looked at a few times for up to AFTER_MS.
  let changed = false;
  for (let waited = 0; waited < AFTER_MS && !changed; waited += LOOK_MS) {
    await target.pause(LOOK_MS);
    const after = await target.screen(value).catch(() => undefined);
    if (after && judgeAfter(value, before, after) === 'changed') changed = true;
  }
  const moved = plan.moved ? ' The layout had shifted a little; each point went onto its recorded element.' : '';
  const unchecked = plan.layoutChecked ? '' : ' The layout was not readable at record time, so only the app and the screen size were checked.';
  const unlabeled = plan.labelsChecked ? '' : ` ${NO_LABELS}`;
  if (value.changes && !changed) {
    await store(withLog('replay', 'entered once; the screen still looks the same – marked check needed', 'check'));
    return { ok: false, text: `Entered once, but the screen still looks the same as before, so it probably did not work (a wrong or changed input, or this screen ignores automated input).${moved}${unlabeled} I do not try again: the next replay of secret://${info.id} needs the person's OK first. I tell the person in one line.` };
  }
  await store(withLog('replay', changed ? 'entered once; the screen changed' : 'entered once', 'ready'));
  return { ok: true, text: `Entered secret://${info.id} once.${changed ? ' The screen changed, as it did at record time.' : ''}${moved}${unchecked}${unlabeled} I look at the screen before my next step.` };
}
