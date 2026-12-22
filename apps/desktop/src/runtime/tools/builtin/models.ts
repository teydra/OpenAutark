// Models as tools (core, offered in every mode): models.list compares what can run now and shows the accounts in the order
// a turn takes them (routing/model-list.ts); model.set names my model and account, and the effort and temperature of my
// next turn or a task (agents/next-route.ts); models.ask (models-ask.ts) asks another AI.
// An agent has one model (ModelPolicy.pin, set by the person or by itself). A new one runs from my next turn, or at once
// with now: true (Dispatcher.continueNow: the same engine switches inside the turn, another one continues in a new turn).
// A split part has no next turn: what it sets acts inside its turn or not at all.
// Owns: the models.list and model.set definitions. Never: routes by its own rules (it asks the router) or changes another agent.

import type { ToolContext, ToolDef } from '../types.ts';
import { failure, json, text } from '../types.ts';
import type { ModeInfo } from '../../../shared/model/knowledge.ts';
import type { Effort, ModelInfo, RouteDecision } from '../../../shared/model/providers.ts';
import { CATEGORIES } from '../../models/priors.ts';
import { EFFORT_ORDER } from '../../models/efforts.ts';
import { modelList } from '../../routing/model-list.ts';
import { effectivePolicy, excludes } from '../../routing/policies.ts';
import { routeOrder } from '../../routing/pins.ts';
import { catalogModel, setNextRoute, setTaskRoute, type NextRoute } from '../../agents/next-route.ts';
import { dropAsk } from '../../agents/model-ask.ts';
import { TEMPERATURE_FACT, takesTemperature } from '../../engines/http/temperature.ts'; // the fact lives beside its rule
import { roomOf } from '../../tasks/thread.ts';
import { clip, defineTool, internal } from './util.ts';
import { ask } from './models-ask.ts';

const listModels = defineTool<{ category?: string; includeUnavailable?: boolean }>({
  name: 'models.list',
  description: "Compares the models I can use, best first, with what runs now and each account's quota. models.set takes one.",
  inputSchema: {
    type: 'object',
    properties: {
      category: { type: 'string', enum: [...CATEGORIES], description: 'The kind of work to rank for; decision shows what answers decisions now.' },
      includeUnavailable: { type: 'boolean', description: 'true: also those that cannot run now.' },
    },
    additionalProperties: false,
  },
  category: 'read',
  needs: {},
  describe: () => internal('List models'),
  async run(args, ctx) {
    const catalog = ctx.services.catalog;
    // Fresh install: the catalog may not be built yet (refresh is coalesced and throttled).
    if (!catalog.list().some((model) => model.available)) await catalog.refresh().catch(() => undefined);
    return text(modelList({ services: ctx.services, agent: ctx.agent, category: args.category, includeUnavailable: args.includeUnavailable }));
  },
});

interface SetArgs { model?: string; account?: string; effort?: Effort; temperature?: number; for?: 'next_step' | 'task'; task?: string; now?: boolean; reason?: string }

/** What model.set says without a task to hold the request for. */
const NO_TASK_TEXT = 'This turn has no task of mine – I name it with task: "<id>" (tasks.list), or keep it for my next step here.';

const setModel = defineTool<SetArgs>({
  name: 'models.set',
  replaces: { 'model.set': true },
  description: 'Sets my model or account, or the effort or temperature of my next turn or a task. A new model runs from my next turn and reads my whole context again, so I switch when the work has outgrown the model; for one hard step, more effort is enough.',
  inputSchema: {
    type: 'object',
    properties: {
      model: { type: 'string', description: 'An id from models.list; "auto": the company default again.' },
      account: { type: 'string', description: 'An account id from models.list, taken first; "auto": the usual order.' },
      effort: { type: 'string', enum: [...EFFORT_ORDER] },
      temperature: { type: 'number', minimum: 0, maximum: 2, description: 'Only for models that take one.' },
      for: { type: 'string', enum: ['next_step', 'task'], description: 'What effort and temperature hold for: my next step (default) or every turn of the task.' },
      task: { type: 'string', minLength: 1, maxLength: 120, description: "Default this turn's task." },
      now: { type: 'boolean', description: 'true: my running turn goes on with the new model.' },
      reason: { type: 'string', maxLength: 300 },
    },
    additionalProperties: false,
  },
  category: 'think',
  needs: {},
  describe: (args) => internal(`Model: ${args.model ?? 'same'} ${args.account ? `on ${args.account}` : ''} ${args.effort ?? ''}${args.temperature !== undefined ? ` temperature ${args.temperature}` : ''}${args.task || args.for === 'task' ? ' for the task' : ''}${args.now ? ' now' : ''}`.replace(/\s+/g, ' ').trim()),
  async run(args, ctx) {
    const { temperature } = args;
    if (!args.model && !args.account && !args.effort && temperature === undefined) return failure('Give a model, an account, an effort and/or a temperature.');
    if (temperature !== undefined && (!Number.isFinite(temperature) || temperature < 0 || temperature > 2)) return failure('temperature is a number from 0 to 2.');

    const taskId = args.for === 'task' || args.task ? args.task ?? ctx.taskId : undefined;
    let task: { status: string; assigneeKind?: string; assigneeId?: string; title: string } | undefined;
    if (args.for === 'task' || args.task) {
      try { task = taskId ? ctx.services.tasks.get(taskId) : undefined; } catch { task = undefined; }
      if (!taskId || !task) return failure(args.task ? `No task ${taskId} – tasks.list shows mine.` : NO_TASK_TEXT);
      if (task.status === 'done' || task.status === 'dropped') return failure(`Task ${taskId} is finished.`);
      // a colleague's turns read their own requests: mine reaches that work only on my own turn on it (a review)
      if (task.assigneeKind === 'agent' && task.assigneeId && task.assigneeId !== ctx.agent.id && taskId !== ctx.taskId) {
        return failure(`Task ${taskId} is ${ctx.services.org.get(task.assigneeId)?.name ?? task.assigneeId}'s – my request reaches my own turns only.`);
      }
    }

    // my own model and account: one row on the agent (a part never writes it)
    const policy = ctx.agent.modelPolicy ?? {};
    const next = { ...policy };
    let model: ModelInfo | undefined;
    let kept: string | undefined;
    const wanted = args.model?.trim();
    if (wanted?.toLowerCase() === 'auto') {
      if (policy.pin && !policy.pinBy?.self) kept = `my model stays the one ${policy.pinBy?.name ?? 'the person or my lead'} set`;
      else { delete next.pin; delete next.pinBy; }
    } else if (wanted) {
      const info = catalogModel(ctx.services.catalog, wanted, routeOrder(ctx.services));
      if (typeof info === 'string') return failure(info);
      if (excludes(effectivePolicy(ctx.services, ctx.agent).avoid, info)) return failure(`${info.name} is excluded by my model policy.`);
      model = info;
      next.pin = info.id;
      next.pinBy = { name: ctx.agent.name, at: ctx.services.clock.now(), self: true };
    }
    const account = args.account?.trim();
    if (account) {
      if (account.toLowerCase() === 'auto') delete next.account;
      else {
        const found = ctx.services.accounts.list().find((item) => item.id === account || item.label?.toLowerCase() === account.toLowerCase());
        if (!found) return failure(`No account "${account}" – models.list shows them.`);
        next.account = found.id;
      }
    }
    const changed = next.pin !== policy.pin || next.account !== policy.account;
    if (wanted && !ctx.split) dropAsk(ctx.services, ctx.agent.id); // a person's ask (agents/model-ask.ts) is answered
    if (changed && !ctx.split) ctx.services.org.update(ctx.agent.id, { modelPolicy: next }, { by: ctx.agent.id, runId: ctx.runId, reason: args.reason ? clip(args.reason, 300) : 'my own choice of model' });

    // the effort and temperature are the task's when one is named, else my next turn's
    const step: NextRoute = { ...(args.effort ? { effort: args.effort } : {}), ...(temperature !== undefined ? { temperature } : {}), ...(args.reason ? { reason: clip(args.reason, 300) } : {}), at: ctx.services.clock.now() };
    if (taskId) setTaskRoute(ctx.services.db, ctx.agent.id, taskId, step);
    else if (!ctx.split) setNextRoute(ctx.services.db, ctx.agent.id, step);

    // the answer names what the router would run this on
    let route: RouteDecision | undefined;
    let waits: string | undefined;
    try {
      route = await preview(ctx, { ...ctx.agent, modelPolicy: next }, taskId, args.effort);
    } catch (error) { waits = error instanceof Error ? error.message : String(error); }
    const info = route ? ctx.services.catalog.get(route.modelId) : model;

    // now: the running turn takes it. A running turn keeps its temperature, so one the model takes means a new turn (no target).
    const warm = temperature !== undefined && (!info || takesTemperature(info.engine, info.model, route?.effort));
    const now = (args.now || ctx.split !== undefined) && route !== undefined && (!taskId || taskId === ctx.taskId)
      ? switchNow(ctx, `${info?.name ?? route.modelId} · ${route.effort}`, warm || next.account !== policy.account ? undefined : { modelId: route.modelId, effort: route.effort })
      : false;

    return json({
      ok: true,
      ...(info ? { model: info.name, modelId: info.id } : {}),
      ...(route ? { effort: route.effort, account: route.accountId } : {}),
      ...(temperature !== undefined ? { temperature, ...(!warm ? { temperatureNote: `${info?.name ?? 'This model'} samples at its own setting – ${TEMPERATURE_FACT}.` } : {}) } : {}),
      ...(kept ? { kept } : {}),
      ...(waits ? { waits } : {}),
      appliesTo: now ? 'from my next step' : ctx.split ? 'nothing – this part goes on as it is' : taskId ? `every turn on task ${taskId}${changed ? '; model and account from my next turn' : ''}` : 'my next turn',
    });
  },
});

/** The router's answer for `agent` here (or on `taskId`), without changing anything. Throws what the turn would wait for. */
function preview(ctx: ToolContext, agent: ToolContext['agent'], taskId: string | undefined, effort: Effort | undefined): Promise<RouteDecision> {
  let mode: ModeInfo;
  try { mode = ctx.services.modes.get(ctx.mode); } catch { mode = { key: ctx.mode, category: 'chat' } as ModeInfo; }
  let conversationId = ctx.conversationId;
  if (taskId && taskId !== ctx.taskId) { try { const task = ctx.services.tasks.get(taskId); conversationId = task ? roomOf(task) : undefined; } catch { conversationId = undefined; } }
  return ctx.services.router.route({ agent, conversationId, taskId: taskId ?? ctx.taskId, mode, ...(effort ? { effort } : {}) });
}

/** The dispatcher hands `target` to the running turn; without one it cuts at the next tool boundary and runs again at once. */
function switchNow(ctx: ToolContext, label: string, target: { modelId: string; effort?: Effort } | undefined): boolean {
  try {
    return ctx.services.dispatcher?.continueNow?.(ctx.agent.id, ctx.runId, `I switched to ${label} (models.set now) – I continue my work where I stopped; what I did so far is kept.`, target) ?? false;
  } catch {
    return false;
  }
}

export const modelTools: ToolDef[] = [listModels, setModel, ask];
