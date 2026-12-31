// computer.wait and computer.batch (KI-Runde 17.11.2026: 297 shell calls that only slept between screen steps, seven round
// trips per repeated cycle). Agents now see `waitFor` of computer.ui_tree and `steps` of computer.act instead; these two
// stay for calls under their old names, also from and to linked PCs of another version:
// - computer.wait waits until an element whose name holds a text shows in a window, a window whose title holds a text
//   is open, or simply for a time – up to WAIT_MAX_MS, in the one wait engine (waits/engine.ts) – and answers what it
//   found (the element lines carry refs for computer.act). Its screen probe also serves `waitFor` after a PC step.
// - computer.batch runs up to BATCH_MAX steps of the acting tools (act, click, type, key, scroll, drag, wait) in order in
//   one call, each checked against its own tool's schema, stopping at the first that fails; I get how many ran and each
//   step's answer. The steps are the tools themselves (computer/tools.ts passes them in), so a step is what a direct call
//   would be – its summary, its secret handling, its read-back.
// Owns: the two tools' schemas, what one look at the screen judges, and the batch's run and answer. Never: keeps time,
// retries a step, or runs a step a direct call of its tool would refuse.

import type { ActionDescription, ToolContext, ToolDef, ToolOutput } from '../tools/types.ts';
import { failure, text } from '../tools/types.ts';
import { defineTool } from '../tools/builtin/util.ts';
import { coerce, validate } from '../tools/validate.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { seconds, waitLine, waitUntil, type Probe } from '../waits/engine.ts';
import { changedProbe } from '../waits/probes.ts';
import { createHash } from 'node:crypto';
import type { ComputerService, WindowInfo } from './service.ts';
import { deviceAction as device, onThisPc, type RefLabels, type WindowApps } from './seen.ts';
import { callerOf } from './lease.ts';

export const WAIT_MAX_MS = 60_000;
/** A wait for a text or title without its own time waits this long at most. */
const WAIT_DEFAULT_MS = 15_000;
const POLL_MS = 1_000;
export const BATCH_MAX = 20;
/** The tools a batch step may be, by the short name the step uses. */
export const BATCH_STEPS = ['act', 'click', 'type', 'key', 'scroll', 'drag', 'wait'] as const;

type WaitArgs = { text?: string; title?: string; window?: number; ms?: number };

/** The helper's "there is no such window" (or none in front). */
const gone = (error: unknown) => error instanceof WorkforceError && error.code === 'not_found';

/** One look at the screen: an element whose name holds `text` (in the window `title` names, else `window`), or that window. */
function screenProbe(computer: ComputerService, refLabels: RefLabels, apps: WindowApps, ctx: ToolContext, wanted: Omit<WaitArgs, 'ms'>): Probe {
  const caller = callerOf(ctx);
  return {
    everyMs: POLL_MS,
    async check(signal) {
      let window: WindowInfo | undefined;
      if (wanted.title) {
        const list = await computer.windows(signal);
        if (onThisPc(ctx)) apps.learn(list);
        const title = wanted.title.toLowerCase();
        window = list.find((item) => item.title.toLowerCase().includes(title) && (wanted.window === undefined || item.hwnd === wanted.window));
        if (!window) return undefined;
        if (!wanted.text) return `window ${window.hwnd} "${window.title}" · ${window.process || 'unknown'}`;
      }
      const where = window?.hwnd ?? wanted.window;
      const found = await computer.find({ window: where, name: wanted.text, signal, caller }).catch((error) => {
        // Between two windows nothing is in front, and one a title found may just have closed: not yet.
        if (wanted.window === undefined && gone(error)) return undefined;
        throw error;
      });
      if (!found?.count) return undefined;
      refLabels.learn(found.text, where ?? apps.front);
      return `\n${found.text}`;
    },
  };
}

/** The window in front (or the one named): its elements and words; where it has hardly any (a game draws itself), its picture too. */
function windowChanged(computer: ComputerService, window: number | undefined): Probe {
  return changedProbe(async (signal) => {
    const tree = await computer.windowText({ window, signal }).catch((error) => { if (gone(error)) return undefined; throw error; });
    if (!tree) return undefined;
    const read = `${tree.window.hwnd}\n${tree.text}`;
    if (tree.count >= 8) return read; // a frame and its three buttons alone are fewer
    const shot = await computer.screenshot({ window: tree.window.hwnd, signal });
    return `${read}\n${createHash('sha1').update(shot.data).digest('hex')}`;
  }, POLL_MS);
}

/** Met once no element's name holds `text` any more, in the window that was in front when the looking began – or it closed. */
function goneProbe(computer: ComputerService, ctx: ToolContext, name: string, window: number | undefined): Probe {
  const caller = callerOf(ctx);
  return {
    everyMs: POLL_MS,
    async check(signal) {
      window ??= (await computer.windows(signal)).find((item) => item.foreground)?.hwnd;
      try {
        const found = await computer.find({ window, name, signal, caller });
        return found.count || found.truncated ? undefined : '';
      } catch (error) {
        if (!gone(error)) throw error;
        return window === undefined ? undefined : ''; // with no window in front nothing is proven
      }
    },
  };
}

export function waitTool(computer: ComputerService, refLabels: RefLabels, apps: WindowApps): ToolDef {
  return defineTool<WaitArgs>({
    name: 'computer.wait', hidden: 'computer.ui_tree',
    description: `Waits until an element whose name holds a text shows in a window, or a window whose title holds a text is open – or simply for ms – up to ${WAIT_MAX_MS / 1000} s. Then I get what came, with refs for computer.act.`,
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', minLength: 1, maxLength: 200, description: 'Part of an element\'s name.' },
        title: { type: 'string', minLength: 1, maxLength: 200, description: 'Part of a window\'s title; with text, the element is looked for in that window.' },
        window: { type: 'integer', description: 'The window to look in; default the one in front.' },
        ms: { type: 'integer', minimum: 100, maximum: WAIT_MAX_MS, description: `How long at most; alone, how long to wait. Default ${WAIT_DEFAULT_MS / 1000} s.` },
      },
      additionalProperties: false,
    },
    category: 'device', remote: true, waits: true,
    needs: { gate: 'computer', app: true },
    describe: (args, ctx) => device(args.text || args.title ? `Wait for "${String(args.text ?? args.title).slice(0, 60)}"` : `Wait ${seconds(args.ms ?? 0)} s`, ctx, true),
    async run(args, ctx) {
      if (!args.text && !args.title && args.ms === undefined) throw new WorkforceError('bad_request', 'Give text, title or ms.');
      ctx.status('waiting on the screen');
      const probe = args.text || args.title ? screenProbe(computer, refLabels, apps, ctx, args) : undefined;
      const waited = await waitUntil(probe, { timeoutMs: Math.min(WAIT_MAX_MS, Math.max(100, args.ms ?? WAIT_DEFAULT_MS)), signal: ctx.signal });
      const line = waitLine(waited, { condition: Boolean(probe) });
      return probe && !waited.met ? failure(line) : text(line); // a missed condition fails, so a batch stops there
    },
    // `waitFor` text, gone and window after a step on this PC's screen.
    watches: {
      surface: 'screen',
      probe: ({ kind, value }, { args }, ctx) => {
        const window = typeof args.window === 'number' ? args.window : undefined;
        if (kind === 'gone') return goneProbe(computer, ctx, value, window);
        if (kind === 'changed') return windowChanged(computer, window);
        return screenProbe(computer, refLabels, apps, ctx, kind === 'window' ? { title: value } : { text: value, window });
      },
    },
  });
}

type Step = { tool: (typeof BATCH_STEPS)[number]; args?: Record<string, unknown> };

/** The text parts of a step's answer. */
export const said = (output: ToolOutput): string => output.content.filter((part) => part.type === 'text').map((part) => (part as { text: string }).text).join('\n').trim();

/** computer.batch over the tools its steps name (computer.<step>). */
export function batchTool(tools: readonly ToolDef[]): ToolDef {
  const byStep = new Map(tools.map((tool) => [tool.name.replace(/^computer\./, ''), tool]));
  const stepTool = (step: Step): ToolDef => {
    const tool = byStep.get(step.tool);
    if (!tool) throw new WorkforceError('bad_request', `A batch step is one of ${BATCH_STEPS.join(', ')}.`);
    return tool;
  };
  return defineTool<{ steps: Step[] }>({
    name: 'computer.batch', hidden: 'computer.act',
    description: `Runs up to ${BATCH_MAX} steps of computer.act, click, type, key, scroll, drag and wait in one call, in order, stopping at the first that fails. I get how many ran and each step's answer.`,
    inputSchema: {
      type: 'object',
      properties: {
        steps: {
          type: 'array', minItems: 1, maxItems: BATCH_MAX,
          items: {
            type: 'object',
            properties: { tool: { type: 'string', enum: [...BATCH_STEPS] }, args: { type: 'object', description: 'The arguments that tool takes.' } },
            required: ['tool'], additionalProperties: false,
          },
        },
      },
      required: ['steps'], additionalProperties: false,
    },
    category: 'device', remote: true, waitsOn: 'screen', // after the whole batch; between steps: the wait step
    needs: { gate: 'computer', app: true },
    describe: (args, ctx): ActionDescription => {
      const steps = args.steps.map((step) => {
        const tool = stepTool(step);
        return tool.describe ? tool.describe(coerce(step.args ?? {}, tool.inputSchema) as Record<string, unknown>, ctx) : { summary: tool.name, external: false };
      });
      return {
        summary: `Batch of ${steps.length}: ${steps.map((step) => step.summary).join('; ')}`.slice(0, 900),
        resource: steps.find((step) => step.resource)?.resource,
        reversible: steps.every((step) => step.reversible === true),
        external: steps.some((step) => step.external),
      };
    },
    async run(args, ctx: ToolContext) {
      const lines: string[] = [];
      let ran = 0;
      let stopped: string | undefined;
      for (const [index, step] of args.steps.entries()) {
        const tool = stepTool(step);
        const given = coerce(step.args ?? {}, tool.inputSchema);
        const errors = validate(given, tool.inputSchema);
        if (errors.length) { stopped = `#${index + 1} ${tool.name}: invalid arguments – ${errors.join('; ')}`; break; }
        let output: ToolOutput;
        try { output = await tool.run(given as Record<string, unknown>, ctx); } catch (error) {
          stopped = `#${index + 1} ${tool.name} failed: ${error instanceof Error ? error.message : String(error)}`;
          break;
        }
        ran++;
        lines.push(`#${index + 1} ${tool.name}: ${said(output)}`);
        if (output.isError) { stopped = `#${index + 1} ${tool.name} did not do what it should (above).`; break; }
      }
      const head = `Ran ${ran} of ${args.steps.length} steps.${stopped ? ` Stopped: ${stopped}` : ''}`;
      const body = [head, ...lines].join('\n');
      return stopped ? failure(body) : text(body);
    },
  });
}
