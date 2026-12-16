// A task's own fields, defined once (16.12.2026) for every door that sets them: the agent's tools (tools/builtin/tasks.ts,
// after turning its words – a time, a priority word, plan points – into values), the owner's RPC (rpc/handlers/tasks.ts)
// and a person's RPC (people/rpc-tasks.ts). FIELD_SCHEMA is what they publish and what taskFields checks with the one
// validator, plus what a schema cannot say (RULES). Who may change what, a door's own words, a widget and a revision stay at the door.
// Owns: the fields' shapes, limits and their one check. Never: who may change a task, or a door's own words.

import { MAX_ITEMS } from '../../shared/model/task-plan.ts';
import { TASK_KINDS, type CreateTaskInput } from '../../shared/model/tasks.ts';
import { CONTROL, bad, isIdLike } from '../rpc/params.ts';
import { checkParams } from '../rpc/table.ts';
import { MAX_DEPENDS } from './depends.ts';
import type { TaskPatch } from './service.ts';

/** How urgent a task is, in words; Task.priority is the index. */
export const PRIORITIES = ['normal', 'high', 'urgent'] as const;

const ID = { type: 'string', maxLength: 128 };
/** Each field as stored. */
export const FIELD_SCHEMA = {
  title: { type: 'string', minLength: 1, maxLength: 300 },
  notes: { type: 'string', maxLength: 50_000 },
  doneWhen: { type: 'string', maxLength: 2000 },
  at: { type: 'integer', minimum: 0 },
  minutes: { type: 'integer', minimum: 1, maximum: 24 * 60 },
  priority: { type: 'integer', minimum: 0, maximum: PRIORITIES.length - 1 },
  plan: { type: 'array', maxItems: MAX_ITEMS, items: { type: 'string', maxLength: 300 } },
  dependsOn: { type: 'array', maxItems: MAX_DEPENDS, items: ID },
  parentId: ID,
  kind: { type: 'string', enum: [...TASK_KINDS] },
  private: { type: 'boolean' },
  sort: { type: 'number', minimum: -1e15, maximum: 1e15 },
  status: { type: 'string', enum: ['open'] }, // a door's own statuses (an agent's wait, an end) are its own
};
export type TaskField = keyof typeof FIELD_SCHEMA;

/** What null sets on a change (JSON has no undefined); a field not here keeps its value. */
const CLEARED: Partial<Record<TaskField, unknown>> = { notes: '', doneWhen: undefined, at: null, minutes: null, priority: 0, plan: [], dependsOn: [], parentId: null, private: false };

/** What a schema cannot say: the value as stored, or bad_request naming the field. */
const RULES: Partial<Record<TaskField, (value: never) => unknown>> = {
  title: (value: string) => (value.trim() && !/[\r\n]/.test(value) ? value.trim() : bad('title', 'one line of text')),
  doneWhen: (value: string) => value.trim() || undefined, // blank clears
  plan: (lines: string[]) => (lines.some((line) => CONTROL.test(line)) ? bad('plan', 'lines without control characters') : lines),
  dependsOn: (ids: string[]) => (ids.every(isIdLike) ? [...new Set(ids)] : bad('dependsOn', 'a list of task ids')),
  parentId: (value: string) => (isIdLike(value) ? value : bad('parentId', 'a task id')),
};

/**
 * The one check of a task's fields, whichever door sent them: keys outside FIELD_SCHEMA are the door's and left out; absent
 * stays absent; null clears on a change (CLEARED) and is "not given" on a new task, which needs its title.
 */
export function taskFields(o: Record<string, unknown>, change = true): TaskPatch {
  if (!change && typeof o.title !== 'string') bad('title', 'a string');
  const fields = Object.entries(o).filter(([key, value]) => key in FIELD_SCHEMA && value !== undefined) as Array<[TaskField, unknown]>;
  checkParams({ type: 'object', properties: FIELD_SCHEMA }, Object.fromEntries(fields.filter(([, value]) => value !== null)));
  const out: Record<string, unknown> = {};
  for (const [key, value] of fields) {
    if (value !== null) out[key] = RULES[key] ? RULES[key](value as never) : value;
    else if (change && key in CLEARED) out[key] = CLEARED[key];
  }
  return out as TaskPatch;
}

/** The fields a new task takes (a door may offer fewer). */
export const NEW_FIELDS = ['title', 'notes', 'doneWhen', 'at', 'minutes', 'priority', 'plan', 'dependsOn', 'parentId', 'kind', 'private'] as const satisfies readonly TaskField[];
export const newTaskFields = (o: Record<string, unknown>) => taskFields(o, false) as Pick<CreateTaskInput, (typeof NEW_FIELDS)[number]>;
