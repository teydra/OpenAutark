// browser.* tools. An agent browses in its own browser (its own profile: the logins it made stay – service.ts) or in the
// person's browser – `where: 'chat'` (this chat's area beside its messages, shared by everyone in the chat, where that
// chat's work goes) or 'global' (the person's own pane, theirs across chats), one session: a login the person makes in
// one of those tabs holds in both (side.ts). A call goes where the agent worked last in this chat unless `where` or a
// tab id says otherwise (place.ts); a page opened there without newTab takes the agent's preview tab (show-tool.ts
// show-tool.ts). 'own' here is always the agent's own browser; its area on its agent page takes pages through
// browser.show (show-tool.ts). Stored secrets fill by handle in both (value
// "secret://<id>"). Page results carry the untrusted-content line, the others pointing at that tab (named cursors,
// runtime/pointers), a human check as a fact and `structured.url` (the registry's site hints). Reading a page is
// snapshot-tool.ts, browser.console/network/eval inspect-tools.ts, browser.save_secret and browser.save_totp secret-tools.ts.
// Since 0.3.70 browser.act takes one action or several as `steps` (until then browser.batch): each step is read, gated and
// asked about like a single action, and may carry its own `waitFor` (waits/steps.ts).
// B-080: browser.open where: 'chrome' opens the page in the person's own Chrome (own-chrome.ts: their profile and logins,
// a window I then work in with computer.*) – decided before Places, so every other browser tool keeps own, chat and
// global; in the person's browser a step named by its words is looked up there first (side.ts); every tab line names
// its browser (place.ts tabLine).
// 21.11.2026 (owner): several steps move like a hand by default, like one (motion.ts, DEFAULT_MOTION); the agent passes
// `glide` (≤ 300 ms per pointed step) or `instant` (a jump) for a call that should be quick, in either browser.
// 18.11.2026 (owner: "the AI can always see each human's tabs"): browser.tabs in chat or global also lists what that
// space holds on the person's other PCs (other-pc-tabs.ts) – a chat's area is what everyone in that chat sees.
// Owns: schemas, where a call goes, summaries and outputs. Never: puts secret values into outputs.

import type { ToolContext, ToolDef, ToolOutput } from '../tools/types.ts';
import { text } from '../tools/types.ts';
import { modeOf } from '../security/policy.ts';
import { defineTool } from '../tools/builtin/util.ts';
import { gotchaAction, gotchaNeeds } from '../tools/builtin/gotcha.ts';
import { imageOutput } from '../computer/tools.ts';
import { DEFAULT_MOTION, MOTION_STYLES, type MotionStyle } from '../../shared/model/pointer-motion.ts';
import { BATCH_MAX, type BatchOutcome, type BatchStep, type BrowserService } from './service.ts';
import { describeTarget, type BrowserAction, type BrowserTarget } from './page.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { SIDE_ACT_BUDGET_MS, type SideActStep } from '../../shared/model/side-browser.ts';
import type { ComputerService } from '../computer/service.ts';
import { callerOf } from '../computer/lease.ts';
import { POINTER_ACTIONS } from './motion.ts';
import { commitAsks, ownBefore } from './commit-gate.ts';
import { sideActAsking } from './side-commit.ts';
import { SECRET, sideCall, sidePage, sideStep, type StepArgs } from './side.ts';
import { notShown, pageText, Places, sideOn, surfaceOf, tabLine, TAB_ID, TAB_PROP, UNTRUSTED, useOf, WHERE_PROP, type On, type Place } from './place.ts';
import { openInOwnChrome, type OwnChromeOptions } from './own-chrome.ts';
import { typedText } from '../secrets/handles.ts'; // a stored link (secret://<id>) in browser.open's url
import { pathsIn } from '../security/tool-gate.ts';
import type { Need } from '../security/needs.ts';
import { waitNeeds } from '../waits/condition.ts';
import { readSteps, runWithWaits, type WithWait } from '../waits/steps.ts';
import { inspectTools } from './inspect-tools.ts';
import { snapshotTool } from './snapshot-tool.ts';
import { moonTool } from './moon-tool.ts';
import { secretTools } from './secret-tools.ts';
import { otherPcTabs } from './other-pc-tabs.ts';
import { GLOBAL_SPACE } from '../../shared/api/workspace-browser.ts';
import { DRAW_WORDS, drawing } from '../tools/draw.ts';
import type { Shape } from '../moonwalk/shapes.ts';

const ACTIONS: BrowserAction[] = [
  'click', 'double_click', 'right_click', 'fill', 'type', 'press', 'select', 'check', 'uncheck', 'hover', 'scroll_into_view', 'upload', 'scroll', 'back', 'forward', 'reload', 'drag', 'draw',
];

const STEP_PROPS = {
  action: { type: 'string', enum: ACTIONS },
  ref: { type: 'string', maxLength: 24, description: 'From the last snapshot.' },
  role: { type: 'string', maxLength: 40, description: 'ARIA role, with name.' },
  name: { type: 'string', maxLength: 300 },
  label: { type: 'string', maxLength: 300 },
  placeholder: { type: 'string', maxLength: 300 },
  text: { type: 'string', maxLength: 300 },
  css: { type: 'string', maxLength: 500, description: 'My own browser only.' },
  exact: { type: 'boolean' },
  nth: { type: 'integer', minimum: 0, maximum: 500, description: 'Which match, from 0.' },
  value: { type: 'string', maxLength: 20_000, description: `The text to fill or type. ${DRAW_WORDS} Points in visible page px, from the element with ref; one mouse, so & runs in turn.` },
  values: { type: 'array', items: { type: 'string', maxLength: 300 }, maxItems: 50, description: 'Options to select.' },
  key: { type: 'string', maxLength: 40, description: 'For press, e.g. Enter, Control+A.' },
  files: { type: 'array', items: { type: 'string', maxLength: 1000 }, minItems: 1, maxItems: 20, description: 'For upload: workspace paths.' },
  amount: { type: 'integer', minimum: -20_000, maximum: 20_000, description: 'Scroll pixels, positive is down.' },
  // fb_1m7mtty0aszywt5y0 (17.11.2026): a point inside an element – an image CAPTCHA's tile in its iframe, a canvas, a map
  x: { type: 'number', minimum: 0, maximum: 20_000, description: "With y: click or hover at this point, in CSS px from the top-left of the element (an image tile, a canvas); without an element, in the visible page (the person's browser)." },
  y: { type: 'number', minimum: 0, maximum: 20_000 },
  toRef: { type: 'string', maxLength: 24, description: "For drag (the person's browser): the element where the mouse lets go. The start is ref (with x and y: that point in it), or x and y." },
  toX: { type: 'number', minimum: 0, maximum: 20_000, description: 'For drag: with toY, the point in the visible page where the mouse lets go.' },
  toY: { type: 'number', minimum: 0, maximum: 20_000 },
  submit: { type: 'boolean', description: 'true when it sends, posts, pays, books or signs in.' },
};

const STEPS_PROP = {
  type: 'array', minItems: 1, maxItems: BATCH_MAX, items: { type: 'object' },
  description: `In place of one action: several on one tab, in order, each with the fields of one action, e.g. [{action: "fill", ref: "e12", value: "Haas"}, {action: "click", ref: "e15", submit: true}]. A step can carry its own waitFor. In the person's browser a run also ends after about ${Math.round(SIDE_ACT_BUDGET_MS / 1000)} s and names the steps still to send.`,
};
const MOTION_PROP = { type: 'string', enum: [...MOTION_STYLES], description: 'How the pointer moves: human (the default, a hand-like curve in the style of the person recorded), glide (short and straight) or instant.' };
const FULL_PROP = { type: 'boolean', description: 'true: the whole snapshot instead of what changed.' };

type ActArgs = StepArgs & BrowserTarget & { action: BrowserAction; submit?: boolean };
type ActCall = On & Partial<ActArgs> & { steps?: unknown[]; motion?: MotionStyle; full?: boolean };
type Act = WithWait<ActArgs>;

/** The steps of a call, each read like a single action. */
const stepsOf = (steps: readonly unknown[]): Act[] => readSteps<ActArgs>(steps, { tool: 'browser.act', properties: STEP_PROPS, required: ['action'], on: 'page' });

/** The words of a draw are read before anything runs. */
function drawable(act: Act): Act {
  const wrong = act.action === 'draw' ? drawing(act.value ?? '') : undefined;
  if (typeof wrong === 'string') throw new WorkforceError('bad_request', `${wrong} Nothing was touched.`);
  return act;
}

/** What a call does: its one action, or its steps. */
function actsOf(args: ActCall): Act[] {
  const one = Object.keys(STEP_PROPS).filter((key) => args[key as keyof ActCall] !== undefined);
  if (!args.steps) {
    if (!args.action) throw new WorkforceError('bad_request', 'browser.act: "action" is missing – or steps, each with its action.');
    return [drawable(args as Act)];
  }
  if (one.length) throw new WorkforceError('bad_request', `browser.act takes one action or steps: with steps, ${one.join(', ')} goes into a step.`);
  return stepsOf(args.steps).map(drawable);
}

/** What the steps need from the gate beyond the web, as for one action: the files they upload and what their waits read.
 *  A step that cannot be read needs nothing: with one, the call runs none of them (actsOf). */
function stepNeeds(args: ActCall): Need[] {
  if (!args.steps) return []; // the files of one action are declared (needs.files), its wait's needs come with waitsOn
  const acts = args.steps.flatMap((step) => { try { return stepsOf([step]); } catch { return []; } });
  const paths = new Set(acts.flatMap((act) => pathsIn(act.files)));
  return [...[...paths].map((path): Need => ({ capability: 'read', path })), ...acts.flatMap((act) => waitNeeds({ ...act }, 'web', 'page'))];
}

const hostOf = (url: string) => { try { return new URL(/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`).hostname || undefined; } catch { return undefined; } };
const hasTarget = (args: BrowserTarget) => Boolean(args.ref || args.role || args.label || args.placeholder || args.text || args.css);
const targetOf = (args: BrowserTarget): BrowserTarget | undefined => (hasTarget(args)
  ? { ref: args.ref, role: args.role, name: args.name, label: args.label, placeholder: args.placeholder, text: args.text, css: args.css, exact: args.exact, nth: args.nth } : undefined);

/** 'click element e3', 'fill field "Email" (stored secret)'. */
function stepSummary(args: ActArgs): string {
  const secret = args.value && SECRET.test(args.value) ? ' (stored secret)' : '';
  const at = args.x !== undefined && args.y !== undefined ? ` at ${Math.round(args.x)},${Math.round(args.y)}` : '';
  if (args.action === 'draw') return `draw on ${describeTarget(targetOf(args))}: ${(args.value ?? '').replace(/\s*\n\s*/g, '; ').slice(0, 80)}`;
  return `${args.action.replace(/_/g, ' ')} ${describeTarget(targetOf(args))}${at}${args.action === 'press' ? ` ${args.key ?? ''}` : ''}${secret}`.trim();
}

function ownStep(args: ActArgs): BatchStep {
  if (args.action === 'draw') return { action: 'draw', target: targetOf(args), strokes: drawing(args.value ?? '') as Shape[] }; // read in actsOf
  const secretId = args.value !== undefined ? SECRET.exec(args.value)?.[1] : undefined;
  const offset = args.x !== undefined && args.y !== undefined ? { offset: { x: args.x, y: args.y } } : {};
  return { action: args.action, target: targetOf(args), ...(secretId ? { secretId } : { value: args.value }), values: args.values, key: args.key, files: args.files, amount: args.amount, ...offset };
}

/** The person's `pointer.pace` setting (undefined: each way's default). */
const pointerPace = (ctx: ToolContext): number | undefined => { try { return ctx.services.settings.get().pointer?.pace; } catch { return undefined; } };

/** Runs steps in either browser and answers like one call. `before` and `total`: where they stand in a call that waits
 *  between its steps. */
async function runSteps(browser: BrowserService, places: Places, ctx: ToolContext, args: On & { steps: ActArgs[]; motion?: MotionStyle; full?: boolean }, before = 0, total = args.steps.length): Promise<ToolOutput> {
  const place = places.use(ctx, args);
  const summaries = args.steps.map(stepSummary);
  const outside = args.steps.some((step) => step.submit === true);
  /** Whether a sending step is among the first `done` (it ran, so a stop after it leaves the effect open, not failed). */
  const sent = (done: number) => args.steps.slice(0, done).some((step) => step.submit === true);
  const one = total === 1;
  ctx.status(one ? summaries[0]! : `${total} browser steps`);
  const why = (failure: string) => failure.replace(/\.$/, '');
  const headOf = (done: number, failure: string | undefined, after = '') => `${one
    ? `${summaries[0]}: ${failure ? `failed – ${why(failure)}` : 'done'}`
    : `Batch: ${before + done} of ${total} steps done${failure ? ` – step ${before + done + 1} (${summaries[done] ?? 'next'}) failed: ${why(failure)}` : ''}`}${after}.`;
  if (place !== 'own') {
    const on = sideOn(ctx, place, args);
    const steps: SideActStep[] = [];
    for (const step of args.steps) steps.push(await sideStep(ctx, on, step)); // a step named by its words: one find there
    const how = { motion: args.motion ?? DEFAULT_MOTION, pace: pointerPace(ctx) };
    // Browser-Ask: while a switch for sending, posting or paying is not open, a step that could commit is described and asked first
    const result = commitAsks(ctx)
      ? await sideActAsking(ctx, steps, args.steps.map((step) => step.submit === true), on, how)
      : await sideCall(ctx, { action: 'act', steps, ...how, ...on }, true);
    const done = result.done ?? (result.ok ? steps.length : 0);
    const page = sidePage(result);
    // 01.12.2026 (B1): the person's browser stopped this batch itself before its time ran out – the rest never started
    const range = (from: number, to: number) => (from === to ? `step ${from}` : `steps ${from}–${to}`);
    const ran = before + done;
    const head = result.timeUp && done > 0 && done < steps.length
      ? `Batch: ${ran} of ${total} steps done – stopped before step ${ran + 1} (${summaries[done]}) because one call's time was up: ${range(ran + 1, total)} did not run. ${ran === 1 ? 'Step 1' : `Steps 1–${ran}`} ran and must not be sent again; send only ${range(ran + 1, total)} in a new call.`
      : headOf(done, result.ok ? undefined : result.error ?? 'unknown');
    return {
      ...text(pageText(ctx, place, page, [result.changes, result.text].filter(Boolean).join('\n'), head)),
      ...(done === 0 && !result.ok ? { isError: true } : {}),
      effect: outside ? { status: done === steps.length || sent(done) ? 'unknown' : 'failed' } : undefined, structured: { url: page.url, tab: page.tab, done, total: steps.length, ...(result.timeUp ? { timeUp: true } : {}) },
    };
  }
  const outcome: BatchOutcome = await browser.batch(ctx.agent.id, {
    tab: args.tab, steps: args.steps.map(ownStep), motion: args.motion ?? DEFAULT_MOTION, pace: pointerPace(ctx), full: args.full, use: useOf(ctx),
    secret: (id, host) => ctx.services.secrets.use(id, ctx.agent.id, host),
    ...(commitAsks(ctx) ? { before: ownBefore(ctx, args.steps) } : {}),
  });
  const pointed = args.steps.slice(0, outcome.done).filter((step) => POINTER_ACTIONS.has(step.action) && hasTarget(step));
  outcome.points.forEach((point, index) => {
    const step = pointed[index];
    try {
      ctx.services.pointers?.point({
        surface: surfaceOf(ctx, place, point.tab), actor: { kind: 'agent', id: ctx.agent.id, name: ctx.agent.name }, x: point.x, y: point.y,
        action: step?.action === 'hover' ? 'move' : 'click', path: point.path, ...(step?.ref ? { target: { ref: step.ref } } : {}),
      });
    } catch { /* a cursor is a hint; the step counts */ }
  });
  const moved = `${outcome.urlChanged ? ` (now ${outcome.url})` : ''}${outcome.newTab ? ` (now in tab ${outcome.tab})` : ''}`;
  const all = outcome.done === outcome.total;
  return {
    ...text(pageText(ctx, place, outcome, outcome.changes.text, headOf(outcome.done, outcome.failure, ` · page ${outcome.changed ? 'changed' : 'did not change'}${moved}`))),
    ...(outcome.done === 0 && outcome.failure ? { isError: true } : {}),
    effect: outside ? { status: !all ? (sent(outcome.done) ? 'unknown' : 'failed') : outcome.changed ? 'confirmed' : 'unknown' } : undefined,
    structured: { done: outcome.done, total: outcome.total, changed: outcome.changed, url: outcome.url, tab: outcome.tab, full: outcome.changes.full },
  };
}

/**
 * Opens the page in the person's own Chrome under the caller's pointer lease and answers with that window's UI tree (own-chrome.ts).
 * B-080 (live 09.11.: windows behind the person's app read as blank pages): a window that did not come to the front
 * (Windows kept it behind, or the person was working), and a tree with the browser's frame only (own-chrome.ts `frame`,
 * with its cause), are each one fact line.
 */
async function inOwnChrome(computer: ComputerService | undefined, options: OwnChromeOptions, ctx: ToolContext, url: string, mask: (text: string) => string = (text) => text): Promise<ToolOutput> {
  if (!computer) throw new WorkforceError('unavailable', "The person's own Chrome is reached through computer use on this PC, which this runtime has not.");
  const opened = await openInOwnChrome(url, computer, { signal: ctx.signal, caller: callerOf(ctx) }, options);
  const { window, tree } = opened;
  const title = tree.window.title || window.title;
  // mask: a stored link opened here carries its token in the address bar (tree.text / url); the output shows the handle.
  return {
    ...text(mask([
      `Opened in the person's own ${opened.browser}, window ${window.hwnd} "${title}" – their profile and logins. I go on there with computer.ui_tree / computer.act (a password as its secret:// handle).`,
      ...(opened.focused ? [] : [`I did not bring this window to the front; ${opened.browser} draws a page only in a window that is not covered.`]),
      ...(opened.frame ? [opened.frame] : []),
      `${tree.count} elements${tree.truncated ? ' (truncated – computer.ui_tree with maxNodes or a name reads more)' : ''}. Format: role "name" [ref] #automationId = value [state] (actions) @centre-x,centre-y`,
      UNTRUSTED, tree.text,
    ].join('\n'))),
    structured: { url: mask(opened.url), window: window.hwnd, app: window.process },
  };
}

/** The browser.* tools; `computer` reaches the person's own Chrome (browser.open where: 'chrome'), `ownChrome` is the tests' seam for starting it. */
export function browserTools(browser: BrowserService, computer?: ComputerService, ownChrome: OwnChromeOptions = {}): ToolDef[] {
  const places = new Places();

  const open = defineTool<{ url: string; newTab?: boolean; tab?: string; where?: Place | 'chrome' }>({
    name: 'browser.open', replaces: { 'browser.navigate': true },
    description: "Opens a web page and returns its snapshot: refs for one browser.act or a whole job with browser.moonwalk. I close my tabs in a person's browser when done (browser.tabs). where says whose browser it is. own is mine, with the logins I made in it. chat is this chat's area beside its messages, where everyone here sees the page and works along. global is the person's own pane, theirs across all chats; a login the person makes in chat or global holds in both. chrome is the person's own Chrome or Edge on this PC, with their profile and logins: it comes back as a UI tree, and I work in that window with computer.act.",
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', minLength: 1, maxLength: 4000, description: 'A stored link with a token works as secret://<id>.' },
        newTab: { type: 'boolean', description: 'Else my own current tab (in chat or global: my preview tab).' },
        tab: TAB_PROP,
        where: { ...WHERE_PROP, enum: [...WHERE_PROP.enum, 'chrome'], description: 'Default where I last worked here.' },
      },
      required: ['url'], additionalProperties: false,
    },
    category: 'read', remote: true, waitsOn: 'page',
    needs: { gate: 'web', web: 'open', more: gotchaNeeds },
    describe: (args) => gotchaAction(args.url) ?? ({ summary: `Open ${args.url}${args.where === 'chrome' ? " in the person's own Chrome" : ''}`, resource: hostOf(args.url), reversible: true, external: false }),
    async run(args, ctx) {
      const { text: url, mask } = await typedText(ctx, args.url); // a stored link opens with its value; the handle stays in the output
      if (args.where === 'chrome') {
        ctx.status(`opening ${hostOf(args.url) ?? 'a page'} in the person's own Chrome`);
        return inOwnChrome(computer, ownChrome, ctx, url, mask);
      }
      ctx.status(`opening ${hostOf(args.url) ?? 'a page'}`);
      const on: On = { tab: args.tab, where: args.where };
      const place = places.use(ctx, on);
      if (place !== 'own') {
        const newTab = args.tab ? false : args.newTab; // left out: the agent's preview tab there (main/workspace-marks.ts)
        const result = await sideCall(ctx, { action: 'open', url, ...(newTab === undefined ? {} : { newTab }), ...sideOn(ctx, place, on) });
        const page = sidePage(result);
        const head = result.shown === false ? notShown(place) : undefined; // 6A2/8-1.13: never "it is in your pane" when it is not
        const tidy = result.leftovers?.length ? `\nYou still have ${result.leftovers.length} other tabs of your own open here (${result.leftovers.join(', ')}): close those you no longer need with browser.tabs. Tabs that are not yours stay open.` : '';
        return { ...text(mask(pageText(ctx, place, page, result.text ?? '', head)) + tidy), structured: { url: mask(page.url), tab: page.tab, ...(result.shown === undefined ? {} : { shown: result.shown }) } };
      }
      const state = await browser.open(ctx.agent.id, { url, newTab: args.newTab, tab: args.tab, use: useOf(ctx) });
      return { ...text(mask(pageText(ctx, place, state, state.snapshot))), structured: { url: mask(state.url), tab: state.tab } };
    },
  });

  const act = defineTool<ActCall>({
    name: 'browser.act',
    replaces: { 'browser.batch': true, 'browser.click': (args) => ({ action: 'click', ...args }) },
    description: 'Acts on the page (click, fill, select, press, upload, drag, draw) and returns what changed. I name the element by its ref from the last snapshot, the surest way, or by role and name, label, placeholder or text. fill sets a field\'s value at once; type presses real keys, which autocomplete fields need. A secret or a 2FA code goes in as its handle (secret://<id>), so the value never reaches me. For several clicks use browser.moonwalk. For a fixed sequence use steps: it stops at the first that fails and says how many ran. submit: true marks the action that sends, posts, pays, books or signs in; it is journaled as an outside effect.',
    inputSchema: { type: 'object', properties: { ...STEP_PROPS, steps: STEPS_PROP, motion: MOTION_PROP, full: FULL_PROP, tab: TAB_PROP, where: WHERE_PROP }, additionalProperties: false },
    category: 'device', remote: true, waitsOn: 'page',
    needs: { gate: 'web', web: 'tab', files: ['files'], more: stepNeeds },
    describe: (args) => {
      const acts = actsOf(args);
      const outside = acts.some((step) => step.submit === true);
      return { summary: args.steps ? `Batch of ${acts.length}: ${acts.map(stepSummary).join('; ')}`.slice(0, 900) : stepSummary(acts[0]!), reversible: !outside, external: outside };
    },
    // an older linked PC knows several steps as browser.batch, and no wait between them
    wire: (args) => ({
      name: args.steps ? 'browser.batch' : 'browser.act', args: { ...args },
      ...(args.steps && actsOf(args).some((step) => step.waitFor) ? { since: '0.3.70' } : {}),
      ...(actsOf(args).some((step) => step.action === 'draw') ? { since: '0.3.78-beta.2' } : {}),
    }),
    run(args, ctx) {
      const { tab, where, full, motion } = args;
      const acts = actsOf(args);
      if (!args.steps) return runSteps(browser, places, ctx, { tab, where, full, motion, steps: acts });
      let on = tab; // after a wait the run goes on in the tab it waited on: the one its last steps answered for
      return runWithWaits<ActArgs>(acts, ctx, { place: { tab, where }, sends: (step) => step.submit === true }, async (steps, before) => {
        const output = await runSteps(browser, places, ctx, { tab: on, where, full, motion, steps }, before, acts.length);
        on = (output.structured as { tab?: string } | undefined)?.tab ?? on;
        return output;
      });
    },
  });

  const screenshot = defineTool<On & { fullPage?: boolean }>({
    name: 'browser.screenshot',
    description: 'Takes a picture of a tab, for what only the look tells: layout, an image, a chart. Elements to act on come from browser.snapshot.',
    inputSchema: { type: 'object', properties: { tab: TAB_PROP, fullPage: { type: 'boolean', description: 'The whole page (my own browser).' }, where: WHERE_PROP }, additionalProperties: false },
    category: 'read', remote: true,
    needs: { gate: 'web', web: 'tab' },
    describe: () => ({ summary: 'Screenshot of the browser page', reversible: true, external: false }),
    async run(args, ctx) {
      const place = places.use(ctx, args);
      if (place !== 'own') {
        const result = await sideCall(ctx, { action: 'screenshot', ...sideOn(ctx, place, args) });
        if (!result.image) throw new Error("The person's browser sent no picture.");
        const page = sidePage(result);
        return imageOutput({ data: Buffer.from(result.image.data, 'base64'), mime: result.image.mime }, tabLine(place, page), { url: page.url, tab: page.tab });
      }
      const shot = await browser.screenshot(ctx.agent.id, { tab: args.tab, fullPage: args.fullPage, use: useOf(ctx) });
      return imageOutput(shot, tabLine(place, shot), { url: shot.url, tab: shot.tab });
    },
  });

  const tabs = defineTool<{ close?: string; activate?: string; asked?: boolean; where?: On['where'] }>({
    name: 'browser.tabs',
    description: "Lists the open tabs and recent downloads, closes a tab or switches to one of mine. In chat and global I close the tabs listed as yours (I opened them and nobody else took them over) once done; others too, in Secure mode only when the person asked me to (asked: true). There I also see that area's tabs on the person's other PCs, which is what the people there have open.",
    inputSchema: { type: 'object', properties: { close: { ...TAB_ID, description: 'A tab to close.' }, asked: { type: 'boolean', description: 'Only in Secure mode: the person asked me to close this tab, though it is not mine.' }, activate: { ...TAB_ID, description: 'One of my tabs to switch to.' }, where: WHERE_PROP }, additionalProperties: false },
    category: 'read', remote: true,
    needs: { gate: 'web', web: 'tab' },
    describe: (args) => ({ summary: args.close ? `Close tab ${args.close}` : 'List browser tabs', reversible: true, external: false }),
    async run(args, ctx) {
      const place = places.use(ctx, { where: args.where, tab: args.close ?? args.activate });
      if (place !== 'own') {
        if (args.activate) throw new Error('Pass tab to work in another of these tabs.');
        const { space } = sideOn(ctx, place, {});
        const result = await sideCall(ctx, args.close ? { action: 'close', tab: args.close, space, ...(args.asked || modeOf(ctx.services.security) === 'trust' ? { asked: true } : {}) } : { action: 'tabs', space });
        const lines = (result.tabs ?? []).map((tab) => `- ${tab.id}${tab.active ? ' (the person looks at it)' : ''} · ${tab.url} · "${tab.title}"${tab.mine ? ' · yours' : tab.by ? ` · opened by ${tab.by}` : ''}`);
        const others = args.close ? [] : otherPcTabs(ctx.services, space ?? GLOBAL_SPACE);
        return { ...text([lines.length ? lines.join('\n') : 'No open tabs.', ...others].join('\n')), structured: { tabs: result.tabs ?? [] } };
      }
      const result = await browser.tabs(ctx.agent.id, { close: args.close, activate: args.activate, use: useOf(ctx) });
      const lines = result.tabs.map((tab) => `- ${tab.tab}${tab.active ? ' (current)' : ''} · ${tab.url} · "${tab.title}"`);
      if (!lines.length) lines.push('No open tabs.');
      if (result.downloads.length) lines.push('Downloads (workspace):', ...result.downloads.map((file) => `- ${file}`));
      return { ...text(lines.join('\n')), structured: result };
    },
  });

  return [open, snapshotTool(browser, places), act, moonTool(browser, places), screenshot, tabs, ...inspectTools(browser, places), ...secretTools(browser)];
}
