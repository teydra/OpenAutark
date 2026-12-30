// phone.act: the one tool that acts on the phone's screen – tap, swipe, draw, type or press, one action or several as `steps` (each
// with its own `waitFor`). Each action is done by the tool that always did it (phone.tap, swipe, draw, type, key in tools.ts), which
// agents no longer see but may still call. So an action asks the gate, names its app for a kept yes, opens a stored secret and
// answers exactly like the old call of the same kind.
// Owns: the fields of an action, which of them belong to which action, which tool does it (`planOf`), and the form an older
// linked PC understands (`wire`). Never: touches the phone itself, or leaves out a field it was given – it refuses it.

import type { ActionDescription, ToolContext, ToolDef, ToolOutput } from '../tools/types.ts';
import { failure, text } from '../tools/types.ts';
import { defineTool } from '../tools/builtin/util.ts';
import { toErrorData, WorkforceError } from '../../shared/errors.ts';
import type { Need } from '../security/needs.ts';
import { waitNeeds } from '../waits/condition.ts';
import { readSteps, runWithWaits, type WithWait } from '../waits/steps.ts';
import { BATCH_MAX, said } from '../computer/flow-tools.ts';
import { phone, VERIFY } from './step.ts';
import { isShow } from './adb-args.ts';
import { SHOW_SINCE } from './old-app.ts';
import { handlesIn, judgeHandles } from '../secrets/handles.ts';
import { BOX_SCHEMA } from '../secrets/input-replay.ts';
import { DRAW_WORDS } from '../tools/draw.ts';
import type { Area } from '../secrets/input-place.ts';

const NAME = 'phone.act';
/** The version a linked PC needs for what its phone.* tools of before cannot say. */
const SINCE = '0.3.70';
/** …and for draw. */
const DRAW_SINCE = '0.3.78-beta.1';

const ACTIONS = ['tap', 'swipe', 'draw', 'type', 'press'] as const;
type Action = typeof ACTIONS[number];

const STEP_PROPS = {
  action: { type: 'string', enum: [...ACTIONS] },
  x: { type: 'number', description: 'With y: the point to tap, or where a swipe starts.' },
  y: { type: 'number' },
  toX: { type: 'number', description: 'With toY: where the swipe ends.' },
  toY: { type: 'number' },
  via: { type: 'array', items: { type: 'object' }, maxItems: 16, description: 'For swipe: points between start and end, each {x, y}, in order: one unlifted finger passes them, as a lock pattern needs (Autark app 0.3.21+; an older app swipes straight from start to end).' },
  durationMs: { type: 'integer', minimum: 50, maximum: 10_000, description: 'For swipe; 300–500 ms scrolls a list.' },
  value: { type: 'string', maxLength: 2000, description: 'For type: the text; a newline presses Enter. The handle of an input recording alone enters its touches. ' + DRAW_WORDS },
  box: { ...BOX_SCHEMA, description: 'For type with an input recording: the place it goes to, in phone pixels, when its field lies elsewhere now; default where the field shows, else where it was recorded.' },
  key: { type: 'string', minLength: 1, maxLength: 40, description: 'For press. The phone may lie in public. So one I unlock through the Autark app stays under a black cover while I work: whoever is near it neither sees what I do nor gets at it. Is the person at the phone and wants it, show takes the cover off and leaves it open to them. Is nobody there, I press lock once my work is done.' },
  bubble: { type: 'boolean', description: "For tap: true lets Autark's to-do button or its panel take the tap; without it the tap passes through to the app. My own bubble never takes one." },
};
const STEPS_PROP = {
  type: 'array', minItems: 1, maxItems: BATCH_MAX, items: { type: 'object' },
  description: 'In place of one action: several, in order, each with the fields of one action, e.g. [{action: "tap", x: 540, y: 1210}, {action: "type", value: "Hees"}, {action: "press", key: "enter"}]. A step may carry its own waitFor.',
};

interface Fields {
  x?: number; y?: number; toX?: number; toY?: number; via?: Array<{ x: number; y: number }>; durationMs?: number;
  value?: string; box?: Area; key?: string; bubble?: boolean;
}
type Act = WithWait<Fields & { action?: Action }>;
/** `serial`: the phone the call was placed on (tools/placement.ts). */
type ActCall = Act & { steps?: unknown[]; serial?: string };

const TAKES: Record<Action, readonly (keyof Fields)[]> = {
  tap: ['x', 'y', 'bubble'], swipe: ['x', 'y', 'toX', 'toY', 'via', 'durationMs'], draw: ['value'], type: ['value', 'box'], press: ['key'],
};
const FIELDS = Object.keys(STEP_PROPS) as Array<keyof Fields | 'action'>;
const bad = (message: string) => new WorkforceError('bad_request', message);

/** Which tool does an action, and with what. */
interface Plan { by: 'tap' | 'swipe' | 'draw' | 'type' | 'key'; args: Record<string, unknown> }

/** `args` without the fields nobody gave. */
const given = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined));
const isPoint = (value: unknown) => {
  const { x, y, ...more } = (value ?? {}) as Record<string, unknown>;
  return Number.isFinite(x) && Number.isFinite(y) && !Object.keys(more).length;
};

/** The one action of a call or step as the tool that does it takes it, or why it cannot be done. */
function planOf(step: Act): Plan {
  const { action } = step;
  if (!action) throw bad('"action" is missing.');
  const takes = TAKES[action];
  const extra = FIELDS.filter((key) => key !== 'action' && step[key] !== undefined && !takes.includes(key));
  if (extra.length) throw bad(`${action} takes ${takes.join(', ')}, not ${extra.join(', ')}.`);
  const { x, y, toX, toY, via, durationMs, value, box, key, bubble } = step;
  if (action === 'press') {
    if (!key) throw bad('press needs key, e.g. "back".');
    return { by: 'key', args: { key } };
  }
  if (action === 'draw') {
    if (!value) throw bad('draw needs value, the shapes.');
    return { by: 'draw', args: { shapes: value } };
  }
  if (action === 'type') {
    if (!value) throw bad('type needs value, the text.');
    return { by: 'type', args: given({ text: value, box }) };
  }
  if (x === undefined || y === undefined) throw bad(`${action} needs x and y, in phone pixels.`);
  if (action === 'tap') return { by: 'tap', args: given({ x, y, bubble }) };
  if (toX === undefined || toY === undefined) throw bad('swipe needs toX and toY, where it ends.');
  if (via && !via.every(isPoint)) throw bad('via: each point is {x, y}.');
  return { by: 'swipe', args: given({ x1: x, y1: y, x2: toX, y2: toY, via, durationMs }) };
}

/** What a call does: its one action, or its steps – each with its plan (none for a step that only waits). */
function actsOf(call: ActCall): Array<{ step: Act; plan?: Plan }> {
  if (!call.steps) {
    if (!call.action) throw bad(`${NAME}: "action" is missing – or steps, each with its action.`);
    return [{ step: call, plan: planOf(call) }];
  }
  const one = FIELDS.filter((key) => call[key] !== undefined);
  if (one.length) throw bad(`${NAME} takes one action or steps: with steps, ${one.join(', ')} goes into a step.`);
  return stepsOf(call.steps).map((step, index) => {
    if (step.waitFor && Object.keys(step).length === 1) return { step };
    try { return { step, plan: planOf(step) }; } catch (error) { throw bad(`steps[${index}]: ${toErrorData(error).message}`); }
  });
}
const stepsOf = (steps: readonly unknown[]): Act[] => readSteps<Fields & { action?: Action }>(steps, { tool: NAME, properties: STEP_PROPS, required: [], on: 'phone' });

/** What the waits of the steps read, as for one action. A step that cannot be read needs nothing: with one, none runs. */
function stepNeeds(call: ActCall): Need[] {
  const steps = (call.steps ?? []).flatMap((step) => { try { return stepsOf([step]); } catch { return []; } });
  return steps.flatMap((step) => waitNeeds({ ...step }, 'phone', 'phone'));
}

/** phone.act over the tools that do its actions. */
export function actTool(tools: Record<Plan['by'], ToolDef>): ToolDef {
  const jobOf = ({ by, args }: Plan) => {
    const job = tools[by].needs?.job;
    return typeof job === 'function' ? job(args) : job;
  };
  const describeOne = (plan: Plan | undefined, ctx: ToolContext): ActionDescription => (plan ? tools[plan.by].describe!(plan.args, ctx) : phone('Wait on the phone', ctx, true));
  const runOne = (plan: Plan, serial: string | undefined, ctx: ToolContext) => tools[plan.by].run(given({ ...plan.args, serial }), ctx);

  async function runSteps(steps: Act[], before: number, total: number, serial: string | undefined, ctx: ToolContext): Promise<ToolOutput> {
    const lines: string[] = [];
    let done = 0;
    let stopped: string | undefined;
    let unread = false;
    for (const step of steps) {
      if (!step.action) { done++; continue; } // only waits: runWithWaits does it after this part
      const at = `${before + done + 1} (${step.action})`;
      try {
        const output = await runOne(planOf(step), serial, ctx);
        const line = said(output);
        unread ||= line.endsWith(VERIFY);
        lines.push(`#${before + done + 1} ${step.action}: ${line.replace(VERIFY, '').trim()}`);
        if (output.isError) { stopped = `step ${at} did not do what it should (above)`; break; }
      } catch (error) { stopped = `step ${at} failed: ${toErrorData(error).message}`; break; }
      done++;
    }
    const head = `Batch: ${before + done} of ${total} steps done${stopped ? ` – ${stopped}` : ''}`;
    // the look the single calls ask for, once and only where the batch ends
    const look = unread && (stopped || before + done === total) ? [VERIFY] : [];
    const body = [/[.!?]$/.test(head) ? head : `${head}.`, ...lines, ...look].join('\n');
    return { ...(stopped ? failure(body) : text(body)), structured: { done, total: steps.length } };
  }

  return defineTool<ActCall>({
    name: NAME,
    description: "Acts on the phone's screen: tap, swipe, draw (several fingers), type into the focused field or press a key. Use @x,y from phone.ui_tree (phone pixels). press takes back, home, recents, enter, wakeup (screen on, lock stays) and lock (screen off too); on the phone with the Autark app also wake (under a black cover), show (cover off), notifications (read messages and codes with phone.ui_tree) and quick_settings; over ADB also delete, tab, escape, arrows, page_up, page_down. A swipe up scrolls. type takes any text through the Autark app, only ASCII over ADB; a secret as its handle (secret://<id>). An input recording's handle (pattern, PIN keypad, drawing) enters its touches once, on any screen, in Android's unlock prompt in apps up to Android 16. After several wrong ones Android makes all wait. For several taps use phone.moonwalk. A fixed sequence runs as steps, up to the first that fails.",
    inputSchema: { type: 'object', properties: { ...STEP_PROPS, steps: STEPS_PROP }, additionalProperties: false },
    category: 'device', remote: true, onPhone: true, waitsOn: 'phone',
    replaces: { 'phone.click': (args) => ({ ...args, action: 'tap' }) },
    oldFields: { x1: 'x', y1: 'y', x2: 'toX', y2: 'toY', text: 'value' },
    needs: {
      gate: 'phone', more: stepNeeds,
      // one action: as its own tool. Steps: a kept yes covers them only when each of them merely looks; else they ask for themselves.
      job(args) {
        try {
          const plans = actsOf(args as ActCall).flatMap(({ plan }) => (plan ? [plan] : []));
          if (!(args as ActCall).steps) return jobOf(plans[0]!);
          return plans.every((plan) => jobOf(plan) === 'look') ? 'look' : undefined;
        } catch { return undefined; } // describe refuses the call before anyone is asked
      },
      async scope(args, ctx) {
        const { steps, serial } = args as ActCall;
        if (steps) return undefined;
        const { by, args: own } = planOf(args as ActCall);
        return tools[by].needs?.scope?.(given({ ...own, serial }), ctx);
      },
    },
    describe(call, ctx) {
      const acts = actsOf(call);
      const steps = acts.map(({ plan }) => describeOne(plan, ctx));
      if (!call.steps) return steps[0]!;
      // A handle the catalog lacks stops the batch before its first step, as it stops phone.type before the phone; no new ask.
      const judged = judgeHandles(ctx, handlesIn(acts.flatMap(({ plan }) => (plan?.by === 'type' ? [String(plan.args.text)] : []))));
      if ('problem' in judged) throw new WorkforceError('forbidden', judged.problem);
      return {
        summary: `Batch of ${steps.length}: ${steps.map((step) => step.summary).join('; ')}`.slice(0, 900),
        resource: steps[0]!.resource,
        reversible: steps.every((step) => step.reversible === true),
        external: steps.some((step) => step.external),
      };
    },
    wire(call) {
      if (call.steps) {
        const plans = actsOf(call).flatMap(({ plan }) => (plan ? [plan] : []));
        const since = plans.some((plan) => plan.by === 'draw') ? DRAW_SINCE : plans.some((plan) => plan.by === 'key' && isShow(plan.args.key)) ? SHOW_SINCE : SINCE;
        return { name: NAME, args: { ...call }, since };
      }
      const { by, args } = planOf(call);
      if (by === 'draw') return { name: NAME, args: { ...call }, since: DRAW_SINCE };
      return { name: `phone.${by}`, args: given({ ...args, serial: call.serial, waitFor: call.waitFor }), ...(by === 'key' && isShow(args.key) ? { since: SHOW_SINCE } : {}) };
    },
    run(call, ctx) {
      const acts = actsOf(call);
      if (!call.steps) return runOne(acts[0]!.plan!, call.serial, ctx);
      const steps = acts.map(({ step }) => step);
      return runWithWaits<Fields & { action?: Action }>(steps, ctx, { place: given({ serial: call.serial }), sends: () => false }, (part, before) => runSteps(part, before, steps.length, call.serial, ctx));
    },
  });
}
