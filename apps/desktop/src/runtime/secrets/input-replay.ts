// The one replay flow of an input recording (input-sequence.ts) for phone.enter_input and computer.enter_input, and the
// save of a new recording for phone.record_input and computer.record_input. owner 06.12.2026: the agent names only
// the handle; Autark checks that the screen is the recorded one ("dass es nicht verrutscht"), enters it once, and looks
// whether the screen changed the way it did at record time. A replay after which the screen looks the same marks the
// secret 'check needed': the next replay needs the person's OK first (on the phone in the bubble, on the PC in Settings ›
// Secrets), so a wrong PIN or pattern is never repeated into a lockout. Every record, replay and refusal is logged in the
// value (agent, time, device, result), which Settings › Secrets shows (secrets.inputLog).
// owner 21.12.2026 (task 2.1.74): a recorded lock pattern replayed its first move sideways; the pattern is stored as dots
// and replayed through the live dot centres once the screen is still – a phone target asks for that wait (stillFor).
// Owns: that order of steps and the texts agents read. Never: returns, logs or journals a point, a label, a stroke
// count or the value; touches anything before every check passed; tries twice in one call.

import { WorkforceError } from '../../shared/errors.ts';
import type { SecretInfo } from '../../shared/model/security.ts';
import type { ToolContext } from '../tools/types.ts';
import { handlesIn, judgeHandles } from './handles.ts';
import {
  buildValue, describeInput, INPUT_KIND, INPUT_TAG, judgeAfter, logged, NO_LABELS, parseInput, planReplay, serializeInput,
  type DotsFrom, type InputLogEntry, type InputValue, type PlannedStroke, type RawRecording, type ScreenNow, type Surface,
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
  /** Phone (task 2.1.74): the screen is read every `everyMs` until two reads in a row agree in the boxes the replay uses, at
   *  most `maxMs`; the plan uses the second of the two. Absent (the PC): one read. */
  stillFor?: { everyMs: number; maxMs: number };
}

/** What two reads of a still screen share: its size and the boxes the replay uses – clickable ones (the fingerprint) and
 *  those of the class and id of a pressed element or pattern view. Texts are left out, so a ticking clock does not count. */
export function stillKey(value: Pick<InputValue, 'strokes' | 'elements'>, now: ScreenNow): string {
  const kinds = new Set<string>();
  for (const stroke of value.strokes) {
    const used = [...stroke.p.map((point) => point[3]), ...(stroke.dots ? [stroke.host ?? -1] : [])];
    for (const index of used) { const element = value.elements[index]; if (element) kinds.add(`${element.cls ?? ''}|${element.id ?? ''}`); }
  }
  const boxes = now.nodes
    .filter((node) => node.clickable || [...kinds].some((kind) => { const [cls, id] = kind.split('|'); return (!cls || node.cls === cls) && (!id || node.id === id); }))
    .map((node) => node.b.map(Math.round).join(',')).sort();
  return `${Math.round(now.w)}x${Math.round(now.h)};${now.readable};${boxes.join(';')}`;
}

/** The screen once it stopped moving (see stillFor), or undefined when it kept moving for the whole time. */
async function stillScreen(value: InputValue, target: InputTarget, still: { everyMs: number; maxMs: number }): Promise<ScreenNow | undefined> {
  let last = await target.screen(value);
  for (let waited = 0; waited < still.maxMs; waited += still.everyMs) {
    await target.pause(still.everyMs);
    const next = await target.screen(value);
    if (stillKey(value, next) === stillKey(value, last)) return next;
    last = next;
  }
  return undefined;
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
  meta: { surface: Surface; device: string; model?: string; deviceName: string }): Promise<{ secret: string; description: string; dotsFrom?: DotsFrom }> {
  const value = buildValue(raw, { ...meta, at: nowOf(ctx), agent: agentOf(ctx) });
  const description = describeInput(args.description, value, meta.deviceName);
  const saved = await ctx.services.secrets.save({
    label: args.name.trim().slice(0, 120), kind: INPUT_KIND, value: serializeInput(value), description, tags: [INPUT_TAG], route: 'logins',
    ...(ctx.agent?.id ? { createdBy: ctx.agent.id } : {}),
  });
  return { secret: `secret://${saved.id}`, description, ...(value.dotsFrom ? { dotsFrom: value.dotsFrom } : {}) };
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
  // The lock screen's pattern view slides in: a plan made while it still moves would draw beside its dots (task 2.1.74).
  const before = target.stillFor ? await stillScreen(value, target, target.stillFor) : await target.screen(value);
  if (!before) {
    await store(withLog('refused', 'the screen kept moving'));
    return { ok: false, text: `The screen kept moving, so nothing was entered. The ${value.surface === 'android' ? 'phone' : 'window'} did not show a still layout within ${Math.round(target.stillFor!.maxMs / 1000)} s (an animation, a video or a screen that keeps changing). Nothing was touched; once the screen the description names is still, I call again.` };
  }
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
  // A lock-screen recording worked only when the phone was seen unlocked (judgeAfter); each wrong try counts toward a lockout.
  const lock = value.surface === 'android' && value.locked === true;
  if (lock && !changed) {
    await store(withLog('replay', 'entered once; the phone is still locked or its lock could not be read – marked check needed', 'check'));
    return { ok: false, text: `Entered once, but the phone was not seen unlocked afterwards (still locked, or its lock could not be read), so it probably did not work (a wrong or changed input, or the lock screen ignored automated input).${moved}${unlabeled} Each wrong try counts toward the phone's lockout, so I do not try again: the next replay of secret://${info.id} needs the person's OK first. I tell the person in one line.` };
  }
  if (value.changes && !changed) {
    await store(withLog('replay', 'entered once; the screen still looks the same – marked check needed', 'check'));
    return { ok: false, text: `Entered once, but the screen still looks the same as before, so it probably did not work (a wrong or changed input, or this screen ignores automated input).${moved}${unlabeled} I do not try again: the next replay of secret://${info.id} needs the person's OK first. I tell the person in one line.` };
  }
  await store(withLog('replay', changed ? 'entered once; the screen changed' : 'entered once', 'ready'));
  return { ok: true, text: `Entered secret://${info.id} once.${changed ? ' The screen changed, as it did at record time.' : ''}${moved}${unchecked}${unlabeled} I look at the screen before my next step.` };
}
