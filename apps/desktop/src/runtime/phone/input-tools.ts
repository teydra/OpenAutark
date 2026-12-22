// phone.record_input and phone.enter_input – input secrets on the phone (owner 06.12.2026: "irgendwas zeichnen oder
// so, was ich nicht will, dass die KI das sieht … deswegen gehört das zum Secrets-Katalog"). The person records their own
// taps or swipes once while the phone shows its red recording bar; Autark stores them as a secret of kind input-sequence
// and the agent gets the handle and a description, never the points. A replay names the handle; Autark checks the screen
// (secrets/input-replay.ts) and enters it once, through the Autark app only (ADB phones: drivers.ts refuses).
// owner 21.12.2026 (task 2.1.74): a recorded lock pattern replayed its first move sideways; the pattern is stored as dots
// and replayed through the live dot centres once the screen is still. The person's touches work normally while the bar
// records; they end with Save (Pause holds the recording until Resume, ✕ discards).
// Owns: the two tools' schemas and texts, reading the phone's screen into ScreenNow. Never: returns or logs a point, a
// label or the value; reads the screen tree into an output.

import { WorkforceError } from '../../shared/errors.ts';
import type { ToolDef } from '../tools/types.ts';
import { failure, text } from '../tools/types.ts';
import { defineTool } from '../tools/builtin/util.ts';
import { RECORD_SECONDS, planReplay, type Box, type ScreenNow } from '../secrets/input-sequence.ts';
import { replayInput, saveRecording, inputSecretOf, type InputTarget } from '../secrets/input-replay.ts';
import { withHandles, judgeHandles, handlesIn } from '../secrets/handles.ts';
import type { PhoneDriver, PhoneStepOptions, PhoneTree } from './driver.ts';
import { PHONE_LINKED } from './linked.ts';
import { personStep, phone } from './step.ts';
import { darkTarget } from './dark.ts';

const SECRET = { type: 'string', minLength: 10, maxLength: 200, description: 'The secret://… handle of the recording.' };
/** The wake and the look after it: the lock screen needs a moment before it takes a swipe, then it is looked at every LOOK_MS up to LOCK_WAIT_MS. */
const WAKE_MS = 600, LOOK_MS = 500, LOCK_WAIT_MS = 5_000;
/** Before a replay is planned the screen must stand still: read every STILL_EVERY_MS until two reads agree, at most STILL_MAX_MS. */
export const STILL_EVERY_MS = 300, STILL_MAX_MS = 3_000;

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
    out.push({ ...(node.cls ? { cls: node.cls } : {}), ...(node.id ? { id: node.id } : {}), b: [l, t, r, b] as Box, ...(label ? { label } : {}), ...(node.clickable ? { clickable: true } : {}) });
  });
  return out;
}

export function phoneInputTools(adb: PhoneDriver): ToolDef[] {
  const step = personStep; // the person's own touches, on the screen they made them on
  const nameOf = async (serial: string) => (await adb.devices().catch(() => [])).find((device) => device.serial === serial)?.model;

  const record = defineTool<{ name: string; description: string; serial?: string }>({
    name: 'phone.record_input',
    description: `Records the person's private taps, swipes or lock pattern on the phone as a secret I never see. It is for a lock pattern, a PIN keypad, a drawing. A small red bar shows; the person gets the screen in front of them (for an unlock code the phone is locked first), taps Start (${RECORD_SECONDS} s), enters it and taps Save. Their touches work normally while it records; Pause holds the recording until Resume, ✕ discards, "Try again" restarts. Only Start to Save is recorded, a lock pattern as its dots. I get the secret:// handle and a description, and phone.enter_input replays it. A secret that is text goes into secrets.save.`,
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 2, maxLength: 120, description: 'Its name in the catalog, e.g. "S9 unlock pattern".' },
        description: { type: 'string', minLength: 10, maxLength: 1500, description: 'The app or screen and its layout in words, so that a later replay finds the same screen ("Lock screen of the S9, 3×3 pattern dots in the lower half"); the input itself stays out.' },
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
      return { ...text(`Stored the person's input as ${saved.secret}. I never see it; phone.enter_input with this handle enters it once after checking the screen.${dots}\nDescription:\n${saved.description}`), structured: { secret: saved.secret, ...(saved.dotsFrom ? { dotsFrom: saved.dotsFrom } : {}) } };
    },
  });

  const enter = defineTool<{ secret: string; serial?: string }>({
    name: 'phone.enter_input',
    description: "Enters a stored input recording on the phone by its secret:// handle, once. phone.record_input makes such a recording; for an unlock this tool wakes the phone and swipes up itself. It waits until the screen stops moving, checks that it shows the recorded screen (size, app, the buttons' places and labels) and touches nothing when they differ, as with a moved layout or a shuffled keypad; a lock pattern is drawn through the dot centres the pattern shows then. After a try that seemed to fail, the next one needs the person's ✓ in the bubble.",
    inputSchema: { type: 'object', properties: { secret: SECRET }, required: ['secret'], additionalProperties: false },
    category: 'device', remote: true, onPhone: true,
    needs: { gate: 'phone' }, waitsOn: 'phone',
    describe: (args, ctx) => withHandles(phone('Enter a stored input recording on the phone', ctx, false), judgeHandles(ctx, handlesIn([String(args.secret ?? '')])), 'entered on the phone, never shown'),
    async run(args, ctx) {
      const info = inputSecretOf(ctx, args.secret);
      if (!adb.gesture) return failure('Input recordings work through the Autark app with phone use on. Nothing was touched.');
      const state = await adb.state(args.serial, step(ctx));
      const serial = state.serial;
      const model = await nameOf(serial);
      const target: InputTarget = {
        surface: 'android', device: serial, name: model ?? serial,
        async prepare(value) {
          const now = await adb.state(serial, step(ctx));
          // Another recording on a dark screen: the person turns it on, as before. Nothing is touched.
          if (!value.locked) return now.interactive ? undefined : 'the phone screen is off. The person turns it on, or phone.act (press wakeup) lights it (the lock stays), then I call again.';
          if (now.interactive && !now.locked) return undefined; // unlocked: the check below says so plainly
          const look = async () => planReplay(value, await this.screen(value));
          const shows = async () => (await look()).ok;
          if (now.interactive && await shows().catch(() => false)) return undefined;
          // A recording made on the lock screen: wake it if dark, swipe up to the keypad or the pattern, wait for it (≤ 5 s).
          // Some phones wake straight onto the keypad: a swipe there would press keys or draw a wrong pattern (counts toward lockout).
          if (!now.interactive) {
            // 8-1.2: a phone set to stay dark is never woken; the person unlocks it, or lifts screenDark.
            if (await darkTarget(adb, serial, ctx)) return 'the phone is set to keep its screen dark (screenDark), so I do not wake it. The person wakes or unlocks it, then I call again.';
            await adb.key(serial, 'wakeup', step(ctx));
            await this.pause(WAKE_MS);
            if (await shows().catch(() => false)) return undefined;
          }
          const { w, h } = value.screen;
          await adb.swipe(serial, { x: Math.round(w / 2), y: Math.round(h * 0.8) }, { x: Math.round(w / 2), y: Math.round(h * 0.3) }, 300, step(ctx));
          for (let waited = 0; waited < LOCK_WAIT_MS; waited += LOOK_MS) {
            await this.pause(LOOK_MS);
            if (await shows().catch(() => false)) return undefined;
          }
          // Not there after 5 s: no keypad is a plain reason; a screen that is there but wrong (size, app, shuffled keys) the check below names itself.
          const last = await look().catch(() => undefined);
          return !last || (!last.ok && (last.code === 'unreadable' || last.code === 'layout')) ? 'the lock screen did not show the keypad within 5 s.' : undefined;
        },
        async screen(value) {
          const now = await adb.state(serial, step(ctx));
          const tree = await adb.uiTree(serial, step(ctx)).catch(() => undefined);
          const nodes = tree ? screenNodes(tree) : [];
          // Without a tree (an unreadable lock screen) the phone itself checks the size right before the gesture (PhoneExpect).
          const size = tree?.screen ? { w: tree.screen.width, h: tree.screen.height } : { w: value.screen.w, h: value.screen.h };
          return { ...size, ...(now.front?.pkg ? { app: now.front.pkg } : {}), locked: now.locked, readable: nodes.length > 0, nodes };
        },
        async enter(strokes, value) {
          await adb.gesture!(serial, strokes, {
            ...(value.locked ? { locked: true } : { pkg: value.app, locked: false }),
            width: value.screen.w, height: value.screen.h, ...(value.screen.rotation !== undefined ? { rotation: value.screen.rotation } : {}),
          }, step(ctx));
        },
        async approve(label) {
          ctx.status('asking the person on the phone');
          const said = await adb.say(serial, `One more try of "${label.slice(0, 60)}"? The last one did not seem to work.`, ['✓'], step(ctx));
          return said.answer === 'yes';
        },
        pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        // Task 2.1.74: the lock screen's pattern view slides in; the plan waits for two equal reads in a row.
        stillFor: { everyMs: STILL_EVERY_MS, maxMs: STILL_MAX_MS },
      };
      ctx.status('checking the phone screen');
      const outcome = await replayInput(ctx, `secret://${info.id}`, target);
      return outcome.ok ? text(outcome.text) : failure(outcome.text);
    },
  });

  return [record, enter].map((tool) => ({ ...tool, worksWhen: PHONE_LINKED }));
}
