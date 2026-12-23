// 02.12.2026 (task_52zcqqxn): the hard stop for work taken out of an agent's hands. When a colleague, a person or Autark
// ends the task a turn runs on, or gives it to someone else, the note into the turn (tasks/owners.ts stopRuns) relies on
// the model listening. The registry asks this module before every call, so no outside step follows either way. In Demo
// Workshop the turn linked an Anthropic organisation twice, created an API key and stored it with `wf call` through
// shell.exec, all after its to-do was dropped. What still runs is what wraps up: reading and thinking (categories 'read' and
// 'think'), the task and chat tools, and closing what the turn opened (browser.tabs, computer.act on a window, leaving an
// outside meeting). A split part is held by its parent's task. The agent ending or giving away its own task is no reason to refuse.
// Owns: the decision which call a taken task refuses, and its reason line.
// Never: changes the task, stops the turn, or refuses anything while the task is still the agent's own open work.

import type { ToolContext, ToolDef } from './types.ts';
import { takenFrom, takenLine } from '../tasks/taken.ts';
import type { Task } from '../../shared/model/tasks.ts';

/** Reads a page, but goes to an address – a link with a token is an outside step. */
const OUTSIDE_READS = new Set(['browser.open']);
/** Closing what the turn opened stays possible. */
const CLEANUP = new Map([
  ['computer.act', new Set(['window_close', 'window_minimize'])],
  ['call.outside', new Set(['stop_sharing', 'leave', 'state'])],
]);

/** Whether a call only cleans up: its one action, or every one of its steps (a step may only wait). */
function cleansUp(allowed: ReadonlySet<string>, input: unknown): boolean {
  const { action, steps } = (input ?? {}) as { action?: unknown; steps?: unknown };
  if (!Array.isArray(steps)) return allowed.has(String(action ?? ''));
  const actions = steps.map((step) => (step as { action?: unknown } | null)?.action).filter((each) => each !== undefined);
  return actions.length > 0 && actions.every((each) => allowed.has(String(each)));
}

/** Whether `tool` may still run in a turn whose task was taken (see the header). */
function wrapsUp(tool: Pick<ToolDef, 'name' | 'category'>, input: unknown): boolean {
  const name = tool.name;
  if (name.startsWith('tasks.') || name.startsWith('chat.') || name === 'browser.tabs') return true;
  const cleanup = CLEANUP.get(name);
  if (cleanup) return cleansUp(cleanup, input);
  if (name === 'call.show') return Object.keys(input ?? {}).every((key) => key === 'call'); // back to its look
  if (OUTSIDE_READS.has(name)) return false;
  return tool.category === 'read' || tool.category === 'think';
}

/**
 * The reason to refuse this call: the task its turn runs on (a split part: its parent's) was ended or given away by
 * someone other than this agent, and the call is no wrap-up. Undefined when it may run.
 */
export function takenRefusal(tool: Pick<ToolDef, 'name' | 'category'>, input: unknown, ctx: ToolContext): string | undefined {
  const taskId = ctx.taskId ?? ctx.split?.parentTaskId;
  if (!taskId || wrapsUp(tool, input)) return undefined;
  let task: Task | undefined;
  try { task = ctx.services.tasks.get(taskId); } catch { return undefined; }
  const taken = task ? takenFrom(task, ctx.agent.id) : undefined;
  if (!task || !taken) return undefined;
  const next = ctx.split
    ? ' A part’s chat label does not change the task it runs under. Start the part from a turn on the open task.'
    : '';
  return `Refused: ${tool.name} is an outside step. ${takenLine(ctx.services, task, taken)}${next}`;
}
