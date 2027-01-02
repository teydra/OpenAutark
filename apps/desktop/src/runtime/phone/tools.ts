// phone.* tools: operate an Android phone – B-078: the person's phone with the Autark app (phone use, no ADB: serial =
// its device id, phone/drivers.ts) or one connected to a PC over ADB (USB or wireless debugging); connect-tools.ts connects
// an ADB one. phone.status also lists phones nearby. Remote-capable: `device` names the phone, and the call runs on the PC that holds
// it (tools/placement.ts), which puts it into the arguments as `serial`. The skill devices (the app) and its page devices/adb
// (adb) say how each is set up. phone.act (act-tool.ts) is the one tool that acts on the screen; phone.tap, swipe, type and
// key do its work and stay callable, unlisted, like phone.disconnect. Every output of an action says to look again (no
// blind chains); typing through the app shows what the field reads afterwards instead (masked like any readback).
// Each step names the agent (`by`) for the app's bubble; phone.say (feedback 16.11.2026 F16) puts my
// line or question (✓ / ✕, or my own buttons – owner 19.11.2026) there, so the person sees what I do without opening
// the app and answers with one tap.
// KI-Runde 17.11.2026: each description opens with what the prompt's one-line list must carry – phone.say the ask,
// phone.act the app phone's keys with notifications (what just arrived, an SMS code), phone.ui_tree that it reads the screen.
// Every phone tool works only while a phone is linked or adb is on this PC (phone/linked.ts PHONE_LINKED).
// Owns: schemas, summaries, output formatting. Never: connects a phone (connect-tools.ts).

import type { ToolContext, ToolDef } from '../tools/types.ts';
import { failure, json, text } from '../tools/types.ts';
import { defineTool } from '../tools/builtin/util.ts';
import { imageOutput } from '../computer/tools.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { connectTools } from './connect-tools.ts';
import { phoneList } from './list.ts';
import { isShow, leavingKey, movingKey } from './adb-args.ts';
import type { JobScope } from '../../shared/model/security-settings.ts';
import { typedText } from '../secrets/handles.ts';
import { PHONE_BUTTON_MAX, PHONE_SAY_BUTTONS_MAX, PHONE_SAY_MAX } from '../../shared/api/methods-phone.ts';
import { FIELD_MAX } from './app-driver.ts';
import type { PhoneApp, PhoneDriver, PhoneSecondScreen, PhoneState, PhoneStepOptions, PhoneWireless } from './driver.ts';
import { phoneFileCopy, type PhoneFileArgs, type PhoneFileStep } from './files.ts';
import { pushMedia } from './media.ts';
import { realInside } from '../tools/builtin/files.ts';
import { PHONE_LINKED } from './linked.ts';
import type { MaintenancePhone } from './drivers.ts';
import { maintenanceTools } from './maintenance-tools.ts';
import { lockLine, PROMPT_LINE, phoneProbe, phoneSign, validatePhoneWait, waitForPhone, WAIT_CONDITIONS, type PhoneWait } from './wait.ts';
import { waitLine, waitUntil } from '../waits/engine.ts';
import { surfaceAnswer } from '../waits/short.ts';
import { actTool } from './act-tool.ts';
import { drawing } from '../tools/draw.ts';
import { moonTool } from './moon-tool.ts';
import { OWN_APP, SHORTCUTS_SINCE, SHOW_SINCE } from './old-app.ts';
import { phone, phoneStep, VERIFY } from './step.ts';
import { notificationTools } from './notification-tools.ts';
import type { NoticePhone } from './notifications.ts';
import { scriptTool } from './script-tool.ts';
import type { ScriptPhone } from './script.ts';
import { DARK_REFUSAL, darkOf, darkTarget, lightsScreen, phoneNames } from './dark.ts';
import { authenticatorTool } from './authenticator.ts';
import { phoneShortcuts } from './shortcuts.ts';
import { fullList } from './fuller.ts';
import { DUMP_FORMAT, renderDump } from './uiautomator.ts';
import { AWAY, AWAY_PAGE, AWAY_UNSURE } from './iphone-entries.ts';
import { askUseTool } from './ask-use.ts';
import { BEHIND, BLACK, howItIs, pressedLine, WOKE } from './lock-words.ts';
import { describeEntry, enterOnPhone } from './input-tools.ts';
import { BOX_SCHEMA, recordingIn } from '../secrets/input-replay.ts';
import type { Area } from '../secrets/input-place.ts';

type Phone = PhoneDriver & PhoneSecondScreen & PhoneWireless & MaintenancePhone & NoticePhone & ScriptPhone & { fileStep?: PhoneFileStep };

/** Autark's own bubble and to-do button: left out unless I ask, to check them or to see what the person sees. */
const BUBBLE = { type: 'boolean', description: "true: the screen as the person sees it, with Autark's bubble and to-do button over the app; default without them." };
/** After a secret went to the phone: the phone has the value; whatever I read back (ui_tree, a screenshot's text) shows it as its handle. */
const MASKED = 'The phone got the stored value; phone.ui_tree shows it as its secret:// handle (masked), not as typed text.';
const SENT = 'No change was seen on the screen after it.';
/** The answer names another app as `front`. */
const ELSEWHERE = 'The app in "front" shows instead: it led on there, the page closed itself, as developer options do while they are off, or it is still starting.';
const short = (value: unknown) => String(value ?? '').slice(0, 80);
/** A say is a question with ask or with buttons. */
const asks = (args: { ask?: boolean; buttons?: unknown }) => args.ask === true || Array.isArray(args.buttons);
const YES = '✓';

/** The answers a say offers beside ✕; none: a plain line. With ask ✓ is always the first: a question for the phone that nobody can
 *  say yes to runs out unanswered (25.12.2026), and the phone's notification shows only the first two. Buttons without ask stand alone. */
function answersOf({ ask, buttons }: { ask?: boolean; buttons?: string[] }): string[] | undefined {
  if (!Array.isArray(buttons)) return ask === true ? [YES] : undefined;
  if (ask !== true) return buttons;
  const own = buttons.filter((label) => String(label).trim() !== YES);
  if (own.length >= PHONE_SAY_BUTTONS_MAX) throw new WorkforceError('bad_request', `With ask, ✓ is one of the ${PHONE_SAY_BUTTONS_MAX} answers: at most ${PHONE_SAY_BUTTONS_MAX - 1} of my own beside it. Nothing was asked.`);
  return [YES, ...own];
}

const where = (ctx: ToolContext) => ctx.deviceId ?? 'this PC';
/** A phone's number in the device list, also written as text; no ADB serial is that short. */
const numbered = (value: number | string): number | undefined => (/^\d{1,4}$/.test(String(value).trim()) ? Number(value) : undefined);

/** Where a 'use' step acts, for the person's yes (security/needs.ts scope). Autark's own app is no place a yes is kept for: its screen
 *  holds the person's asks and settings. */
function scopeOfApp(app: PhoneApp | undefined): JobScope | 'look' | undefined {
  if (!app || OWN_APP.test(app.pkg)) return undefined;
  return app.home ? 'look' : { id: app.pkg, name: app.label || app.pkg };
}

export function phoneTools(adb: Phone): ToolDef[] {
  const step = phoneStep;
  const withBubble = (ctx: ToolContext, bubble?: boolean): PhoneStepOptions => (bubble ? { ...step(ctx), bubble } : step(ctx));
  const inApp = async (args: Record<string, unknown>, ctx: ToolContext, open?: { app?: string; package?: string }) =>
    scopeOfApp(await adb.appFor?.(typeof args.serial === 'string' ? args.serial : undefined, open, step(ctx)));
  const inFront = (args: Record<string, unknown>, ctx: ToolContext) => inApp(args, ctx);

  const wait = defineTool<Omit<PhoneWait, 'for'> & { for: PhoneWait['for'] | 'state'; serial?: string }>({
    name: 'phone.wait',
    description: 'Waits until the person unlocks their phone, an app is in front, or a text shows or goes. It reports only whether that came, not what the screen shows, and it neither taps nor wakes the screen: the way to wait for the person on their own phone.',
    inputSchema: {
      type: 'object',
      properties: {
        for: { type: 'string', enum: [...WAIT_CONDITIONS, 'state'], description: 'state: no wait, one short sign that is another once the screen looks different.' },
        value: { type: 'string', minLength: 1, maxLength: 200, description: "The app's package or name, or the text." },
        timeoutS: { type: 'number', minimum: 0.1, maximum: 120, description: 'Default 60.' },
      },
      required: ['for'], additionalProperties: false,
    },
    category: 'device', remote: true, onPhone: true,
    needs: { gate: 'phone', job: 'look' },
    describe: (args, ctx) => phone(`Wait on the phone for ${args.for}`, ctx, true),
    async run(args, ctx) {
      if (args.for === 'state') {
        const { serial, sign, closed } = await phoneSign(adb, args.serial, step(ctx));
        return sign ? text(`state ${sign} · phone ${serial}`) : failure(closed!);
      }
      const wanted = { for: args.for, value: args.value, timeoutS: args.timeoutS };
      if (ctx.look) { // a look of a wait: nobody's bubble, and the phone it began on stays named for the next one
        validatePhoneWait(wanted);
        let last: PhoneState | undefined;
        const { met } = await waitUntil(phoneProbe(adb, args.serial, wanted, step(ctx), (state) => { last = state; }), { timeoutMs: 1000 * (wanted.timeoutS ?? 60), signal: ctx.signal });
        return text(surfaceAnswer(met ? '' : undefined, last ? `${lockLine(last) ? ` (${lockLine(last)})` : ''} · phone ${last.serial}` : ''));
      }
      ctx.status('waiting for the phone');
      const { state, ...waited } = await waitForPhone(adb, args.serial, wanted, step(ctx));
      if (waited.wrote) return { ...text('Stopped waiting: the person wrote from the phone bubble.'), structured: waited };
      // A wait result is not a screen read, and is not proof of authentication.
      return { ...text([waitLine(waited), !waited.met && state && lockLine(state)].filter(Boolean).join('\n')), structured: waited };
    },
    // `waitFor` text, gone, window (the app in front) and changed after any phone step.
    watches: {
      surface: 'phone', minMs: 100, maxMs: 120_000, stateMs: 700,
      args: ({ kind, value }, { args, last }, ms) => {
        const serial = args.serial ?? / · phone (\S+)$/.exec(last ?? '')?.[1]; // never switch phones mid-wait
        const phone = serial ? { serial } : {};
        return kind === 'changed' ? { for: 'state', ...phone } : { for: kind === 'window' ? 'app' : kind, value, timeoutS: ms / 1000, ...phone };
      },
    },
  });

  const screenshot = defineTool<{ serial?: string; bubble?: boolean }>({
    name: 'phone.screenshot',
    description: "Takes a picture of the phone's screen, for what only the look tells. The answer gives the factor to phone pixels. Elements and their points come from phone.ui_tree.",
    inputSchema: { type: 'object', properties: { bubble: BUBBLE }, additionalProperties: false },
    category: 'device', remote: true, onPhone: true,
    needs: { gate: 'phone', job: 'look' },
    describe: (_args, ctx) => phone('Screenshot of the phone', ctx, true),
    async run(args, ctx) {
      // A second screen lights nothing: it has its own picture also while the phone is kept dark.
      const dark = await adb.onSecond?.(args.serial, withBubble(ctx, args.bubble)).catch(() => false) ? undefined : await darkTarget(adb, args.serial, ctx, true);
      if (dark) return failure(DARK_REFUSAL(dark, 'A screenshot'));
      ctx.status('looking at the phone');
      const shot = await adb.screenshot(args.serial, withBubble(ctx, args.bubble));
      return imageOutput(shot, `Phone ${shot.serial}${shot.where ? ` (${shot.where})` : ''} screen ${shot.screen.width}×${shot.screen.height}; image ${shot.width}×${shot.height} (1 image pixel = ${Math.round(shot.scale * 1000) / 1000} phone pixels). Tap with phone pixels.${shot.woke ? ` ${WOKE}` : shot.off ? ` ${BLACK}` : ''}`);
    },
  });

  const uiTree = defineTool<{ serial?: string; bubble?: boolean; full?: boolean }>({
    name: 'phone.ui_tree',
    description: "Reads the phone's screen: every element with its text and its point @x,y for phone.act.",
    inputSchema: { type: 'object', properties: { bubble: BUBBLE, full: { type: 'boolean', description: 'true: also pictures and areas without words, every line with its size and rough colour.' } }, additionalProperties: false },
    category: 'device', remote: true, onPhone: true,
    needs: { gate: 'phone', job: 'look' },
    wire: (call) => ({ name: 'phone.ui_tree', args: { ...call }, ...(call.full ? { since: '0.3.78-beta.2' } : {}) }),
    describe: (_args, ctx) => phone('Read the phone screen', ctx, true),
    async run(args, ctx) {
      ctx.status('reading the phone screen');
      const sample = await adb.state(args.serial, withBubble(ctx, args.bubble)).catch(() => undefined);
      // Locked or dark it is read all the same (2.1.98): what a person holding it has there. Of Android's own prompt it says so first.
      const prompt = sample?.biometric && !sample.locked ? PROMPT_LINE : undefined;
      const tree = await adb.uiTree(sample?.serial ?? args.serial, withBubble(ctx, args.bubble)).catch((error) => { if (prompt) return undefined; throw error; });
      if (!tree) return text(`${prompt} Its elements cannot be read.`);
      const shown = args.full ? renderDump(tree.nodes, 500, await fullList(adb, ctx, tree.serial, withBubble(ctx, args.bubble), sample?.interactive === true)) : tree;
      const head = `Phone ${tree.serial}${tree.where ? ` (${tree.where})` : howItIs(sample)}${tree.screen ? ` · ${tree.screen.width}×${tree.screen.height}` : ''} · ${shown.count} elements${tree.truncated || shown.truncated ? ' (truncated)' : ''}. ${DUMP_FORMAT}${args.full ? ' width×height ~colour' : ''}`;
      return text(`${prompt ? `${prompt}\n` : ''}${head}\n${shown.text || '(nothing readable – the app may draw its own UI; phone.screenshot shows it)'}`);
    },
  });

  const tap = defineTool<{ x: number; y: number; serial?: string; bubble?: boolean }>({
    name: 'phone.tap',
    description: "Taps at phone pixel coordinates, an element's @x,y from phone.ui_tree.",
    inputSchema: {
      type: 'object',
      properties: {
        x: { type: 'number' }, y: { type: 'number' },
        bubble: { type: 'boolean', description: 'true: Autark’s to-do button or its panel takes the tap; without it the tap passes through to the app. The AI’s own bubble never takes one.' },
      },
      required: ['x', 'y'], additionalProperties: false,
    },
    category: 'device', remote: true, onPhone: true, hidden: 'phone.act',
    // bubble: true taps Autark's own overlay (to-dos, the person's asks): never under a kept yes.
    needs: { gate: 'phone', job: 'use', scope: async (args, ctx) => (args.bubble ? undefined : inFront(args, ctx)) }, waitsOn: 'phone',
    describe: (args, ctx) => phone(`Tap the phone at ${args.x},${args.y}`, ctx, false),
    async run(args, ctx) {
      ctx.status('tapping on the phone');
      const touched = await adb.tap(args.serial, args.x, args.y, withBubble(ctx, args.bubble));
      return text(`${touched?.sent ? 'Sent a tap to' : 'Tapped'} ${Math.round(args.x)},${Math.round(args.y)}. ${touched?.sent ? `${SENT} ` : ''}${touched?.woke ? `${WOKE} ` : ''}${VERIFY}`);
    },
  });

  const swipe = defineTool<{ x1: number; y1: number; x2: number; y2: number; via?: Array<{ x: number; y: number }>; durationMs?: number; serial?: string }>({
    name: 'phone.swipe',
    description: 'Swipes on the phone from one point to another, e.g. upwards to scroll; with via one unlifted finger passes more points (a lock pattern).',
    inputSchema: {
      type: 'object',
      properties: { x1: { type: 'number' }, y1: { type: 'number' }, x2: { type: 'number' }, y2: { type: 'number' }, via: { type: 'array', maxItems: 16, items: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'], additionalProperties: false }, description: 'Points between start and end, in order, straight from one to the next (Autark app 0.3.21+; an older app swipes straight from start to end).' }, durationMs: { type: 'integer', minimum: 50, maximum: 10_000, description: '300–500 ms scrolls a list.' } },
      required: ['x1', 'y1', 'x2', 'y2'],
      additionalProperties: false,
    },
    category: 'device', remote: true, onPhone: true, hidden: 'phone.act',
    needs: { gate: 'phone', job: 'use', scope: inFront }, waitsOn: 'phone',
    describe: (args, ctx) => phone(`Swipe on the phone from ${args.x1},${args.y1} to ${args.x2},${args.y2}`, ctx, false), // swipe-to-delete, swipe-to-confirm
    async run(args, ctx) {
      const touched = await adb.swipe(args.serial, { x: args.x1, y: args.y1 }, { x: args.x2, y: args.y2 }, args.durationMs, step(ctx), args.via);
      return text(`${touched?.sent ? `Sent a swipe. ${SENT}` : 'Swiped.'} ${touched?.woke ? `${WOKE} ` : ''}${VERIFY}`);
    },
  });

  const draw = defineTool<{ shapes: string; serial?: string }>({
    name: 'phone.draw',
    description: 'Free touches on the phone in the words of tools/draw.ts: one line after another, fingers joined by & at once.',
    inputSchema: { type: 'object', properties: { shapes: { type: 'string', minLength: 1, maxLength: 2000 } }, required: ['shapes'], additionalProperties: false },
    category: 'device', remote: true, onPhone: true, hidden: 'phone.act',
    needs: { gate: 'phone', job: 'use', scope: inFront }, waitsOn: 'phone', // as a swipe
    describe: (args, ctx) => phone(`Draw on the phone: ${args.shapes.replace(/\s+/g, ' ').slice(0, 120)}`, ctx, false),
    async run(args, ctx) {
      const strokes = drawing(args.shapes);
      if (typeof strokes === 'string') return failure(`${strokes} Nothing was touched.`);
      if (!adb.gesture) return failure('draw works through the Autark app with phone use on. Nothing was touched.');
      ctx.status('drawing on the phone');
      // The phone checks the size before it touches: the points were read off that screen.
      const { serial, screen } = await adb.uiTree(args.serial, { ...step(ctx), passive: true });
      if (!screen) return failure('The phone did not tell the size of its screen. Nothing was touched.');
      const touched = await adb.gesture(serial, strokes, screen, step(ctx));
      return text(`Drawn: ${strokes.length} ${strokes.length === 1 ? 'stroke' : 'strokes'}. ${touched?.dark ? `${BLACK} ` : ''}${VERIFY}`);
    },
  });

  const type = defineTool<{ text: string; box?: Area; serial?: string }>({
    name: 'phone.type',
    description: 'Types text into the focused field on the phone. Over ADB only ASCII, through the Autark app or on an iPhone any text.',
    inputSchema: { type: 'object', properties: { text: { type: 'string', minLength: 1, maxLength: 2000, description: 'Newlines press Enter.' }, box: BOX_SCHEMA }, required: ['text'], additionalProperties: false },
    category: 'device', remote: true, onPhone: true, hidden: 'phone.act',
    needs: { gate: 'phone' }, waitsOn: 'phone',
    describe: (args, ctx) => (recordingIn(ctx, args.text) ? describeEntry(ctx, args.text) : phone(`Type ${args.text.length} characters on the phone`, ctx, false)),
    async run(args, ctx) {
      // Task 2.1.74: the handle of an input recording is entered as the touches it holds, in `box` when one is given.
      if (args.box || recordingIn(ctx, args.text)) return enterOnPhone(adb, ctx, { secret: args.text, box: args.box, serial: args.serial });
      ctx.status('typing on the phone');
      const typed = await typedText(ctx, args.text); // secret://<id> → the value, now (secrets/handles.ts)
      const field = await adb.type(args.serial, typed.text, step(ctx));
      const secret = typed.text === args.text ? '' : ` ${MASKED}`;
      // Chat sweep 16.11.2026 (words beside the typed text in a field): the field's text read back, masked like any readback.
      if (typeof field === 'string') return text(typed.mask(`Typed ${args.text.length} characters. The field now reads: "${field.slice(0, FIELD_MAX)}".${secret}`));
      return text(`Typed ${args.text.length} characters.${secret} ${VERIFY}`);
    },
  });

  const key = defineTool<{ key: string; serial?: string }>({
    name: 'phone.key',
    description: 'Presses a phone key such as back, home or notifications, which shows what just arrived. On the phone with the Autark app the keys are wake (turns a dark screen on under a black cover, for my work), wakeup (turns it on for the person; the lock stays), show (takes the cover off and gives the person the phone as it is), lock, back, home, recents, notifications (the shade with fresh messages and codes, which phone.ui_tree then reads), quick_settings and enter.',
    inputSchema: { type: 'object', properties: { key: { type: 'string', minLength: 1, maxLength: 40, description: 'Autark app: wake, wakeup, show, lock, back, home, recents, notifications, quick_settings, enter. Over ADB: back, home, recents, enter, delete, tab, escape, arrows, page_up/page_down, wakeup or lock.' } }, required: ['key'], additionalProperties: false },
    wire: (args) => ({ name: 'phone.key', args: { ...args }, ...(isShow(args.key) ? { since: SHOW_SINCE } : {}) }),
    category: 'device', remote: true, onPhone: true, hidden: 'phone.act',
    needs: { gate: 'phone', job: (args) => (leavingKey(String(args.key)) ? 'look' : movingKey(String(args.key)) ? 'use' : undefined), scope: inFront }, waitsOn: 'phone',
    describe: (args, ctx) => phone(`Press ${short(args.key)} on the phone`, ctx, movingKey(args.key)),
    async run(args, ctx) {
      const dark = lightsScreen(args.key) ? await darkTarget(adb, args.serial, ctx, args.key.trim().toLowerCase() === 'wake') : undefined;
      if (dark) return failure(DARK_REFUSAL(dark, `The key ${short(args.key)}`));
      return text(pressedLine(await adb.key(args.serial, args.key, step(ctx))));
    },
  });

  const act = actTool({ tap, swipe, draw, type, key });

  const dark = defineTool<{ on: boolean; serial?: string }>({
    name: 'phone.screen_dark',
    description: "Keeps a phone's screen dark (on: true) – for a broken display or when the person wants it off: nothing that would light it reaches it then, and I read it with phone.ui_tree; with the Autark app my steps go on under its black cover. phone.status shows screenDark. Only when the person asks.",
    inputSchema: { type: 'object', properties: { on: { type: 'boolean' } }, required: ['on'], additionalProperties: false },
    category: 'device', remote: true, onPhone: true,
    needs: { gate: 'phone' },
    describe: (args, ctx) => phone(args.on ? 'Keep the phone screen dark' : 'Let the phone screen light again', ctx, true),
    async run(args, ctx) {
      const listed = await adb.devices().catch(() => []);
      let { names } = await phoneNames(adb, args.serial);
      if (!args.serial && listed.some((device) => !names.includes(device.serial))) names = listed.length === 1 ? [listed[0].serial] : [];
      const [serial] = names;
      if (!serial) return failure(listed.length ? 'Several phones are here: pass the one as device (phone.status lists them).' : 'No phone is connected here: phone.status lists them.');
      for (const name of names) darkOf(ctx.services.paths.data).set(name, args.on);
      return text(args.on ? `${serial} keeps its screen dark: nothing that would light it is sent; I read it with phone.ui_tree.` : `${serial} may light its screen again (wakeup and screenshots work).`);
    },
  });

  const shortcuts = phoneShortcuts(adb);

  const open = defineTool<{ url?: string; package?: string; app?: string; shortcut?: string; screen?: 'main' | 'second'; serial?: string }>({
    name: 'phone.open',
    description: "Opens a link, an installed app or an entry of phone.shortcuts on the phone. For a job on the person's screen use phone.moonwalk with app. Here use the icon name or package. In Trust AI, where the phone can (Android 14, ADB link), it opens on a second screen of my own, also while the phone is locked: my phone.* steps then go there and the person keeps theirs. In Secure mode only the person's screen is available. The answer says where it opened. A tel: link only fills the dialer with the number or code; when the job is to call, I tap Call.",
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', maxLength: 4000, description: 'http(s) or tel: (app 0.3.48+); a private link works as its secret:// handle.' },
        app: { type: 'string', maxLength: 100, description: 'The name under the icon, e.g. WhatsApp (Autark app).' },
        package: { type: 'string', maxLength: 200, description: 'e.g. com.whatsapp.' },
        shortcut: { type: 'string', maxLength: 700, description: 'An id from phone.shortcuts: straight to a settings page, an app\'s shortcut or the home screen.' },
        screen: { type: 'string', enum: ['main', 'second'], description: 'main: in front of the person. second: refuse instead of falling back to main, also on later reads and actions this turn until an explicit main open. Android apps can still move themselves.' },
      },
      additionalProperties: false,
    },
    category: 'device', remote: true, onPhone: true,
    wire: (args) => ({ name: 'phone.open', args: { ...args }, ...(args.screen === 'second' ? { since: '0.3.77-beta.6' }
      : args.shortcut !== undefined ? { since: SHORTCUTS_SINCE } : args.screen === undefined ? {} : { since: '0.3.76-beta.1' }) }),
    // an open is a use in the app it opens
    needs: { gate: 'phone', job: (args) => (args.url === undefined ? 'use' : undefined), scope: async (args, ctx) => {
      if (typeof args.shortcut === 'string' && args.shortcut) {
        const entry = await shortcuts.of(args.shortcut, typeof args.serial === 'string' ? args.serial : undefined, step(ctx)).catch(() => undefined);
        if (entry?.id === 'place:home') return 'look'; // like the key home
        if (!entry) return undefined;
        const selected = { ...args, serial: entry.serial ?? args.serial };
        return entry.package ? inApp(selected, ctx, { package: entry.package }) : inFront(selected, ctx);
      }
      const named = { ...(typeof args.package === 'string' && args.package ? { package: args.package } : {}), ...(typeof args.app === 'string' && args.app ? { app: args.app } : {}) };
      return named.package || named.app ? inApp(args, ctx, named) : undefined;
    } }, waitsOn: 'phone',
    describe: (args, ctx) => phone(`Open ${short(args.url ?? args.package ?? args.app ?? args.shortcut)} on the phone`, ctx, false), // a link can start an action in an app; tel: only fills the dialer
    async run(args, ctx) {
      const place = step(ctx);
      if (args.screen === 'second') {
        if (!adb.requireSecond) return failure('This driver cannot require a second screen.');
        adb.requireSecond(place); // before resolving a shortcut or a private link: either may fail
        if (!place.screen) return failure("Only this company's own agents have a second screen here.");
      }
      if (!args.url && !args.package && !args.app && !args.shortcut) return failure('Give url, app, package or shortcut.');
      if (args.shortcut && (args.url || args.package || args.app)) return failure('shortcut goes alone: its id says what opens.');
      const entry = args.shortcut ? await shortcuts.of(args.shortcut, args.serial, place) : undefined;
      const link = args.url === undefined ? undefined : await typedText(ctx, args.url); // a stored private link opens by its handle
      const opened = await adb.open(entry?.serial ?? args.serial, { ...(entry?.target ?? { url: link?.text, package: args.package, app: args.app }), ...(args.screen === undefined ? {} : { screen: args.screen }) }, place);
      const named = link !== undefined && link.text !== args.url;
      const result: Exclude<typeof opened, string> = typeof opened === 'string' ? { opened } : { ...opened };
      if (ctx.fromCompany !== undefined) Object.assign(result, { screen: 'main', why: 'Only this company\'s own agents have a second screen here.' });
      const note = result.away ? result.unsure ? AWAY_UNSURE : (entry?.kind === 'settings' ? AWAY_PAGE : AWAY) : result.already ? 'Already in front – not reopened.' : result.biometric
        ? `${PROMPT_LINE} Do not reopen the app.` : result.behind ? BEHIND : result.stateUnknown ? 'Screen state unknown – look before the next step.' : result.front ? `${ELSEWHERE} ${VERIFY}` : VERIFY;
      return json({ ...result, opened: named ? args.url : entry?.title ?? result.opened, ...(named ? { masked: MASKED } : {}), note });
    },
  });

  const say = defineTool<{ text: string; ask?: boolean; buttons?: string[]; serial?: string }>({
    name: 'phone.say',
    description: "Asks the person on their phone, or shows them a line there, in the Autark app's bubble. ask: true asks for ✓ or ✕, with buttons also answers of my own; buttons without ask offers only those and ✕. I get their answer, or none after 60 s. ✓ gives me the phone for this task, so this is how I ask for it when they are using it; with ask, waitFor runs only after ✓.",
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', minLength: 1, maxLength: PHONE_SAY_MAX, description: 'Keywords or one short sentence.' },
        ask: { type: 'boolean' },
        buttons: { type: 'array', maxItems: PHONE_SAY_BUTTONS_MAX, items: { type: 'string', minLength: 1, maxLength: PHONE_BUTTON_MAX }, description: 'Answers to tap, a word or a few each ("✓", "Later", "Send the invoice first").' },
      },
      required: ['text'],
      additionalProperties: false,
    },
    category: 'device', remote: true, onPhone: true,
    needs: { gate: 'phone' }, waitsOn: 'phone',
    // A line in the bubble changes nothing on the phone; my next line or the job's end replaces it.
    describe: (args, ctx) => phone(asks(args) ? `Ask on the phone: "${short(args.text)}"` : `Show "${short(args.text)}" on the phone`, ctx, true),
    async run(args, ctx) {
      const question = asks(args);
      ctx.status(question ? 'asking on the phone' : 'writing on the phone');
      const said = await adb.say(args.serial, args.text, answersOf(args), step(ctx));
      if (!question) return text("The bubble shows my line until my next one or the end of this task's phone use.");
      if (said.answer === 'yes') return text('The person answered ✓: the phone is mine for this task now. I look at the screen (phone.ui_tree) before my first step.');
      const unanswered = (line: string, more?: { answer: string } | { wrote: true }) => ({ ...text(line), structured: { held: true, ...more } }); // no ✓: a waitFor is skipped
      if (said.answer === 'no') return unanswered('The person answered ✕ – not now: they keep the phone for the moment. What I needed from it I ask them for in our chat, and I go on with other work.');
      // goes with the first phone-use minApp ≥ 0.3.49: the 'as a chat line' half of this text (an older app sends the line to the chat)
      if (said.wrote) return unanswered('The person wrote in the bubble instead of tapping; their line follows.', { wrote: true });
      if (said.answer && said.answer !== 'none') return unanswered(`The person tapped "${said.answer}".`, { answer: said.answer });
      return unanswered('No answer within 60 s – the person did not tap. My phone steps run as usual.');
    },
  });

  const files = defineTool<PhoneFileArgs>({
    name: 'phone.files',
    description: "Lists and copies shared files on a linked Android phone with the Autark app. Shared files has to be on at the phone (its notification, or Settings › Devices › Shared files); in Trust AI mode I switch it on there myself.",
    inputSchema: { type: 'object', additionalProperties: false, required: ['action', 'path'], properties: {
      action: { type: 'string', enum: ['list', 'pull', 'push'] },
      path: { type: 'string', maxLength: 1024, description: 'A path on the phone relative to its shared storage, like DCIM/Camera; "." is the root.' },
      local: { type: 'string', minLength: 1, maxLength: 1024, description: 'For pull and push: the full file name inside the workspace on the PC; nothing is overwritten.' },
      after: { type: 'string', maxLength: 1024, description: "For list: the earlier answer's next value, to go on." },
    } },
    category: 'device', remote: true, onPhone: true,
    needs: { gate: 'phone', job: (args) => (args.action === 'list' ? 'look' : undefined), more: (args) => typeof args.local === 'string' && (args.action === 'push' || args.action === 'pull')
      ? [{ capability: args.action === 'push' ? 'read' : 'write', path: args.local }] : [] },
    describe: (args, ctx) => phone('Phone files: ' + args.action + ' ' + short(args.path), ctx, args.action !== 'push'),
    async run(args, ctx) {
      if (!adb.fileStep) return failure('No Autark app file service on this PC. Select the PC the phone is linked to.');
      if (args.action === 'list' && args.local !== undefined) return failure('Use local only with pull or push.');
      if (args.action !== 'list' && args.after !== undefined) return failure('Use after only with list.');
      const local = args.local === undefined ? undefined : await realInside(ctx.services.paths.workspace, args.local);
      const opts = step(ctx);
      ctx.status(args.action === 'list' ? 'Listing phone files' : 'Copying phone file');
      let last = 0;
      const result = await phoneFileCopy((frame, cleanup) => adb.fileStep!(args.serial, frame, cleanup ? { by: opts.by } : opts),
        { ...args, local }, ctx.signal, (bytes, total) => {
          if (Date.now() - last < 1500) return;
          last = Date.now();
          ctx.status('Copying phone file: ' + Math.floor(100 * bytes / total) + '%');
        });
      return json(result);
    },
  });

  const pushMediaTool = defineTool<{ local: string; serial?: string }>({
    name: 'phone.push_media',
    description: "Puts a photo, video or song from the workspace into the phone's gallery or music app (Pictures, Movies or Music, a free name, nothing replaced), so the person opens and plays it on the phone at once. Send the playable file itself, not a path. Needs Shared files on at the phone, as phone.files.",
    inputSchema: { type: 'object', additionalProperties: false, required: ['local'], properties: {
      local: { type: 'string', minLength: 1, maxLength: 1024, description: 'The full file name inside the workspace on the PC.' },
    } },
    category: 'device', remote: true, onPhone: true,
    needs: { gate: 'phone', more: (args) => typeof args.local === 'string' ? [{ capability: 'read', path: args.local }] : [] },
    describe: (args, ctx) => phone('Put into the phone gallery: ' + short(args.local), ctx, false),
    async run(args, ctx) {
      if (!adb.fileStep) return failure('No Autark app file service on this PC. Select the PC the phone is linked to.');
      const local = await realInside(ctx.services.paths.workspace, args.local);
      const opts = step(ctx);
      ctx.status('Copying to the phone gallery');
      const done = await pushMedia(local, (frame) => phoneFileCopy((piece, cleanup) => adb.fileStep!(args.serial, piece, cleanup ? { by: opts.by } : opts), { ...frame, ...(args.serial ? { serial: args.serial } : {}) }, ctx.signal));
      return text(`On the phone as ${done.path}; the ${done.folder === 'Music' ? 'music app' : 'gallery'} lists it. The person opens it there.`);
    },
  });

  return [
    scriptTool(adb),
    ...maintenanceTools(adb, (ctx) => phoneList(adb, ctx)),
    ...notificationTools(adb),
    ...[...connectTools(adb), screenshot, uiTree, act, moonTool(adb), tap, swipe, draw, type, key, open, say, wait, files, pushMediaTool, dark, shortcuts.tool, authenticatorTool(adb, inApp), askUseTool(adb)].map((tool) => ({ ...tool, worksWhen: PHONE_LINKED })),
  ];
}
