// How an input recording (input-sequence.ts) goes in, for phone.act and computer.act (type with its handle), and the save of
// a new recording for phone.record_input and computer.record_input. Task 2.1.74, 22.12.2026: a recording is a secret made
// of coordinates that goes wherever coordinates go – any screen, any app, locked or unlocked, with an optional box of the
// agent (input-place.ts). Autark refuses nothing for the screen it finds and asks nobody for one more try: what differs and
// what happened afterwards comes back as information, and the agent decides. One call enters it once. Every record and
// replay is logged in the value (agent, time, device, result), which Settings › Secrets shows (secrets.inputLog).
// owner 21.12.2026 (task 2.1.74): a recorded lock pattern replayed its first move sideways; the pattern is stored as dots
// and drawn through the live dot centres once the screen is still – a phone target asks for that wait (stillFor).
// Owns: that order of steps and the texts agents read. Never: returns, logs or journals a point, a label, a stroke
// count or the value; enters twice in one call.

import { WorkforceError } from '../../shared/errors.ts';
import type { SecretInfo } from '../../shared/model/security.ts';
import type { ToolContext } from '../tools/types.ts';
import { handlesIn, judgeHandles } from './handles.ts';
import { areaWords, changedAfter, isPatternField, placeReplay, type Area } from './input-place.ts';
import { describeInput } from './input-words.ts';
import {
  buildValue, INPUT_KIND, INPUT_TAG, logged, parseInput, serializeInput,
  type Box, type DotsFrom, type InputLogEntry, type InputValue, type PlannedStroke, type RawRecording, type ScreenNow, type Surface,
} from './input-sequence.ts';

/** The place an agent may give a recording: a box on the screen (phone) or in the window (PC), in pixels. */
export const BOX_SCHEMA = {
  type: 'object',
  properties: { x: { type: 'number' }, y: { type: 'number' }, width: { type: 'number', exclusiveMinimum: 0 }, height: { type: 'number', exclusiveMinimum: 0 } },
  required: ['x', 'y', 'width', 'height'], additionalProperties: false,
};

/** What the flow needs of a phone or a PC window. */
export interface InputTarget {
  surface: Surface;
  /** The device the replay runs on (the phone's device id; the PC's device id). */
  device: string;
  /** For texts: "S23 Alex", "this PC". */
  name: string;
  /** Before the first look: brings the lock screen's pattern or keypad up where the recording is one of the lock screen (the
   *  phone wakes and swipes up). A plain reason ends the call: no touch can reach this screen now (it is off). */
  prepare?(value: InputValue): Promise<string | undefined>;
  /** The screen as it is now (size, app, readable elements – compared, never shown); `value` for a size the device cannot read. */
  screen(value: InputValue): Promise<ScreenNow>;
  /** Enters the planned strokes once; `field` and `facts` when it went in another way than planned. */
  enter(strokes: PlannedStroke[], now: ScreenNow): Promise<{ field: Box; facts: string[] } | undefined | void>;
  /** Waits a moment between looks. */
  pause(ms: number): Promise<void>;
  /** Phone (task 2.1.74): the screen is read every `everyMs` until two reads in a row agree in the boxes the replay uses, at
   *  most `maxMs`; the plan uses the last read. Absent (the PC): one read. */
  stillFor?: { everyMs: number; maxMs: number };
}

/** What two reads of a still screen share: its size and the boxes the replay uses – clickable ones, those of the class and
 *  id of a pressed element, and pattern fields. Texts are left out, so a ticking clock does not count. */
export function stillKey(value: Pick<InputValue, 'strokes' | 'elements'>, now: ScreenNow): string {
  const kinds = new Set<string>();
  for (const stroke of value.strokes) {
    const used = [...stroke.p.map((point) => point[3]), ...(stroke.dots ? [stroke.host ?? -1] : [])];
    for (const index of used) { const element = value.elements[index]; if (element) kinds.add(`${element.cls ?? ''}|${element.id ?? ''}`); }
  }
  const boxes = now.nodes
    .filter((node) => node.clickable || isPatternField(node) || [...kinds].some((kind) => { const [cls, id] = kind.split('|'); return (!cls || node.cls === cls) && (!id || node.id === id); }))
    .map((node) => node.b.map(Math.round).join(',')).sort();
  return `${Math.round(now.w)}x${Math.round(now.h)};${now.readable};${boxes.join(';')}`;
}

/** The screen once it stopped moving (see stillFor), else its last read. */
async function stillScreen(value: InputValue, target: InputTarget): Promise<{ now: ScreenNow; still: boolean }> {
  const wait = target.stillFor;
  let last = await target.screen(value);
  for (let waited = 0; wait && waited < wait.maxMs; waited += wait.everyMs) {
    await target.pause(wait.everyMs);
    const next = await target.screen(value);
    if (stillKey(value, next) === stillKey(value, last)) return { now: next, still: true };
    last = next;
  }
  return { now: last, still: !wait };
}

export interface ReplayOutcome { ok: boolean; text: string }

const nowOf = (ctx: ToolContext): number => ctx.services.clock?.now?.() ?? Date.now();
const agentOf = (ctx: ToolContext): string => ctx.agent?.name ?? ctx.agent?.id ?? 'agent';

/** The input recording a typed text stands for: the text is its handle alone. Anything else is typed as text (typedText). */
export function recordingIn(ctx: ToolContext, value: string | undefined): SecretInfo | undefined {
  const id = /^\s*secret:\/\/([A-Za-z0-9_-]{1,128})\s*$/.exec(value ?? '')?.[1];
  const judged = id ? judgeHandles(ctx, [id]) : undefined;
  const info = judged && !('problem' in judged) ? judged.infos[0] : undefined;
  return info?.kind === INPUT_KIND ? info : undefined;
}

/** The input recording a handle names, or a plain refusal (not a handle, not this kind). */
export function inputSecretOf(ctx: ToolContext, handle: string): SecretInfo {
  const ids = handlesIn([handle]);
  if (ids.length !== 1) throw new WorkforceError('bad_request', 'Give one secret:// handle of an input recording (secrets.list shows them with the tag input-sequence).');
  const judged = judgeHandles(ctx, ids);
  if ('problem' in judged) throw new WorkforceError('not_found', judged.problem);
  const info = judged.infos[0];
  if (info.kind !== INPUT_KIND) throw new WorkforceError('bad_request', `secret://${info.id} is not an input recording. phone.act or computer.act (type) types a text secret; box goes only with a recording.`);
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
/** An unlock counts once the phone is still open this many looks later: one that locked again right away was told as open (1.9.12). */
const OPEN_LOOKS = 2;
const LOCKOUT = 'After several wrong patterns or PINs Android itself makes everyone wait before the next one.';

/** A phone that was seen open after the touches, some looks later. */
type Stays = 'open' | 'locked' | 'unread';

async function staysOpen(value: InputValue, target: InputTarget): Promise<Stays> {
  let stays: Stays = 'unread';
  for (let look = 0; look < OPEN_LOOKS; look += 1) {
    await target.pause(LOOK_MS);
    const now = await target.screen(value).catch(() => undefined);
    if (now?.locked) return 'locked';
    stays = now ? 'open' : 'unread';
  }
  return stays;
}

/** What the screen showed after the touches, in words; `ok` false when what the recording is for plainly did not happen. Still locked
 *  is false for every recording: a batch that went on would enter a wrong code again and use up Android's tries (3.1.42). */
function after(value: InputValue, before: ScreenNow, last: ScreenNow | undefined, changed: boolean, stays: Stays | undefined): { ok: boolean; log: string; text: string } {
  if (before.locked) {
    if (stays === 'open') return { ok: true, log: 'the phone unlocked', text: 'The phone is unlocked now.' };
    if (stays === 'locked') return { ok: false, log: 'the phone unlocked and locked again', text: 'The phone opened for a moment and is locked again, so the input was right and something locked it: a new try would end the same way. phone.logcat names what did, where Autark did it (AutarkRelock, "locks: ...").' };
    if (stays === 'unread') return { ok: false, log: 'the phone unlocked; whether it stayed open could not be read', text: 'The phone opened, but whether it stayed open could not be read. phone.status says it; I enter nothing before that.' };
    return { ok: false, log: 'the phone is still locked', text: `The phone is still locked. ${LOCKOUT}` };
  }
  if (before.prompt) {
    return last && !last.prompt ? { ok: true, log: 'Android\'s prompt closed', text: 'Android\'s own prompt has closed.' }
      : { ok: false, log: 'Android\'s prompt still shows', text: `Android's own prompt still shows, so the input was probably wrong${before.fieldHidden ? ', or this Android keeps apps out of the prompt (17 does): then it takes the phone\'s ADB link, or the person enters it' : ''}. ${LOCKOUT}` };
  }
  if (!last) return { ok: true, log: 'the screen could not be read afterwards', text: 'The screen could not be read afterwards.' };
  if (changed) return { ok: true, log: 'the screen changed', text: 'The screen changed.' };
  return { ok: !value.changes, log: 'the screen looks the same', text: `The screen looks the same as before${value.changes ? '; at record time it changed' : ''}.` };
}

/** One replay, start to end (see the header). Throws only for a handle that is no input recording; every other outcome is a result. */
export async function replayInput(ctx: ToolContext, handle: string, target: InputTarget, box?: Area): Promise<ReplayOutcome> {
  const info = inputSecretOf(ctx, handle);
  const vault = ctx.services.secrets;
  const value = parseInput(await vault.use(info.id, ctx.agent.id, target.device, true));
  const log = async (action: InputLogEntry['action'], result: string) => {
    const next = logged(value, { at: nowOf(ctx), agent: agentOf(ctx), device: target.device, action, result });
    // The facts in the description are written anew: one stored before 22.12.2026 says that a replay refuses.
    await vault.save({ id: info.id, label: info.label, kind: INPUT_KIND, value: serializeInput(next), description: describeInput(info.description ?? '', value, value.model ?? (value.device === target.device ? target.name : value.device)) });
  };

  const unready = await target.prepare?.(value);
  if (unready) return { ok: false, text: `Not entered: ${unready} Nothing was touched.` };
  // The lock screen's pattern view slides in: a plan made while it still moves would draw beside its dots (task 2.1.74).
  const { now: before, still } = await stillScreen(value, target);
  const plan = placeReplay(value, before, box, target.surface);
  const facts = (ofPlan: string[]) => [
    ...ofPlan,
    ...(value.surface === target.surface && value.device !== target.device ? [`It was recorded on ${value.model ?? 'another device'}, and this is ${target.name}.`] : []),
    ...(still ? [] : ['The screen was still moving when it went in.']),
  ];

  let went: Awaited<ReturnType<InputTarget['enter']>>;
  try {
    went = await target.enter(plan.strokes, before);
  } catch (error) {
    const why = error instanceof Error ? error.message.slice(0, 320) : 'the device refused the step';
    const sent = !(error instanceof WorkforceError && (error.code === 'conflict' || error.code === 'bad_request') && /nothing was touched/i.test(why));
    await log('replay', `stopped: ${why}`);
    return { ok: false, text: sent ? `It stopped part-way (${why}). Part of it may have reached the screen, so digits of a code may stand in its field already: I look, and empty the field before I enter it again.` : `Not entered: ${why}` };
  }

  // What the screen shows then, looked at a few times for up to AFTER_MS.
  let last: ScreenNow | undefined;
  const settled = () => (last ? (before.locked ? last.locked === false : before.prompt ? !last.prompt : changedAfter(before, last)) : false);
  for (let waited = 0; waited < AFTER_MS && !settled(); waited += LOOK_MS) {
    await target.pause(LOOK_MS);
    last = await target.screen(value).catch(() => undefined) ?? last;
  }
  const stays = before.locked && last?.locked === false ? await staysOpen(value, target) : undefined;
  const outcome = after(value, before, last, settled(), stays);
  await log('replay', `entered once; ${outcome.log}`);
  return { ok: outcome.ok, text: [`Entered secret://${info.id} once, in the field ${areaWords((went || undefined)?.field ?? plan.field)}.`, outcome.text, ...facts((went || undefined)?.facts ?? plan.facts), 'I look at the screen before my next step.'].join(' ') };
}
