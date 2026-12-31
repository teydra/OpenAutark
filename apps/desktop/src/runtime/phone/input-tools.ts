// phone.record_input, and how a recording goes in on the phone (owner 06.12.2026: "irgendwas zeichnen oder so, was ich
// nicht will, dass die KI das sieht … deswegen gehört das zum Secrets-Katalog"). The person records their own taps, swipes
// or lock pattern once while the phone shows its red recording bar; Autark stores them as a secret of kind input-sequence
// and the agent gets the handle and a description, never the points. Task 2.1.74, 22.12.2026: the handle goes into
// phone.act (type) on any screen, with an optional box; phone.enter_input is the same step under its older name. It goes
// through the Autark app only (ADB phones: drivers.ts refuses).
// owner 21.12.2026 (task 2.1.74): a pattern is stored as dots and drawn through the live dot centres once the screen is
// still. The person's touches work normally while the bar records; they end with Save (Pause, ✕ discards).
// Android's own prompt over an app keeps the app out since Android 17: there the entry goes over the phone's ADB link, which
// prompt-over-adb.ts settles at the first look, before any touch.
// Owns: the two tools' schemas and texts, reading the phone's screen into ScreenNow, bringing the lock screen's or the prompt's pattern up.
// Never: returns or logs a point, a label or the value; reads the screen tree into an output.

import { WorkforceError } from '../../shared/errors.ts';
import type { ActionDescription, ToolContext, ToolDef, ToolOutput } from '../tools/types.ts';
import { failure, text } from '../tools/types.ts';
import { defineTool } from '../tools/builtin/util.ts';
import { RECORD_SECONDS, type Box, type InputValue, type ScreenNow } from '../secrets/input-sequence.ts';
import { placeReplay, type Area } from '../secrets/input-place.ts';
import { BOX_SCHEMA, replayInput, saveRecording, inputSecretOf, type InputTarget } from '../secrets/input-replay.ts';
import { withHandles, judgeHandles, handlesIn } from '../secrets/handles.ts';
import type { PhoneDriver, PhonePromptLink, PhoneTree, PromptLook } from './driver.ts';
import { credentialButton, promptField, promptInput } from './prompt-input.ts';
import { PHONE_LINKED } from './linked.ts';
import { personStep, phone } from './step.ts';
import { darkTarget } from './dark.ts';
import { COVERED } from './lock-words.ts';

const SECRET = { type: 'string', minLength: 10, maxLength: 200, description: 'The secret://… handle of the recording.' };
/** The wake and the look after it: the lock screen needs a moment before it takes a swipe, then it is looked at every LOOK_MS up to LOCK_WAIT_MS. */
const WAKE_MS = 600, LOOK_MS = 500, LOCK_WAIT_MS = 5_000;
/** A phone busy waking up can drop the swipe: once more after this long, on a lock screen that can be read and shows no field. */
const SWIPE_AGAIN_MS = 2_000;
/** Before a replay is planned the screen is read every STILL_EVERY_MS until two reads agree, at most STILL_MAX_MS. */
export const STILL_EVERY_MS = 300, STILL_MAX_MS = 3_000;

/**
 * Android's own prompt over an app: its fields on Android 14 and 16, its sheet on 17, which hides the field from Autark (emulator
 * proof 22.12.2026). The phone's `biometric` misses the prompt when it opens straight onto them.
 */
const PROMPT_FIELD = /^com\.android\.systemui:id\/(lock(Pattern|Password)|compose_credential_view)$/;
const PROMPT_SHEET = /:id\/compose_credential_view$/;

/** A clickable node's label: its own text or description, else the first labelled node inside it (as the phone records it). */
export function screenNodes(tree: Pick<PhoneTree, 'nodes'>): ScreenNow['nodes'] {
  const nodes = tree.nodes ?? [];
  const inside = (node: number, ancestor: number) => {
    for (let at = nodes[node]?.parent ?? -1, hops = 0; at >= 0 && hops < 200; at = nodes[at]?.parent ?? -1, hops++) if (at === ancestor) return true;
    return false;
  };
  const own = (index: number) => (nodes[index]?.text?.trim() || nodes[index]?.desc?.trim() || undefined);
  const out: ScreenNow['nodes'] = [];
  nodes.forEach((node, index) => {
    if (!node.bounds) return;
    const [l, t, r, b] = node.bounds;
    if (!(r > l && b > t)) return;
    let label = own(index);
    if (!label && node.clickable) {
      for (let next = index + 1; next < nodes.length && !label; next++) if (inside(next, index)) label = own(next);
    }
    out.push({ ...(node.cls ? { cls: node.cls } : {}), ...(node.id ? { id: node.id } : {}), b: [l, t, r, b] as Box, ...(label ? { label } : {}), ...(node.clickable ? { clickable: true } : {}), ...(node.password ? { password: true } : {}) });
  });
  return out;
}

export function phoneInputTools(adb: PhoneDriver): ToolDef[] {
  const step = personStep; // the person's own touches, on the screen they made them on
  const nameOf = async (serial: string) => (await adb.devices().catch(() => [])).find((device) => device.serial === serial)?.model;

  const record = defineTool<{ name: string; description: string; serial?: string }>({
    name: 'phone.record_input',
    description: `Records the person's private taps, swipes or lock pattern on the phone as a secret I never see. It is for a lock pattern, a PIN keypad, a drawing. A small red bar shows; the person gets the screen in front of them (for an unlock code the phone is locked first), taps Start (${RECORD_SECONDS} s), enters it and taps Save. Their touches work normally while it records; Pause holds the recording until Resume, ✕ discards, "Try again" restarts. Only Start to Save is recorded, a lock pattern as its dots. I get the secret:// handle and a description; phone.act (type) with that handle enters it on any screen. A secret that is text goes into secrets.save.`,
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 2, maxLength: 120, description: 'Its name in the catalog, e.g. "S9 unlock pattern".' },
        description: { type: 'string', minLength: 10, maxLength: 1500, description: 'The app or screen and its layout in words, so that I find its screen again ("Lock screen of the S9, 3×3 pattern dots in the lower half"); the input itself stays out.' },
      },
      required: ['name', 'description'],
      additionalProperties: false,
    },
    category: 'device', remote: true, onPhone: true,
    needs: { gate: 'phone' },
    // The person's own touches go on to the app in front, as they make them.
    describe: (args, ctx) => phone(`Record a private input on the phone as "${String(args.name).slice(0, 60)}"`, ctx, false),
    async run(args, ctx) {
      if (!adb.record) return failure('Input recordings work through the Autark app with phone use on. Nothing was recorded.');
      // A dark phone is fine: the bar waits for the person (they lock it first for an unlock code and wake it themselves).
      const state = await adb.state(args.serial, step(ctx)).catch(() => undefined);
      ctx.status('recording on the phone – the person does it now');
      let raw;
      try {
        raw = await adb.record(state?.serial ?? args.serial, step(ctx));
      } catch (error) {
        // Each end says what it was (09.12.2026: one "✕ or stopped" for all of them hid why three runs ended).
        if (ctx.signal?.aborted) return failure('My task stopped while the person was recording (a new message or another call ended it), not the person. Nothing was recorded.');
        if (error instanceof WorkforceError && error.code === 'cancelled') {
          if (/tapped ✕/.test(error.message)) return failure('The person tapped ✕. Nothing was recorded.');
          return failure(`${/^Cancelled\.?$/.test(error.message) ? 'The recording was stopped by the task or the link, not by the person.' : error.message.slice(0, 300)} Nothing was recorded.`);
        }
        if (error instanceof WorkforceError && error.code === 'timeout') {
          // 'Save' since 2.1.74; 'Stop' from an older Autark app.
          const said = /^No (Start|Save|Stop) within \d+ s(?: in all)?\./.exec(error.message)?.[0] ?? `No Start or Save within ${RECORD_SECONDS} s.`;
          return failure(`${said} Nothing was recorded; I ask the person once more only if they still want it.`);
        }
        // The phone kept nothing: ✓ without a touch, or a touch the app got and the recording missed (review 06.12.2026).
        if (error instanceof WorkforceError && error.code === 'conflict') return failure(`${error.message.slice(0, 300)} I tell the person in one line; nothing was stored.`);
        throw error;
      }
      const model = await nameOf(raw.serial);
      const saved = await saveRecording(ctx, args, raw, { surface: 'android', device: raw.serial, ...(model ? { model } : {}), deviceName: model ?? raw.serial });
      // dotsFrom is a word about how the phone read a pattern – never its dots, their count or order.
      const from = { cells: "the pattern view's cells", announcements: "the pattern view's announcements (it gave no cell list)", touch: "the person's finger path over the pattern, mapped onto its dots (the view exposes no dots)" } as const;
      const dots = saved.dotsFrom ? `\nThe lock pattern's dots were read from ${from[saved.dotsFrom]} (dotsFrom: ${saved.dotsFrom}).` : '';
      return { ...text(`Stored the person's input as ${saved.secret}. I never see it; phone.act (type) with this handle as value enters it once on any screen.${dots}\nDescription:\n${saved.description}`), structured: { secret: saved.secret, ...(saved.dotsFrom ? { dotsFrom: saved.dotsFrom } : {}) } };
    },
  });

  const enter = defineTool<{ secret: string; box?: Area; serial?: string }>({
    name: 'phone.enter_input', hidden: 'phone.act',
    description: 'Enters a stored input recording on the phone by its secret:// handle, once, as phone.act (type) does with that handle as value.',
    inputSchema: { type: 'object', properties: { secret: SECRET, box: BOX_SCHEMA }, required: ['secret'], additionalProperties: false },
    category: 'device', remote: true, onPhone: true,
    needs: { gate: 'phone' }, waitsOn: 'phone',
    describe: (args, ctx) => describeEntry(ctx, String(args.secret ?? '')),
    run: (args, ctx) => enterOnPhone(adb, ctx, args),
  });

  return [record, enter].map((tool) => ({ ...tool, worksWhen: PHONE_LINKED }));
}

/** What the person reads before a recording goes in on the phone. */
export const describeEntry = (ctx: ToolContext, secret: string): ActionDescription =>
  withHandles(phone('Enter a stored input recording on the phone', ctx, false), judgeHandles(ctx, handlesIn([secret])), 'entered on the phone, never shown');

/** Enters a recording once on the phone's screen as it is (secrets/input-replay.ts), in `box` when the agent names one. */
export async function enterOnPhone(adb: PhoneDriver & PhonePromptLink, ctx: ToolContext, args: { secret: string; box?: Area; serial?: string }): Promise<ToolOutput> {
  const step = personStep;
  const info = inputSecretOf(ctx, args.secret);
  if (!adb.gesture) return failure('Input recordings work through the Autark app with phone use on. Nothing was touched.');
  const { serial } = await adb.state(args.serial, step(ctx));
  const model = (await adb.devices().catch(() => [])).find((device) => device.serial === serial)?.model;
  const over = adb.overPrompt?.(serial, step(ctx));
  let way: PromptLook | undefined; // who gets into Android's prompt, while it shows
  let recording: InputValue | undefined, entered = false;
  let opened = false; // it unlocked the phone, which is open under the black cover now
  const target: InputTarget = {
    surface: 'android', device: serial, name: model ?? serial,
    async prepare(value) {
      const now = await adb.state(serial, step(ctx));
      // What the lock screen takes: a recording made there, or a pattern wherever it was drawn.
      const ofLock = value.surface === 'android' && (value.locked === true || value.strokes.some((stroke) => stroke.dots));
      if (!ofLock && !now.interactive) return 'the phone screen is off. phone.act (press wake) turns it on for me under a black cover (press wakeup: for the person too; the lock stays), or the person does; then I call again.';
      if (ofLock && now.interactive && !now.locked && now.biometric) await openCredential(value);
      if (!ofLock || (now.interactive && !now.locked)) return undefined;
      // The lock screen's own pattern or keypad: wake the phone if dark, swipe up, wait for it (≤ 5 s). Some phones wake straight
      // onto it: a swipe there would press keys or draw a wrong pattern (counts toward the lockout).
      const shows = async () => placeReplay(value, await this.screen(value)).found;
      const there = () => shows().catch(() => false);
      if (now.interactive && await there()) return undefined;
      if (!now.interactive) {
        // 2.1.98: under the black cover nobody sees it, so a phone kept dark takes it too. An app before that key, or an Android that
        // refuses the cover, is lit as before – never a phone set to stay dark (8-1.2): the person unlocks it, or lifts screenDark.
        const covered = await adb.key(serial, 'wake', step(ctx)).then(() => true, (error: unknown) => {
          if (error instanceof WorkforceError && (error.code === 'bad_request' || error.code === 'unavailable')) return false;
          throw error;
        });
        if (!covered) {
          if (await darkTarget(adb, serial, ctx)) return 'the phone is set to keep its screen dark (screenDark), so I do not wake it. The person wakes or unlocks it, then I call again.';
          await adb.key(serial, 'wakeup', step(ctx));
        }
        await this.pause(WAKE_MS);
        if (await there()) return undefined;
      }
      const { w, h } = value.screen;
      const up = () => adb.swipe(serial, { x: Math.round(w / 2), y: Math.round(h * 0.8) }, { x: Math.round(w / 2), y: Math.round(h * 0.3) }, 300, step(ctx));
      await up();
      for (let waited = 0; waited < LOCK_WAIT_MS; waited += LOOK_MS) {
        await this.pause(LOOK_MS);
        if (await there()) return undefined;
        if (waited + LOOK_MS === SWIPE_AGAIN_MS && (await this.screen(value).catch(() => undefined))?.readable) await up();
      }
      return undefined; // not seen: it goes to its recorded place, and the answer says so (input-place.ts facts)
    },
    async screen(value) {
      const now = await adb.state(serial, step(ctx));
      const tree = await adb.uiTree(serial, step(ctx)).catch(() => undefined);
      const nodes = tree ? screenNodes(tree) : [];
      // Without a tree (an unreadable lock screen) the phone itself compares the size right before the gesture (PhoneExpect).
      const size = tree?.screen ? { w: tree.screen.width, h: tree.screen.height } : { w: value.screen.w, h: value.screen.h };
      const prompt = !now.locked && (now.biometric || nodes.some((node) => PROMPT_FIELD.test(node.id ?? '')));
      const here = { ...size, ...(now.front?.pkg ? { app: now.front.pkg } : {}), locked: now.locked, readable: nodes.length > 0, nodes };
      if (!prompt) return here;
      recording = value;
      // After the entry only its end counts, and the app sees that itself.
      const seen = promptField(nodes) ? 'field' : nodes.some((node) => PROMPT_SHEET.test(node.id ?? '')) ? 'sheet' : 'nothing';
      if (over && !entered) way = await over.look(seen);
      if (way?.by === 'adb') return { ...here, prompt, w: way.width, h: way.height, readable: way.nodes.length > 0, nodes: screenNodes(way) };
      return { ...here, prompt, ...((way ? way.by === 'app' && way.hidden : seen === 'sheet') ? { fieldHidden: true } : {}) };
    },
    // Only the size it was planned for: the phone stops when it turned in between; the app and the lock are the agent's matter.
    async enter(strokes, now) {
      if (!now.prompt || !way || way.by === 'app') {
        const went = await adb.gesture!(serial, strokes, { width: Math.round(now.w), height: Math.round(now.h) }, step(ctx));
        opened = (went || undefined)?.dark === true;
        return undefined;
      }
      if (way.by === 'nobody') throw new WorkforceError('conflict', `${way.why} Nothing was touched.`);
      const input = promptInput(recording!, now, strokes);
      if (!input) throw new WorkforceError('conflict', 'Android\'s prompt shows no field this recording goes into. Nothing was touched.');
      entered = true;
      await over!.enter(input, { width: now.w, height: now.h });
      return input.op === 'keys' ? { field: input.field, facts: ['The prompt takes its code from the keyboard, so it went in as keys.'] } : undefined;
    },
    pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    // Task 2.1.74: the lock screen's pattern view slides in; the plan waits for two equal reads in a row.
    stillFor: { everyMs: STILL_EVERY_MS, maxMs: STILL_MAX_MS },
  };
  /** With a fingerprint set up the prompt opens on that: its own button brings the pattern or PIN, as the person would tap it. */
  async function openCredential(value: InputValue): Promise<void> {
    const now = await target.screen(value);
    const button = promptField(now.nodes) ? undefined : credentialButton(now.nodes);
    if (!button || way?.by === 'nobody') return;
    const at = { x: Math.round((button.b[0] + button.b[2]) / 2), y: Math.round((button.b[1] + button.b[3]) / 2) };
    if (way?.by === 'adb') await over!.enter({ op: 'draw', field: button.b, strokes: [{ t: 0, d: 60, points: [at] }] }, { width: now.w, height: now.h });
    else await adb.tap(serial, at.x, at.y, step(ctx));
    for (let waited = 0; waited < LOCK_WAIT_MS; waited += LOOK_MS) {
      await target.pause(LOOK_MS);
      if (promptField((await target.screen(value)).nodes)) return;
    }
  }
  ctx.status('entering a stored input on the phone');
  const outcome = await replayInput(ctx, `secret://${info.id}`, target, args.box).finally(() => over?.close());
  const said = opened && outcome.ok ? `${outcome.text} ${COVERED}` : outcome.text; // open and covered are two things: only a phone that stayed open is told as open
  return outcome.ok ? text(said) : failure(said);
}
