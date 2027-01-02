// RPC handlers: tasks (quests and to-dos), the person's "For you" list (todos).
// tasks.create (to: an agent, 'human', a colleague, 'team' – Autark picks – or 'me'; kind 'quest' or a to-do in a quest),
// tasks.update (fields, its time, its quest, status 'open' to resume or reopen), tasks.pause (one job, not its agent), tasks.give, tasks.finish (done or dropped – a to-do with a widget done is an
// *answer*: stored, the person's line posted, its author woken). A task without a chat is chat-free (the origin is
// runtime-written).
// A plugin's create, update, give and finish stand under its own name and touch only its own tasks (rpc/plugin-writes.ts).
// Owns: param checks and scope rules. Never: business logic – it delegates to the task service. The owner's
// phones reach these methods too, except for the desktop row check.

import { WorkforceError } from '../../../shared/errors.ts';
import { hookUrl } from '../../waits/on/hook.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { validateBlock } from '../../../shared/blocks/validate.ts';
import type { UiBlock } from '../../../shared/blocks/catalog.ts';
import { isPaused, TASK_KINDS, type TaskFilter, type TaskStatus, type TaskView } from '../../../shared/model/tasks.ts';
import { FIELD_SCHEMA, NEW_FIELDS, newTaskFields, taskFields, type TaskField } from '../../tasks/fields.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { JsonSchema } from '../../tools/types.ts';
import { answerWithSecrets } from '../../secrets/capture.ts';
import { MAX_DECLINE_REASON, declineAnswer, removeTodo } from '../../tasks/decline.ts';
import { askerOf } from '../../tasks/answer-receipt.ts';
import { undoTask } from '../../files/undo.ts';
import { answered } from '../../security/answer-relay.ts';

import { bad, capJson, id, input, notFound, num, onlyKeys, optBool, optId, optNum, optOneOf, optStrings, optText, text } from '../params.ts';
import type { Obj } from '../params.ts';
import { actorOf, readerDevice } from '../actor.ts';
import { asPlugin, createAsPlugin, finishAsPlugin, giveAsPlugin, updateAsPlugin } from '../plugin-writes.ts';
import { secureScope, type HandlerContext, type HandlerTable } from '../table.ts';
import { allActivity } from '../../chat/live.ts';
import { answerGuestNotice } from './guests.ts';
import { stopShown } from './org.ts';
import '../../../shared/api/methods-chat-work.ts'; // tasks.pause (module augmentation)

const STATUSES: readonly TaskStatus[] = ['open', 'waiting', 'done', 'dropped'];
const ASSIGNEES = ['team', 'agent', 'human'] as const;

function taskOrThrow(services: RuntimeServices, taskId: string): TaskView {
  return services.tasks.get(taskId) ?? notFound('Task', { taskId });
}

/** Task fields as these methods publish them (tasks/fields.ts): null is "not given", on a change "clear". */
const nullable = (keys: readonly TaskField[]) => Object.fromEntries(keys.map((key) => {
  const schema: JsonSchema = FIELD_SCHEMA[key];
  return [key, { ...schema, type: [schema.type, 'null'], ...(Array.isArray(schema.enum) ? { enum: [...schema.enum, null] } : {}) }];
}));
const NULL_ID = { type: ['string', 'null'], maxLength: 128 };

function widgetOf(o: Obj): UiBlock | undefined {
  if (o.widget === undefined || o.widget === null) return undefined;
  const result = validateBlock(o.widget);
  if (!result.ok) bad('widget', `a valid block (${result.error})`);
  return result.block;
}

/** tasks.list's filter; a person's variant (people/rpc-tasks.ts) takes fewer `keys`. */
export function filterOf(params: unknown, keys = ['conversationId', 'kind', 'status', 'assigneeKind', 'assigneeId', 'spaceId', 'search', 'includeSteps', 'limit', 'completedSince', 'givenBy']): TaskFilter {
  const o = input(params);
  onlyKeys(o, keys);
  const status = optStrings(o, 'status', { maxItems: STATUSES.length, max: 20 });
  if (status?.some((value) => !(STATUSES as readonly string[]).includes(value))) bad('status', `statuses from ${STATUSES.join(', ')}`);
  return {
    conversationId: optId(o, 'conversationId'), kind: optOneOf(o, 'kind', TASK_KINDS), status: status as TaskStatus[] | undefined, assigneeKind: optOneOf(o, 'assigneeKind', ASSIGNEES),
    assigneeId: optId(o, 'assigneeId'), spaceId: optId(o, 'spaceId'), search: optText(o, 'search', { max: 200, allowEmpty: true }),
    includeSteps: optBool(o, 'includeSteps'), limit: optNum(o, 'limit', { min: 1, max: 1000 }),
    completedSince: optNum(o, 'completedSince', { min: 0 }), givenBy: optText(o, 'givenBy', { max: 120 }),
  };
}

/** The person ends a task: a to-do an agent asked of them is answered (secret form fields stored first) – their line in its chat; everything else ends as reported. */
async function finish(params: unknown, ctx: HandlerContext): Promise<TaskView> {
  const o = input(params);
  onlyKeys(o, ['id', 'status', 'answer', 'note', 'clientId']);
  const status = optOneOf(o, 'status', ['done', 'dropped'] as const) ?? 'done';
  const taskId = id(o);
  const note = optText(o, 'note', { max: 2000, multiline: true });
  const clientId = optText(o, 'clientId', { max: 100 });
  const { tasks } = ctx.services;
  const own = asPlugin(ctx, (plugin) => finishAsPlugin(ctx, plugin, taskId, { status, note, answer: o.answer }));
  if (own) return own;
  const task = taskOrThrow(ctx.services, taskId);
  capJson('answer', o.answer, 256 * 1024);
  if ((task.widget || askerOf(ctx.services, task)) && status === 'done') {
    const typed = o.answer !== undefined ? o.answer : { done: true, ...(note ? { note } : {}) };
    const view = await answerWithSecrets(ctx.services, { taskId }, typed, { secure: secureScope(ctx.scope) },
      (answer) => answered(ctx.services, tasks.answer({ taskId, answer, by: HUMAN_ID, clientId, readOn: readerDevice(ctx) })));
    return view ?? taskOrThrow(ctx.services, taskId);
  }
  return tasks.finish(taskId, {
    status, summary: note?.trim() || (status === 'done' ? 'Done' : 'Dropped'), ...(o.answer !== undefined ? { answer: o.answer } : {}),
  }, HUMAN_ID);
}

/**
 * A person pauses one job: the task waits first, by its own name, so the Stop of its turns (here or on the PC that runs them)
 * finds it paused. Only turns on this very task are stopped; a part at work ends its piece, the next ones wait (splits/runner.ts).
 */
export function pauseWork(services: RuntimeServices, taskId: string, by: string): TaskView {
  const view = services.tasks.pause(taskId, by);
  if (!isPaused(view)) return view; // it was over already: its last turn ends by itself
  for (const run of allActivity(services.bus, services.dispatcher.activity())) {
    if (run.taskId !== taskId || run.split) continue;
    stopShown(services, run.runId).catch((error: unknown) => services.log.warn('the turn of a paused task did not stop', { taskId, runId: run.runId, error: String(error) }));
  }
  return view;
}

const watchRequest = {
  agent: 'person-secure', secure: true,
  params: {
    type: 'object', additionalProperties: false, required: ['id', 'rev', 'since'],
    properties: { id: { type: 'string', maxLength: 128 }, rev: { type: 'integer', minimum: 0 }, since: { type: 'integer', minimum: 0 } },
  },
} as const;

function currentWatch(params: unknown, ctx: HandlerContext) {
  const o = input(params);
  const task = taskOrThrow(ctx.services, id(o));
  const watch = task.ledger.watch;
  if (!watch || task.rev !== num(o, 'rev') || watch.since !== num(o, 'since') ||
    task.assigneeKind !== 'agent' || (task.status !== 'open' && task.status !== 'waiting')) {
    throw new WorkforceError('conflict', 'This task changed. Check its watch again.');
  }
  return { task, on: watch.on };
}

export function register(table: HandlerTable): void {
  table.add('tasks.stopWatch', watchRequest, (params, ctx) => {
    const { task } = currentWatch(params, ctx);
    return ctx.services.tasks.update(task.id, { watch: null }, HUMAN_ID, task.rev);
  });
  table.add('tasks.watchUrl', watchRequest, (params, ctx) => {
    const { task, on } = currentWatch(params, ctx);
    if (!('hook' in on)) bad('id', 'a task with a hook');
    return { url: hookUrl(ctx.services.paths.data, task.id, on.hook) };
  });
  // ---------------------------------------------------------------- tasks
  table.add('tasks.list', { agent: 'open', params: {
    type: 'object',
    properties: {
      conversationId: { type: ['string', 'null'] },
      kind: { type: ['string', 'null'] },
      status: { type: ['array', 'null'] },
      assigneeKind: { type: ['string', 'null'] },
      assigneeId: { type: ['string', 'null'] },
      spaceId: { type: ['string', 'null'] },
      search: { type: ['string', 'null'] },
      includeSteps: { type: ['boolean', 'null'] },
      limit: { type: ['number', 'null'] },
      completedSince: { type: ['number', 'null'] },
      givenBy: { type: ['string', 'null'] },
    },
  } }, (params, ctx) => ctx.services.tasks.list(filterOf(params)));
  table.add('tasks.get', { agent: 'open', params: { type: 'object', properties: { id: { type: ['string', 'null'], maxLength: 128 } } } }, (params, ctx) => taskOrThrow(ctx.services, id(input(params))));
  table.add('tasks.create', { agent: 'open', params: {
    type: 'object',
    description: '`to`: an agent id, \'human\', a colleague\'s per_… id, \'team\' (Autark picks one owner now) or \'me\' (default). No conversationId = a chat-free task.',
    properties: {
      ...nullable(NEW_FIELDS), conversationId: NULL_ID, widget: { type: ['object', 'null'] },
      clientId: { type: ['string', 'null'], maxLength: 100 }, to: { type: ['string', 'null'], maxLength: 120 },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return asPlugin(ctx, (plugin) => createAsPlugin(ctx, plugin, o)) ?? ctx.services.tasks.createTo({
      ...newTaskFields(o), conversationId: optId(o, 'conversationId'), widget: widgetOf(o), clientId: optText(o, 'clientId', { max: 100 }), createdBy: HUMAN_ID,
    }, optText(o, 'to', { max: 120 }) ?? 'me');
  });
  table.add('tasks.update', { agent: 'open', params: {
    type: 'object',
    description: '`status` \'open\': resume a paused task or reopen a finished one (a to-do of a closed quest only with its quest); `at`/`minutes` its time and `parentId` its quest (null clears).',
    properties: {
      id: NULL_ID, rev: { type: ['integer', 'null'], minimum: 0 },
      patch: { type: 'object', properties: nullable(Object.keys(FIELD_SCHEMA) as TaskField[]), additionalProperties: false },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return asPlugin(ctx, (plugin) => updateAsPlugin(ctx, plugin, id(o), input(o.patch), optNum(o, 'rev', { min: 0 }))) ?? ctx.services.tasks.update(taskOrThrow(ctx.services, id(o)).id, taskFields(input(o.patch)), HUMAN_ID, optNum(o, 'rev', { min: 0 }));
  });
  table.add('tasks.pause', { agent: 'open', params: {
    type: 'object', description: 'Pauses this one task: its running turn stops, no new part starts. Resume: tasks.update with status \'open\'.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 } }, additionalProperties: false,
  } }, (params, ctx) => pauseWork(ctx.services, taskOrThrow(ctx.services, id(input(params))).id, HUMAN_ID));
  table.add('tasks.give', { agent: 'open', params: {
    type: 'object',
    description: 'Gives the task to `to` (as tasks.create); the receiver hears at once, the giver hears how it ends.',
    properties: {
      id: { type: ['string', 'null'], maxLength: 128 },
      to: { type: ['string', 'null'], maxLength: 120 },
      note: { type: ['string', 'null'], maxLength: 4000 },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const own = asPlugin(ctx, (plugin) => giveAsPlugin(ctx, plugin, id(o), o));
    if (own) return own;
    const task = taskOrThrow(ctx.services, id(o));
    return ctx.services.tasks.give(task.id, text(o, 'to', { max: 120 }), HUMAN_ID, { note: optText(o, 'note', { max: 4000, multiline: true }) });
  });
  table.add('tasks.finish', { agent: 'open', params: {
    type: 'object',
    properties: {
      id: { type: ['string', 'null'] },
      status: { type: ['string', 'null'] },
      answer: {},
      note: { type: ['string', 'null'] },
      clientId: { type: ['string', 'null'] },
    },
  } }, (params, ctx) => answerGuestNotice(params, ctx) ?? finish(params, ctx));
  table.add('tasks.delete', { agent: 'open', params: { type: 'object', properties: { id: { type: ['string', 'null'], maxLength: 128 } } } }, (params, ctx) => {
    ctx.services.tasks.remove(taskOrThrow(ctx.services, id(input(params))).id, HUMAN_ID);
    return { ok: true };
  });
  // 16.12.2026: "Undo file changes" – the files a task overwrote through files.write, back as before it (files/undo.ts)
  table.add('tasks.undoFiles', { agent: 'open', params: { type: 'object', properties: { id: NULL_ID } } }, (params, ctx) =>
    undoTask(ctx.services.paths.data, taskOrThrow(ctx.services, id(input(params))).id));

  // ---------------------------------------------------------------- human to-dos
  const counter = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER - 1 };
  const time = { type: ['integer', 'null'], minimum: 0, maximum: 8_640_000_000_000_000 };
  table.add('todos.tickDesktop', { agent: 'person', desktopOnly: true, params: {
    type: 'object', description: 'Check the displayed to-do in the desktop Tasks window only.',
    properties: {
      id: { type: 'string', maxLength: 128 }, clientId: { type: 'string', maxLength: 100 },
      rev: counter, at: time, repeat: { type: ['string', 'null'], minLength: 1, maxLength: 32 }, repeatFrom: time, doneCount: counter,
    },
    required: ['id', 'clientId', 'rev', 'at', 'repeat', 'repeatFrom', 'doneCount'], additionalProperties: false,
  } }, (row, ctx) => {
    const o = input(row);
    return ctx.services.tasks.tickDesktop({ ...row, id: id(o), clientId: text(o, 'clientId', { max: 100 }) }, actorOf(ctx).id, readerDevice(ctx));
  });
  table.add('todos.list', { agent: 'open', params: {
    type: 'object',
    description: 'Human to-dos: open tasks assigned to the human, across all chats.',
    properties: { limit: { type: ['integer', 'null'], minimum: 1, maximum: 200 } },
  } }, (params, ctx) => ctx.services.tasks.todos(optNum(input(params), 'limit', { min: 1, max: 200 }) ?? 50));
  // Snooze (F03): by to-do id or by the chat block it came from; minutes from now or an exact time.
  table.add('todos.snooze', { agent: 'open', params: {
    type: 'object',
    description: 'snooze a to-do (by id or its chat block) for `minutes` or until a time (epoch ms).',
    properties: {
      id: { type: ['string', 'null'], maxLength: 128 },
      messageId: { type: ['string', 'null'], maxLength: 128 },
      blockIndex: { type: ['integer', 'null'], minimum: 0, maximum: 1000 },
      minutes: { type: ['integer', 'null'], minimum: 1, maximum: 43200 },
      until: { type: ['integer', 'null'], minimum: 0 },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const minutes = optNum(o, 'minutes', { min: 1, max: 30 * 24 * 60 });
    const until = optNum(o, 'until', { min: 0 });
    if ((minutes === undefined) === (until === undefined)) bad('minutes', 'either minutes or until');
    const when = until ?? ctx.services.clock.now() + minutes! * 60_000;
    const ref = o.id !== undefined ? id(o) : { messageId: id(o, 'messageId'), blockIndex: num(o, 'blockIndex', { min: 0, max: 1000 }) };
    if (typeof ref === 'string') taskOrThrow(ctx.services, ref);
    return ctx.services.tasks.snooze(ref, when);
  });
  table.add('todos.stopRepeating', { agent: 'open', params: { type: 'object', properties: { id: { type: ['string', 'null'], maxLength: 128 } } } }, (params, ctx) => {
    return ctx.services.tasks.stopRepeating(taskOrThrow(ctx.services, id(input(params))).id, HUMAN_ID);
  });
  // "Can't do this…": the person declines a to-do (dropped, their line, its author woken with the reason). Remove: only
  // to-dos the person added.
  table.add('todos.decline', { agent: 'open', params: {
    type: 'object',
    description: '"Can\'t do this…": the person declines a to-do (dropped with the reason; its author is woken). Not for host approvals.',
    properties: {
      id: { type: ['string', 'null'], maxLength: 128 },
      reason: { type: ['string', 'null'] },
      clientId: { type: ['string', 'null'], maxLength: 100 },
    },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    const taskId = taskOrThrow(ctx.services, id(o)).id;
    const reason = optText(o, 'reason', { max: MAX_DECLINE_REASON, allowEmpty: true });
    const view = await answered(ctx.services, ctx.services.tasks.answer({ taskId, answer: declineAnswer(reason), by: HUMAN_ID, clientId: optText(o, 'clientId', { max: 100 }), decline: true, readOn: readerDevice(ctx) }));
    return view ?? taskOrThrow(ctx.services, taskId);
  });
  table.add('todos.remove', { agent: 'open', params: {
    type: 'object',
    description: 'removes a to-do the person added (agents\' to-dos are declined instead).',
    properties: { id: { type: ['string', 'null'], maxLength: 128 } },
  } }, (params, ctx) => {
    removeTodo(ctx.services.tasks, taskOrThrow(ctx.services, id(input(params))).id);
    return { ok: true };
  });

}
