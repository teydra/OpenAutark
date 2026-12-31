// The effort and temperature asked for coming turns: my next turn's (model.set, per agent) or every turn of mine on a task
// (the task's giver, tasks.add / tasks.update). The model is not kept here – an agent has one (ModelPolicy.pin).
// Also the one check of a model someone names (model.set, a split's part, agents.create, models.ask).
// Owns: the kv rows ns next_route (per agent) and next_route_task (per agent and task). Never: routes.

import type { Db } from '../db/database.ts';
import { KvRepo } from '../store/kv.ts';
import type { ModelCatalog, RuntimeServices } from '../contracts.ts';
import type { Effort, ModelInfo } from '../../shared/model/providers.ts';
import { keptFromWork, keptText, namesCopy, resolvePin, workOrder, type ModelOrder } from '../routing/pins.ts';

const NS = 'next_route';
const TASK_NS = 'next_route_task';

export interface NextRoute { effort?: Effort; temperature?: number; reason?: string; at: number }
/** The request in force for a turn; `stepAt` (B-080): the `at` of my own step in it, the one takeNextRoute ends. */
export type PendingRoute = NextRoute & { stepAt?: number };

const taskKey = (agentId: string, taskId: string): string => `${agentId}:${taskId}`;
const read = (db: Db, ns: string, k: string): NextRoute | undefined => new KvRepo(db).get<NextRoute>(ns, k);
const drop = (db: Db, ns: string, k: string): void => { new KvRepo(db).delete(ns, k); };

/** `value` without its undefined fields. */
function set<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
}

function put(db: Db, ns: string, k: string, value: NextRoute): void {
  if (value.effort === undefined && value.temperature === undefined) return;
  new KvRepo(db).set(ns, k, set({ effort: value.effort, temperature: value.temperature, reason: value.reason, at: value.at }), value.at);
}

/** The effort and temperature of my next turn, wherever I am woken (replaces the one stored). */
export function setNextRoute(db: Db, agentId: string, value: NextRoute): void {
  put(db, NS, agentId, value);
}

/** The effort and temperature of every turn of the agent on `taskId`, until the task is done (replaces an earlier one). */
export function setTaskRoute(db: Db, agentId: string, taskId: string, value: NextRoute): void {
  put(db, TASK_NS, taskKey(agentId, taskId), value);
}

/**
 * Ends my next turn's step (agents/turn.ts, as the engine starts). B-080: only while the one stored is still the one that
 * turn read (`at` = PendingRoute.stepAt) – one written since stays for the next turn.
 */
export function takeNextRoute(db: Db, agentId: string, at: number): void {
  if (read(db, NS, agentId)?.at === at) drop(db, NS, agentId);
}

/**
 * The request in force for a turn (read, left in place): my step over my task's, field by field; the requests of finished
 * tasks (`finished`) are dropped first.
 */
export function pendingRoute(db: Db, agentId: string, taskId: string | undefined, finished: (taskId: string) => boolean): PendingRoute | undefined {
  const prefix = `${agentId}:`;
  for (const row of new KvRepo(db).list(TASK_NS, prefix)) if (finished(row.key.slice(prefix.length))) drop(db, TASK_NS, row.key);
  const step = read(db, NS, agentId);
  const scoped = taskId ? read(db, TASK_NS, taskKey(agentId, taskId)) : undefined;
  const effort = step?.effort ?? scoped?.effort;
  const temperature = step?.temperature ?? scoped?.temperature;
  if (effort === undefined && temperature === undefined) return undefined;
  return set({ effort, temperature, reason: step?.effort ? step.reason : scoped?.reason, at: (step ?? scoped)!.at, stepAt: step?.at });
}

/** The catalog entry a name points to (D5, the one lookup – also for splits/validate.ts), or undefined. */
export function findModel(catalog: Pick<ModelCatalog, 'get' | 'list'>, name: string, order: ModelOrder): ModelInfo | undefined {
  return catalog.get(name) ?? resolvePin(catalog.list(), name, order);
}

/**
 * A model a request names: its catalog entry through the one lookup (routing/pins.ts modelMatches; workOrder
 * picks among copies of one name, and a name alone opens no key kept to other uses), else what I read instead (first person, the fact and what helps).
 */
export function workModel(s: Pick<RuntimeServices, 'catalog' | 'accounts' | 'settings' | 'clock'>, model: string): ModelInfo | string {
  const info = catalogModel(s.catalog, model, workOrder(s));
  return typeof info !== 'string' && !namesCopy(info, model) && keptFromWork(s, info) ? keptText(info) : info;
}

/** The same with a given `order` among copies of one name (routing/pins.ts). */
export function catalogModel(catalog: Pick<ModelCatalog, 'get' | 'list'>, model: string, order: ModelOrder): ModelInfo | string {
  const info = findModel(catalog, model, order);
  if (!info) return `Unknown model "${model}". Known: ${catalog.list().filter((item) => item.available).slice(0, 12).map((item) => item.id).join(', ') || 'none'}.`;
  if (!info.available) return `${info.name} has no usable account right now.`;
  return info;
}
