// computer.act: the one tool that acts on a PC – on an element by its ref, with the mouse or with the keyboard, one action or
// several as `steps` (each with its own `waitFor`). Each action is done by the code that always did it: the element steps
// (element-tool.ts) and the tools computer.click, type, key, scroll, drag and draw (tools.ts), which agents no longer see but may
// still call. So an action asks the gate, judges a typed secret and reads back exactly like the old call of the same kind.
// Owns: the fields of an action, which of them belong to which action, which tool does it (`planOf`), finding an element by
// its name for the actions that need its place, and the form an older linked PC understands (`wire`). Never: moves the
// pointer or types itself, guesses between two elements of one name, or leaves out a field it was given – it refuses it.

import type { ActionDescription, ToolContext, ToolDef, ToolOutput } from '../tools/types.ts';
import { failure, text } from '../tools/types.ts';
import { defineTool } from '../tools/builtin/util.ts';
import { toErrorData, WorkforceError } from '../../shared/errors.ts';
import { MOTION_STYLES, type MotionStyle } from '../../shared/model/pointer-motion.ts';
import type { Need } from '../security/needs.ts';
import { waitNeeds } from '../waits/condition.ts';
import { readSteps, runWithWaits, type WithWait } from '../waits/steps.ts';
import type { ActExpectation } from './element-act.ts';
import { ELEMENT_ACTIONS, EXPECT_ARG } from './element-tool.ts';
import { OFFSET_SCHEMA, type Anchor, type Offset, type Spot } from './anchors.ts';
import { deviceAction, onThisPc, type RefLabels, type WindowApps } from './seen.ts';
import type { ComputerService } from './service.ts';
import { callerOf } from './lease.ts';
import { ASKED_ARG } from './tool-notes.ts';
import { BATCH_MAX, said } from './flow-tools.ts';
import { BOX_SCHEMA } from '../secrets/input-replay.ts';
import { DRAW_WORDS } from '../tools/draw.ts';
import type { Area } from '../secrets/input-place.ts';

const NAME = 'computer.act';
/** The version a linked PC needs for what its computer.* tools of before cannot say. */
const SINCE = '0.3.70';
/** …and for draw. */
const DRAW_SINCE = '0.3.78-beta.2';

/** The clicks as computer.click takes them. */
const CLICKS = {
  click: {}, double_click: { count: 2 }, triple_click: { count: 3 }, right_click: { button: 'right' }, middle_click: { button: 'middle' }, hover: { button: 'none' },
} as const;
const ACTIONS = [
  'invoke', 'set_value', 'toggle', 'expand', 'collapse', 'select', 'focus', 'scroll', 'scroll_into_view',
  'click', 'double_click', 'triple_click', 'right_click', 'middle_click', 'hover', 'wheel', 'drag', 'draw', 'type', 'press',
  'focus_window', 'window_close', 'window_minimize', 'window_maximize', 'window_restore',
] as const;
type Action = typeof ACTIONS[number];

const SPOT = { type: 'object', properties: { ref: { type: 'string', minLength: 2, maxLength: 16 }, x: { type: 'number' }, y: { type: 'number' } }, additionalProperties: false };
const STEP_PROPS = {
  action: { type: 'string', enum: [...ACTIONS] },
  ref: { type: 'string', maxLength: 20, description: 'The element, from computer.ui_tree.' },
  name: { type: 'string', maxLength: 200, description: 'Finds the element instead of a ref.' },
  automationId: { type: 'string', maxLength: 200 },
  role: { type: 'string', maxLength: 40 },
  window: { type: 'integer', description: 'A window id from computer.windows: alone for focus_window and window_*.' },
  x: { type: 'number', description: 'With y: a point instead of an element, for the clicks, hover and wheel.' },
  y: { type: 'number' },
  coords: { type: 'string', enum: ['screen', 'screenshot'], description: 'What x and y count in: screen pixels (the default) or the pixels of my last computer.screenshot.' },
  value: { type: 'string', maxLength: 10_000, description: 'set_value and type: the text (in type a newline presses Enter; the handle of an input recording alone enters its clicks); toggle: on or off; scroll: the direction. ' + DRAW_WORDS + ' Points in coords; one mouse, so & runs in turn.' },
  box: { ...BOX_SCHEMA, description: "For type with an input recording: the place it goes to, in pixels from the window's top-left corner; default where its field shows, else where it was recorded." },
  key: { type: 'string', maxLength: 40, description: 'For press: a key or shortcut, e.g. "ctrl+s".' },
  repeat: { type: 'integer', minimum: 1, maximum: 50, description: 'For press: how often.' },
  dy: { type: 'integer', minimum: -50, maximum: 50, description: 'For wheel: notches, positive is down.' },
  dx: { type: 'integer', minimum: -50, maximum: 50, description: 'For wheel: notches, positive is right.' },
  from: { ...SPOT, description: "For drag, where it starts: {ref} an element's centre, {ref, x, y} a point inside it as fractions 0–1, or {x, y} a point." },
  to: { ...SPOT, description: 'For drag, where the mouse lets go, in the same shapes.' },
  by: { ...OFFSET_SCHEMA, description: 'For drag, in place of to: {dx, dy} in screen pixels from the start.' },
  durationMs: { type: 'integer', minimum: 50, maximum: 10_000, description: 'For drag: how long it takes; sliders, timelines and selections follow a slow one.' },
  expect: EXPECT_ARG,
  motion: { type: 'string', enum: [...MOTION_STYLES], description: 'How the pointer moves: human (the default, a hand-like curve in the style of the person recorded), glide (short and visible) or instant.' },
  asked: ASKED_ARG,
};
const STEPS_PROP = {
  type: 'array', minItems: 1, maxItems: BATCH_MAX, items: { type: 'object' },
  description: 'In place of one action: several, in order, each with the fields of one action, e.g. [{action: "set_value", ref: "e7", value: "report.pdf"}, {action: "press", key: "enter", waitFor: {gone: "Save as"}}]. A step with only waitFor waits.',
};

interface Fields {
  ref?: string; name?: string; automationId?: string; role?: string; window?: number;
  x?: number; y?: number; coords?: 'screen' | 'screenshot'; value?: string; box?: Area; key?: string; repeat?: number; dx?: number; dy?: number;
  from?: { ref?: string; x?: number; y?: number }; to?: { ref?: string; x?: number; y?: number }; by?: Offset; durationMs?: number;
  expect?: ActExpectation; motion?: MotionStyle; asked?: boolean;
}
type Act = WithWait<Fields & { action?: Action }>;
type ActCall = Act & { steps?: unknown[] };

const FIND = ['ref', 'name', 'automationId', 'role', 'window'] as const;
const POINT = ['x', 'y', 'coords'] as const;
/** The fields an action takes beside `motion`; every other action acts on an element or a window. */
const TAKES: Partial<Record<Action, readonly string[]>> = {
  press: ['key', 'repeat'], type: ['value', 'box', ...FIND], wheel: ['dx', 'dy', ...FIND, ...POINT], drag: ['from', 'to', 'by', 'durationMs', 'coords'], draw: ['value', 'coords'],
};
const ELEMENT_FIELDS = [...FIND, 'value', 'expect'];
/** A value that is one secret handle and nothing else. */
const LONE_HANDLE = /^\s*secret:\/\/[A-Za-z0-9_-]{1,128}\s*$/;
const bad = (message: string) => new WorkforceError('bad_request', message);
const label = (action: string) => action.replace(/_/g, ' ');

/** Which tool does an action and with what; `find`: the element its name stands for goes in first, as that argument. */
interface Plan { by: 'act' | 'click' | 'type' | 'key' | 'scroll' | 'drag' | 'draw'; args: Record<string, unknown>; find?: 'ref' | 'at' }

/** `args` without the fields nobody gave. */
const given = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined));

/** The one action of a call or step as the tool that does it takes it, or why it cannot be done. */
function planOf(step: Act): Plan {
  const { action, waitFor: _, ...args } = step;
  if (!action) throw bad('"action" is missing.');
  const clicks = action in CLICKS ? CLICKS[action as keyof typeof CLICKS] : undefined;
  const point = args.x !== undefined || args.y !== undefined;
  const element = !clicks && !TAKES[action] || clicks && !point && (ELEMENT_ACTIONS as readonly string[]).includes(action);
  const own = TAKES[action] ?? (clicks && !element ? [...FIND, ...POINT] : clicks ? [...ELEMENT_FIELDS, ...POINT] : ELEMENT_FIELDS);
  const closes = action === 'window_close' || action === 'press' || action === 'invoke' || Boolean(clicks); // own-windows.ts
  const takes = closes ? [...own, 'asked'] : own;
  const extra = Object.keys(args).filter((key) => args[key as keyof Fields] !== undefined && key !== 'motion' && !takes.includes(key));
  if (extra.length) {
    const front = (action === 'press') && extra.some((key) => (FIND as readonly string[]).includes(key));
    throw bad(`${label(action)} takes ${takes.join(', ')}, not ${extra.join(', ')}.${front ? ' It goes to the window in front: a step with focus (an element) or focus_window (a window) before it brings the right one there.' : ''}`);
  }
  const named = args.name !== undefined || args.automationId !== undefined || args.role !== undefined;
  if (element) {
    const { coords: _coords, ...rest } = args;
    return { by: 'act', args: given({ ...rest, action }) };
  }
  if (action === 'draw') {
    if (!args.value) throw bad('draw needs value, the shapes.');
    return { by: 'draw', args: given({ shapes: args.value, coords: args.coords, motion: args.motion }) };
  }
  if (action === 'press') {
    if (!args.key) throw bad('press needs key, e.g. "ctrl+s".');
    return { by: 'key', args: given({ keys: args.key, repeat: args.repeat, asked: args.asked }) };
  }
  if (action === 'drag') return { by: 'drag', args: dragArgs(args) };
  if (action === 'type') {
    if (!args.value) throw bad('type needs value, the text.');
    if (args.value.length > 5000) throw bad('type takes at most 5000 characters at once; a long text goes in with set_value.');
    // The handle alone may be an input recording: it goes into a window, or a place in it, never into an element.
    const lone = LONE_HANDLE.test(args.value);
    if (args.box && (!lone || args.ref !== undefined || named)) throw bad('box goes with the handle of an input recording alone as value, and with window, not with an element.');
    if (lone && args.ref === undefined && !named) return { by: 'type', args: given({ text: args.value, window: args.window, box: args.box }) };
    if (args.window !== undefined && args.ref === undefined && !named) throw bad('type goes to the window in front, or into an element (ref, or name with window): a step with focus_window before it brings a window there.');
    return { by: 'type', args: given({ text: args.value, ref: args.ref }), ...(args.ref === undefined && named ? { find: 'ref' as const } : {}) };
  }
  // the pointer at a point, or over an element: its place as I last saw it
  if (point && (args.x === undefined || args.y === undefined)) throw bad('A point needs both x and y.');
  if (point && (args.ref !== undefined || named)) throw bad(`${label(action)} takes an element or a point (x and y), not both.`);
  if (point && args.window !== undefined) throw bad('x and y count on the screen, not in a window: window stays out, and a step with focus_window before it brings that window to the front.');
  if (action === 'wheel' && !args.dx && !args.dy) throw bad('wheel needs dy (notches, positive is down) or dx.');
  if (clicks && !point && args.ref === undefined && !named) throw bad(`${label(action)} needs an element (ref) or a point (x and y).`);
  const place = point ? { x: args.x, y: args.y, coords: args.coords } : { at: args.ref === undefined ? undefined : { ref: args.ref } };
  return {
    by: clicks ? 'click' : 'scroll',
    args: given({ ...place, dx: args.dx, dy: args.dy, ...clicks, motion: args.motion, asked: args.asked }),
    ...(!point && args.ref === undefined && named ? { find: 'at' as const } : {}),
  };
}

function dragArgs({ from, to, by, coords, durationMs, motion }: Fields): Record<string, unknown> {
  const spot = (value: Fields['from'], name: string): Spot => {
    if (value?.ref) return value as Anchor;
    if (value?.x === undefined || value.y === undefined) throw bad(`drag: ${name} is {ref}, {ref, x, y} or {x, y}.`);
    return { x: value.x, y: value.y };
  };
  if (!to === !by) throw bad('drag needs from, and either to (where the mouse lets go) or by ({dx, dy}).');
  return given({ from: spot(from, 'from'), to: to && spot(to, 'to'), by, coords, durationMs, motion });
}

/** What a call does: its one action, or its steps – each with its plan (none for a step that only waits). */
function actsOf(call: ActCall): Array<{ step: Act; plan?: Plan }> {
  const one = Object.keys(STEP_PROPS).filter((key) => key !== 'motion' && call[key as keyof ActCall] !== undefined);
  if (!call.steps) {
    if (!call.action) throw bad(`${NAME}: "action" is missing – or steps, each with its action.`);
    return [{ step: call, plan: planOf(call) }];
  }
  if (one.length) throw bad(`${NAME} takes one action or steps: with steps, ${one.join(', ')} goes into a step.`);
  return stepsOf(call.steps).map((given, index) => {
    const step = { ...(call.motion && given.action ? { motion: call.motion } : {}), ...given };
    if (step.waitFor && Object.keys(step).length === 1) return { step };
    try { return { step, plan: planOf(step) }; } catch (error) { throw bad(`steps[${index}]: ${toErrorData(error).message}`); }
  });
}
const stepsOf = (steps: readonly unknown[]): Act[] => readSteps<Fields & { action?: Action }>(steps, { tool: NAME, properties: STEP_PROPS, required: [], on: 'screen' });

/** What the waits of the steps read, as for one action. A step that cannot be read needs nothing: with one, none runs. */
function stepNeeds(call: ActCall): Need[] {
  const steps = (call.steps ?? []).flatMap((step) => { try { return stepsOf([step]); } catch { return []; } });
  return steps.flatMap((step) => waitNeeds({ ...step }, 'computer', 'screen'));
}

/** The step as an older PC's tools take it, undefined when they have no word for it. */
function oldForm({ by, args, find }: Plan): { tool: Plan['by']; args: Record<string, unknown> } | undefined {
  if (find || (by === 'click' && args.at)) return undefined;
  if (by !== 'drag') return { tool: by, args };
  const { from, to, by: offset, coords, ...rest } = args as { from: Spot; to?: Spot; by?: Offset; coords?: string };
  if ('ref' in from) return to && !('ref' in to) ? undefined : { tool: by, args: given({ from, to, by: offset, ...rest }) };
  if (to ? 'ref' in to : coords === 'screenshot') return undefined;
  const end = (to as { x: number; y: number } | undefined) ?? { x: from.x + offset!.dx, y: from.y + offset!.dy };
  return { tool: by, args: given({ x1: from.x, y1: from.y, x2: end.x, y2: end.y, coords, ...rest }) };
}

/** computer.act over the tools that do its actions, and the facts they share (tools.ts computerTools). */
export function actTool(computer: ComputerService, refLabels: RefLabels, apps: WindowApps, tools: Record<Plan['by'], ToolDef>): ToolDef {
  const nameOf = (step: Act) => `"${step.name ?? step.automationId ?? step.role}"`;

  function describeOne({ step, plan }: { step: Act; plan?: Plan }, ctx: ToolContext): ActionDescription {
    if (!plan) return deviceAction('Wait', ctx);
    const action = tools[plan.by].describe!(plan.args, ctx);
    if (!plan.find) return action;
    // found by its name: its window's app is known only while it is the one in front (click and type act there)
    const app = step.window === undefined || step.window === apps.front ? apps.app(apps.front) : undefined;
    return { ...action, summary: `${action.summary} (${nameOf(step)})`, resource: deviceAction('', ctx, true, app).resource };
  }

  /** The ref of the one element a step names; none or several are the agent's to sort out. */
  async function find(step: Act, ctx: ToolContext): Promise<string> {
    const { window, name, automationId, role } = step;
    const found = await computer.find({ window, name, automationId, role, max: 5, signal: ctx.signal, caller: callerOf(ctx) });
    refLabels.learn(found.text, window ?? apps.front);
    const ref = /\[ref=([a-z0-9]+)\]/i.exec(found.text)?.[1];
    if (!found.count || !ref) throw new WorkforceError('not_found', `No element matches ${nameOf(step)}. computer.ui_tree shows what is there.`);
    if (found.count > 1) throw new WorkforceError('conflict', `Several elements match ${nameOf(step)}; a ref names one:\n${found.text}`);
    return ref;
  }

  async function runOne(step: Act, plan: Plan, ctx: ToolContext): Promise<ToolOutput> {
    const ref = plan.find ? await find(step, ctx) : undefined;
    return tools[plan.by].run({ ...plan.args, ...(ref ? { [plan.find!]: plan.find === 'at' ? { ref } : ref } : {}) }, ctx);
  }

  async function runSteps(steps: Act[], before: number, total: number, ctx: ToolContext): Promise<ToolOutput> {
    const lines: string[] = [];
    let done = 0;
    let stopped: string | undefined;
    for (const step of steps) {
      const at = `${before + done + 1} (${step.action ? label(step.action) : 'wait'})`;
      if (!step.action) { done++; continue; } // only waits: runWithWaits does it after this part
      try {
        const output = await runOne(step, planOf(step), ctx);
        lines.push(`#${before + done + 1} ${label(step.action)}: ${said(output)}`);
        if (output.isError) { stopped = `step ${at} did not do what it should (above)`; break; }
      } catch (error) { stopped = `step ${at} failed: ${toErrorData(error).message}`; break; }
      done++;
    }
    const head = `Batch: ${before + done} of ${total} steps done${stopped ? ` – ${stopped}` : ''}`;
    const body = [/[.!?]$/.test(head) ? head : `${head}.`, ...lines].join('\n');
    return { ...(stopped ? failure(body) : text(body)), structured: { done, total: steps.length } };
  }

  return defineTool<ActCall>({
    name: NAME,
    description: "Acts in a window: on a UI element by its ref, or by mouse or keyboard. Refs come from computer.ui_tree; linked PCs work too. invoke, set_value, toggle, select, expand and collapse need no mouse, so they work beside someone using the PC: first choice, and only while the element still is what I saw. click, hover, wheel, drag and draw (free strokes and shapes) move the real pointer, type and press go to the window in front: shared with the person. I close my windows once done ([yours] in computer.windows); others too, in Secure mode only if asked (asked: true). A secret goes in as its handle (secret://<id>) through set_value or type. An input recording's handle (computer.record_input: a PIN pad, a drawing) enters its clicks once through type, in its window, named or in front; the answer says what differed and happened. Steps run several actions in one call, in order, until one fails.",
    inputSchema: { type: 'object', properties: { ...STEP_PROPS, steps: STEPS_PROP }, additionalProperties: false },
    category: 'device', remote: true, waitsOn: 'screen',
    needs: { gate: 'computer', app: true, more: stepNeeds },
    describe(call, ctx) {
      const steps = actsOf(call).map((act) => describeOne(act, ctx));
      if (!call.steps) return steps[0]!;
      return {
        summary: `Batch of ${steps.length}: ${steps.map((step) => step.summary).join('; ')}`.slice(0, 900),
        resource: steps.find((step) => step.resource)?.resource,
        reversible: steps.every((step) => step.reversible === true),
        external: steps.some((step) => step.external),
      };
    },
    wire(call) {
      const acts = actsOf(call);
      if (acts.some(({ plan }) => plan?.by === 'draw')) return { name: NAME, args: { ...call }, since: DRAW_SINCE };
      const old = acts.map(({ step, plan }) => (plan && !(call.steps && step.waitFor) ? oldForm(plan) : undefined));
      if (old.some((step) => !step)) return { name: NAME, args: { ...call }, since: SINCE };
      const wait = call.waitFor ? { waitFor: call.waitFor } : {};
      if (call.steps) return { name: 'computer.batch', args: { steps: old, ...wait } };
      return { name: `computer.${old[0]!.tool}`, args: { ...old[0]!.args, ...wait } };
    },
    run(call, ctx) {
      const acts = actsOf(call);
      if (!call.steps) return runOne(acts[0]!.step, acts[0]!.plan!, ctx);
      const steps = acts.map(({ step }) => step);
      return runWithWaits<Fields & { action?: Action }>(steps, ctx, { place: {}, sends: () => false }, (part, before) => runSteps(part, before, steps.length, ctx));
    },
  });
}
