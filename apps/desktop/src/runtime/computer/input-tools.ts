// computer.record_input and computer.enter_input – input secrets on a Windows PC, the twin of phone/input-tools.ts
// (owner 06.12.2026: "irgendwas zeichnen oder so, was ich nicht will, dass die KI das sieht … deswegen gehört das zum
// Secrets-Katalog"). The person clicks or drags in one window while a red frame and bar show; Autark stores it as a secret
// of kind input-sequence, window-relative (process + window size), and the agent gets the handle and a description. A
// replay checks the window (secrets/input-replay.ts) and enters it once. The PC cannot ask in a bubble: after a miss the
// person allows one more try in Settings › Secrets.
// Owns: the two tools' schemas and texts, picking the window. Never: returns or logs a point, a label or the value.

import { WorkforceError } from '../../shared/errors.ts';
import { welcomeLanguage } from '../../shared/text/welcome-languages.ts';
import type { ToolContext, ToolDef } from '../tools/types.ts';
import { failure, text } from '../tools/types.ts';
import { defineTool } from '../tools/builtin/util.ts';
import { RECORD_SECONDS, type InputValue, type ScreenNow } from '../secrets/input-sequence.ts';
import { inputSecretOf, replayInput, saveRecording, type InputTarget } from '../secrets/input-replay.ts';
import { handlesIn, judgeHandles, withHandles } from '../secrets/handles.ts';
import type { ComputerService, WindowInfo } from './service.ts';
import { enterStrokes, rawOf, readWindow, recordWindow, screenOf, type ComputerInputDeps } from './input-record.ts';
import { callerOf } from './lease.ts';
import { deviceAction } from './seen.ts';

const WINDOW = { type: 'integer', description: 'From computer.windows; default the window in front.' };
const SECRET = { type: 'string', minLength: 10, maxLength: 200, description: 'The secret://… handle of the input recording.' };

function self(ctx: ToolContext): { id: string; name: string } {
  try { const device = ctx.services.devices.self(); return { id: device.id, name: device.name || 'this PC' }; } catch { return { id: 'this-pc', name: 'this PC' }; }
}

/** The window a recording replays in: the one named, else one of its process – with the recorded title first (review
 *  06.12.2026: never just any window of the process) – in front, of its size, or the first. */
export function replayWindow(list: readonly WindowInfo[], value: Pick<InputValue, 'app' | 'screen' | 'title'>, named?: number): WindowInfo | undefined {
  if (named !== undefined) return list.find((window) => window.hwnd === named);
  const own = list.filter((window) => !window.app && !window.minimized && window.process.toLowerCase() === value.app.toLowerCase());
  const sized = (window: WindowInfo) => Boolean(window.rect && Math.abs(window.rect[2] - value.screen.w) <= 2 && Math.abs(window.rect[3] - value.screen.h) <= 2);
  const key = (title: string | undefined) => (title ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const titled = value.title ? own.filter((window) => key(window.title) === key(value.title)) : [];
  return titled.find((window) => window.foreground) ?? titled.find(sized) ?? titled[0] ?? own.find((window) => window.foreground) ?? own.find(sized) ?? own[0];
}

export function computerInputTools(computer: Pick<ComputerService, 'inputDeps'>): ToolDef[] {
  const deps = (): ComputerInputDeps => computer.inputDeps();

  const record = defineTool<{ name: string; description: string; window?: number }>({
    name: 'computer.record_input',
    description: `Records the person's own private clicks or drags in one window of this PC (a PIN pad that only takes clicks, a pattern, a signature) as a secret I never see. A red frame and bar show; the person does it and clicks ✓ (✕ discards, ${RECORD_SECONDS} s at most). I get the secret:// handle and the description; computer.enter_input replays it. Text secrets go with secrets.save instead.`,
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 2, maxLength: 120, description: 'Catalog name, e.g. "Banking app PIN pad".' },
        description: { type: 'string', minLength: 10, maxLength: 1500, description: 'The app or window and its layout in words, so a later replay finds the same window ("Bank app sign-in window, 3×4 number pad in the middle"). Never the input itself.' },
        window: WINDOW,
      },
      required: ['name', 'description'],
      additionalProperties: false,
    },
    category: 'device', remote: true, requires: 'device',
    needs: { gate: 'computer', app: true },
    describe: (args, ctx) => deviceAction(`Record a private input on this PC as "${String(args.name).slice(0, 60)}"`, ctx, false),
    async run(args, ctx) {
      const d = deps();
      if (d.platform !== 'win32') return failure('Recording a private input on a PC works on Windows for now. Nothing was recorded.');
      const list = await d.windows(ctx.signal);
      const window = args.window !== undefined ? list.find((item) => item.hwnd === args.window) : list.find((item) => item.foreground);
      if (!window) return failure(args.window !== undefined ? 'No window with this id (computer.windows lists them). Nothing was recorded.' : 'No window is in front. I bring up the window first or name it with window. Nothing was recorded.');
      if (window.app) return failure('That is Autark\'s own window. I bring up the window the input belongs to first, or name it with window. Nothing was recorded.');
      if (window.minimized || !window.rect) return failure('That window is minimized. I bring it up first (computer.act focus_window). Nothing was recorded.');
      const before = await readWindow(d.helper(), window, ctx.signal);
      ctx.status('recording on this PC – the person does it now');
      const recorded = await recordWindow(d, { window, german: welcomeLanguage(ctx.services.settings.get().profile.language) === 'de', caller: callerOf(ctx), signal: ctx.signal });
      if (recorded.result === 'cancelled') return failure('The person clicked ✕ (or the task stopped). Nothing was recorded.');
      if (recorded.result === 'timeout') return failure(`No ✓ within ${RECORD_SECONDS} s. Nothing was recorded; I ask the person once more only if they still want it.`);
      if (recorded.result !== 'done') return failure(`The recorder could not run on this PC (${recorded.message ?? recorded.result}). Nothing was recorded.`);
      const now = (await d.windows(ctx.signal)).find((item) => item.hwnd === window.hwnd);
      const r0 = window.rect, r1 = now?.rect;
      if (r1 && r1.some((value, index) => Math.abs(value - r0[index]) > 2)) return failure('The window moved or changed its size during the recording, so nothing was stored. It stays where it is while the person records again.');
      const after = now ? screenOf(now, await readWindow(d.helper(), now, ctx.signal)) : undefined;
      const pc = self(ctx);
      const saved = await saveRecording(ctx, args, rawOf(recorded, window, before, after), { surface: 'windows', device: pc.id, deviceName: pc.name });
      return { ...text(`Stored the person's input as ${saved.secret}. I never see it; computer.enter_input with this handle enters it once after checking the window.\nDescription:\n${saved.description}`), structured: { secret: saved.secret } };
    },
  });

  const enter = defineTool<{ secret: string; window?: number }>({
    name: 'computer.enter_input',
    description: "Enters a stored input recording (computer.record_input) in its window on this PC by its secret:// handle, once. It first checks the window – its app, its size, the buttons' places and labels – and touches nothing if they differ (moved layout, shuffled keypad). After a try that seemed to fail the person allows the next one in Settings › Secrets.",
    inputSchema: { type: 'object', properties: { secret: SECRET, window: WINDOW }, required: ['secret'], additionalProperties: false },
    category: 'device', remote: true, requires: 'device', waitsOn: 'screen',
    needs: { gate: 'computer', app: true },
    describe: (args, ctx) => withHandles(deviceAction('Enter a stored input recording on this PC', ctx, false), judgeHandles(ctx, handlesIn([String(args.secret ?? '')])), 'entered in its window, never shown'),
    async run(args, ctx) {
      const info = inputSecretOf(ctx, args.secret);
      const d = deps();
      if (d.platform !== 'win32') return failure('Entering an input recording on a PC works on Windows for now. Nothing was touched.');
      const pc = self(ctx);
      let chosen: WindowInfo | undefined;
      let entered = false;
      const target: InputTarget = {
        surface: 'windows', device: pc.id, name: pc.name,
        async screen(value): Promise<ScreenNow> {
          const list = await d.windows(ctx.signal);
          if (entered) {
            const now = chosen && list.find((item) => item.hwnd === chosen!.hwnd);
            // A window that closed after the replay (a PIN dialog that accepted) is a changed screen.
            return now ? screenOf(now, await readWindow(d.helper(), now, ctx.signal)) : { w: 0, h: 0, app: '(closed)', readable: false, nodes: [] };
          }
          chosen = replayWindow(list, value, args.window);
          if (!chosen) throw new WorkforceError('not_found', `${args.window !== undefined ? 'No window with this id' : `No window of ${value.app} is open`}. I bring up the window the description names, then call again. Nothing was touched.`);
          if (chosen.app) throw new WorkforceError('bad_request', 'That is Autark\'s own window; an input recording is entered in the window it was recorded in. Nothing was touched.');
          return screenOf(chosen, await readWindow(d.helper(), chosen, ctx.signal));
        },
        async enter(strokes) {
          entered = true;
          await enterStrokes(d, { window: chosen!, strokes, caller: callerOf(ctx), signal: ctx.signal });
        },
        pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      };
      ctx.status('checking the window');
      const outcome = await replayInput(ctx, `secret://${info.id}`, target);
      return outcome.ok ? text(outcome.text) : failure(outcome.text);
    },
  });

  return [record, enter];
}
