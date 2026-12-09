// phone.record_input and phone.enter_input – input secrets on the phone (owner 06.12.2026: "irgendwas zeichnen oder
// so, was ich nicht will, dass die KI das sieht … deswegen gehört das zum Secrets-Katalog"). The person records their own
// taps or swipes once while the phone shows its red recording bar; Autark stores them as a secret of kind input-sequence
// and the agent gets the handle and a description, never the points. A replay names the handle; Autark checks the screen
// (secrets/input-replay.ts) and enters it once, through the Autark app only (ADB phones: drivers.ts refuses).
// Owns: the two tools' schemas and texts, reading the phone's screen into ScreenNow. Never: returns or logs a point, a
// label or the value; reads the screen tree into an output.

import { WorkforceError } from '../../shared/errors.ts';
import type { ToolContext, ToolDef } from '../tools/types.ts';
import { failure, text } from '../tools/types.ts';
import { defineTool } from '../tools/builtin/util.ts';
import { RECORD_SECONDS, type Box, type ScreenNow } from '../secrets/input-sequence.ts';
import { replayInput, saveRecording, inputSecretOf, type InputTarget } from '../secrets/input-replay.ts';
import { withHandles, judgeHandles, handlesIn } from '../secrets/handles.ts';
import type { PhoneDriver, PhoneStepOptions, PhoneTree } from './driver.ts';
import { PHONE_LINKED } from './linked.ts';
import { findOrCreateDirect } from '../chat/direct.ts';
import { HUMAN_ID } from '../../shared/ids.ts';

const SERIAL = { type: 'string', maxLength: 120, description: 'Needed only with several phones (phone.devices).' };
const SECRET = { type: 'string', minLength: 10, maxLength: 200, description: 'The secret://… handle of the input recording.' };
const where = (ctx: ToolContext) => ctx.deviceId ?? 'this PC';
const phone = (summary: string, ctx: ToolContext, reversible: boolean) => ({ summary, resource: where(ctx), reversible, external: false });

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

/** What every phone step carries about its run: the job, the agent's name for the bubble, and the person's 1:1 with
 *  that agent for a line typed there – this PC picks it, never the phone. An agent unknown here (a linked PC's): none,
 *  and the bubble takes no line. */
export function phoneStep(ctx: ToolContext): PhoneStepOptions {
  let chat: string | undefined;
  try { chat = findOrCreateDirect(ctx.services, HUMAN_ID, ctx.agent.id); } catch { /* no 1:1 here */ }
  return { signal: ctx.signal, job: ctx.runId, by: ctx.agent?.name, ...(chat ? { chat } : {}) };
}

export function phoneInputTools(adb: PhoneDriver): ToolDef[] {
  const step = phoneStep;
  const nameOf = async (serial: string) => (await adb.devices().catch(() => [])).find((device) => device.serial === serial)?.model;

  const record = defineTool<{ name: string; description: string; serial?: string }>({
    name: 'phone.record_input',
    description: `Records the person's own private taps or swipes on their phone (a lock pattern, a PIN keypad, a drawing) as a secret I never see. The phone shows a red recording bar; the person does it in the app in front and taps ✓ (✕ discards, ${RECORD_SECONDS} s at most). I get the secret:// handle and the description; phone.enter_input replays it. Text secrets go with secrets.save instead.`,
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 2, maxLength: 120, description: 'Catalog name, e.g. "S9 unlock pattern".' },
        description: { type: 'string', minLength: 10, maxLength: 1500, description: 'The app or screen and its layout in words, so a later replay finds the same screen ("Lock screen of the S9, 3×3 pattern dots in the lower half"). Never the input itself.' },
        serial: SERIAL,
      },
      required: ['name', 'description'],
      additionalProperties: false,
    },
    category: 'device', remote: true, requires: 'device',
    needs: { gate: 'phone' },
    // The person's own touches go on to the app in front, as they make them.
    describe: (args, ctx) => phone(`Record a private input on the phone as "${String(args.name).slice(0, 60)}"`, ctx, false),
    async run(args, ctx) {
      if (!adb.record) return failure('Input recordings work through the Autark app with phone use on. Nothing was recorded.');
      const state = await adb.state(args.serial, step(ctx)).catch(() => undefined);
      if (state && !state.interactive) return failure('The phone screen is off. The person turns it on first (phone.say can ask), then I call again. Nothing was recorded.');
      ctx.status('recording on the phone – the person does it now');
      let raw;
      try {
        raw = await adb.record(state?.serial ?? args.serial, step(ctx));
      } catch (error) {
        if (error instanceof WorkforceError && error.code === 'cancelled') return failure('The person tapped ✕ (or the task stopped). Nothing was recorded.');
        if (error instanceof WorkforceError && error.code === 'timeout') return failure(`No ✓ within ${RECORD_SECONDS} s. Nothing was recorded; I ask the person once more only if they still want it.`);
        // The phone kept nothing: ✓ without a touch, or a touch the app got and the recording missed (review 06.12.2026).
        if (error instanceof WorkforceError && error.code === 'conflict') return failure(`${error.message.slice(0, 300)} I tell the person in one line; nothing was stored.`);
        throw error;
      }
      const model = await nameOf(raw.serial);
      const saved = await saveRecording(ctx, args, raw, { surface: 'android', device: raw.serial, ...(model ? { model } : {}), deviceName: model ?? raw.serial });
      return { ...text(`Stored the person's input as ${saved.secret}. I never see it; phone.enter_input with this handle enters it once after checking the screen.\nDescription:\n${saved.description}`), structured: { secret: saved.secret } };
    },
  });

  const enter = defineTool<{ secret: string; serial?: string }>({
    name: 'phone.enter_input',
    description: "Enters a stored input recording (phone.record_input) on the phone by its secret:// handle, once. It first checks that the phone shows the recorded screen – size, app, the buttons' places and labels – and touches nothing if they differ (moved layout, shuffled keypad). After a try that seemed to fail the next one needs the person's ✓ in the bubble.",
    inputSchema: { type: 'object', properties: { secret: SECRET, serial: SERIAL }, required: ['secret'], additionalProperties: false },
    category: 'device', remote: true, requires: 'device',
    needs: { gate: 'phone' }, waitsOn: 'phone',
    describe: (args, ctx) => withHandles(phone('Enter a stored input recording on the phone', ctx, false), judgeHandles(ctx, handlesIn([String(args.secret ?? '')])), 'entered on the phone, never shown'),
    async run(args, ctx) {
      const info = inputSecretOf(ctx, args.secret);
      if (!adb.gesture) return failure('Input recordings work through the Autark app with phone use on. Nothing was touched.');
      const state = await adb.state(args.serial, step(ctx));
      if (!state.interactive) return failure('The phone screen is off. The person turns it on, or phone.key wakeup lights it (the lock stays), then I call again. Nothing was touched.');
      const serial = state.serial;
      const model = await nameOf(serial);
      const target: InputTarget = {
        surface: 'android', device: serial, name: model ?? serial,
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
      };
      ctx.status('checking the phone screen');
      const outcome = await replayInput(ctx, `secret://${info.id}`, target);
      return outcome.ok ? text(outcome.text) : failure(outcome.text);
    },
  });

  return [record, enter].map((tool) => ({ ...tool, worksWhen: PHONE_LINKED }));
}
