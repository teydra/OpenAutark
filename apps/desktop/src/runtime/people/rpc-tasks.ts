// What a person's device may call, part 3: tasks. A person's For you holds their own to-dos (assigneeKind 'human',
// assigneeId = them); they read the tasks they own, made or gave and those whose room they are in (rebuild tasks P3); they create and give work
// with the one give path (tasks/give.ts) – to themselves ("me"), a colleague, the owner, "team" or an agent of their
// spaces (scope assignAgents) – where people/task-rules.ts lets them; they change, pause, give on or drop only work that is
// theirs (they own it, made it or gave it) and finish what they own – recorded as theirs ('reported_by_human', by their
// id), never as the owner's answer or approval; a form asking for a password or key is never theirs to answer (secrets
// go into the owner's vault). Ids are seen from the person's perspective.
// tasks.addLine (Einfach-Runde 29.11.2026: the one task door – the Tasks page's line, the to-do button; runtime/tasks/line.ts):
// per line of a raw text one quick task with the person's own uploads as files – their own to-do at once, sorted by their
// assistant (in a quest they read, at a slot's time; "Only me": they do it, it is never handed to an agent) or, with Send
// to…, for an agent, a branch or a team they may give to (people/task-rules.ts decides). A quest is made with tasks.create
// (kind), a to-do moved into one or timed with tasks.update (parentId, at, minutes).
// F13: a CEO reads the company's work (people/access.ts readsTask) and changes, gives on and drops it like the owner;
// they finish as done what is not another human's to-do (people answer their own).
// Owns: these person variants. Never: the owner's handlers, or a change to work that is not theirs.

import { WorkforceError } from '../../shared/errors.ts';
import type { Person } from '../../shared/model/people.ts';
import type { TaskFilter, TaskView } from '../../shared/model/tasks.ts';
import { newTaskFields, taskFields } from '../tasks/fields.ts';
import { formsOf } from '../secrets/capture.ts';
import { MAX_DECLINE_REASON, declineAnswer } from '../tasks/decline.ts';
import { askerOf } from '../tasks/answer-receipt.ts';
import { bad, capJson, id, input, notFound, onlyKeys, optId, optNum, optOneOf, optText, type Obj } from '../rpc/params.ts';
import { readerDevice } from '../rpc/actor.ts';
import type { HandlerContext, HandlerTable } from '../rpc/table.ts';
import { addLine } from '../tasks/line.ts';
import { attachmentsOf } from '../rpc/handlers/messages.ts';
import { LINE_KEYS, lineOf } from '../rpc/handlers/task-center.ts';
import { filterOf as taskFilter, pauseWork } from '../rpc/handlers/tasks.ts';
import { chatAccess, readsTask, uploadedBy } from './access.ts';
import { realId, viewTaskFor } from './perspective.ts';
import { caller } from './rpc-base.ts';
import { mayChange } from './task-rules.ts';
import { answerGuestNotice } from '../rpc/handlers/guests.ts';

function readable(ctx: HandlerContext, person: Person, taskId: string): TaskView {
  const task = ctx.services.tasks.get(taskId);
  if (!task || !readsTask(ctx.services.db, person.id, task)) notFound('Task', { taskId });
  return task!;
}

/** Work the person changes: theirs (owned, made or given by them), F13 for a CEO any work they read – else refused. */
function changeable(task: TaskView, person: Person): TaskView {
  if (person.role !== 'ceo' && !mayChange(person.id, task)) throw new WorkforceError('forbidden', 'Only your own tasks can be changed.', { details: { taskId: task.id } });
  return task;
}

/** Who `to` names in the person's view ("me", "team", the CEO, a colleague, an agent) → the stored id. */
function toOf(person: Person, o: Obj): string {
  const to = optText(o, 'to', { max: 120 }) ?? 'me';
  if (to === 'me' || to === 'team') return to === 'me' ? person.id : 'team';
  return realId(person.id, to);
}

function filterOf(person: Person, params: unknown): TaskFilter {
  const filter = taskFilter(params, ['conversationId', 'status', 'assigneeKind', 'assigneeId', 'spaceId', 'search', 'includeSteps', 'limit', 'completedSince']);
  return { ...filter, assigneeId: filter.assigneeId && realId(person.id, filter.assigneeId), readableByPerson: person.id };
}

export function registerPersonTasks(table: HandlerTable): void {
  table.addPerson('todos.list', (params, ctx) => {
    const person = caller(ctx);
    return ctx.services.tasks.todos(optNum(input(params), 'limit', { min: 1, max: 200 }) ?? 50, person.id).map((task) => viewTaskFor(ctx.services, person.id, task));
  });
  table.addPerson('tasks.list', (params, ctx) => {
    const person = caller(ctx);
    return ctx.services.tasks.list(filterOf(person, params)).filter((task) => readsTask(ctx.services.db, person.id, task)).map((task) => viewTaskFor(ctx.services, person.id, task));
  });
  table.addPerson('tasks.get', (params, ctx) => {
    const person = caller(ctx);
    return viewTaskFor(ctx.services, person.id, readable(ctx, person, id(input(params))));
  });
  table.addPerson('tasks.create', async (params, ctx) => {
    const person = caller(ctx);
    const o = input(params);
    onlyKeys(o, ['conversationId', 'kind', 'title', 'notes', 'to', 'at', 'minutes', 'priority', 'doneWhen', 'parentId', 'clientId']);
    const conversationId = optId(o, 'conversationId');
    const chat = conversationId ? ctx.services.chats.get(conversationId) : undefined;
    const reads = chat ? chatAccess(ctx.services.db, person.id, chat) : undefined;
    if (conversationId && !reads) notFound('Chat', { conversationId }); // the chat it is started from – its origin; the task never enters it
    const fields = newTaskFields(o);
    if (fields.parentId) readable(ctx, person, fields.parentId);
    const view = await ctx.services.tasks.createTo({
      ...fields, ...(conversationId ? { conversationId } : {}), clientId: optText(o, 'clientId', { max: 100 }), createdBy: person.id,
    }, toOf(person, o));
    return viewTaskFor(ctx.services, person.id, view);
  });
  table.addPerson('tasks.addLine', async (params, ctx) => { // Einfach-Runde 29.11.2026: one task door (tasks/quick.ts quickCreate per line)
    const person = caller(ctx);
    const o = input(params);
    onlyKeys(o, LINE_KEYS);
    const attachments = attachmentsOf(ctx.services, o.attachments);
    if (attachments.some((file) => !uploadedBy(ctx.services.db, person.id, file.fileId))) bad('attachments', 'files you uploaded');
    const quest = optId(o, 'quest');
    if (quest) readable(ctx, person, quest);
    return addLine(ctx.services, { ...lineOf(o), attachments, ...(quest ? { quest } : {}), readOn: readerDevice(ctx) }, person.id,
      (task) => viewTaskFor(ctx.services, person.id, task));
  });
  table.addPerson('tasks.update', (params, ctx) => {
    const person = caller(ctx);
    const o = input(params);
    onlyKeys(o, ['id', 'rev', 'patch']);
    const task = changeable(readable(ctx, person, id(o)), person);
    const raw = input(o.patch);
    onlyKeys(raw, ['title', 'notes', 'at', 'minutes', 'priority', 'doneWhen', 'status', 'parentId'], 'patch');
    const patch = taskFields(raw);
    if (patch.parentId) readable(ctx, person, patch.parentId);
    return viewTaskFor(ctx.services, person.id, ctx.services.tasks.update(task.id, patch, person.id, optNum(o, 'rev', { min: 0 })));
  });
  table.addPerson('tasks.pause', (params, ctx) => { // the same right as tasks.update, which resumes it
    const person = caller(ctx);
    const o = input(params);
    onlyKeys(o, ['id']);
    return viewTaskFor(ctx.services, person.id, pauseWork(ctx.services, changeable(readable(ctx, person, id(o)), person).id, person.id));
  });
  table.addPerson('tasks.give', async (params, ctx) => {
    const person = caller(ctx);
    const o = input(params);
    onlyKeys(o, ['id', 'to', 'note']);
    const task = readable(ctx, person, id(o));
    const to = toOf(person, o);
    // their own work, or an older PC's work without an owner that they read (they take it)
    const legacy = to === person.id && task.assigneeKind === 'team';
    if (!legacy) changeable(task, person);
    return viewTaskFor(ctx.services, person.id, await ctx.services.tasks.give(task.id, to, person.id, { note: optText(o, 'note', { max: 4000, multiline: true }) }));
  });
  table.addPerson('tasks.finish', (params, ctx) => {
    const guest = answerGuestNotice(params, ctx);
    if (guest) return guest;
    const person = caller(ctx);
    const o = input(params);
    onlyKeys(o, ['id', 'status', 'answer', 'note', 'clientId']);
    const task = readable(ctx, person, id(o));
    const status = optOneOf(o, 'status', ['done', 'dropped'] as const) ?? 'done';
    const owned = task.assigneeKind === 'human' && task.assigneeId === person.id;
    const ceo = person.role === 'ceo'; // F13: like the owner – done for anything but another human's to-do
    if (status === 'done' ? !(owned || (ceo && task.assigneeKind !== 'human')) : !(ceo || mayChange(person.id, task))) {
      throw new WorkforceError('forbidden', 'Only your own to-dos and tasks can be finished here.', { details: { taskId: task.id } });
    }
    capJson('answer', o.answer, 256 * 1024);
    const note = optText(o, 'note', { max: 2000, multiline: true });
    const clientId = optText(o, 'clientId', { max: 100 });
    if ((task.widget || askerOf(ctx.services, task)) && status === 'done') {
      // Secrets go into the owner's vault and to agents: only the owner enters them (asks for them go to the owner).
      if (formsOf(ctx.services, { taskId: task.id }, o.answer).length) {
        throw new WorkforceError('forbidden', 'This form asks for a password or key. Only the owner of the organisation enters those.', { details: { taskId: task.id, reason: 'owner_secret' } });
      }
      const typed = o.answer !== undefined ? o.answer : { done: true, ...(note ? { note } : {}) };
      const view = ctx.services.tasks.answer({ taskId: task.id, answer: typed, by: person.id, clientId, readOn: readerDevice(ctx) });
      return viewTaskFor(ctx.services, person.id, view ?? readable(ctx, person, task.id));
    }
    return viewTaskFor(ctx.services, person.id, ctx.services.tasks.finish(task.id, { status, summary: note?.trim() || (status === 'done' ? 'Done' : 'Dropped') }, person.id));
  });
  table.addPerson('todos.decline', (params, ctx) => {
    const person = caller(ctx);
    const o = input(params);
    onlyKeys(o, ['id', 'reason', 'clientId']);
    const task = readable(ctx, person, id(o));
    if (task.assigneeId !== person.id || !(task.widget || askerOf(ctx.services, task))) throw new WorkforceError('forbidden', 'Only your own to-dos can be declined.', { details: { taskId: task.id } });
    const reason = optText(o, 'reason', { max: MAX_DECLINE_REASON, allowEmpty: true });
    const view = ctx.services.tasks.answer({ taskId: task.id, answer: declineAnswer(reason), by: person.id, clientId: optText(o, 'clientId', { max: 100 }), decline: true, readOn: readerDevice(ctx) });
    return viewTaskFor(ctx.services, person.id, view ?? readable(ctx, person, task.id));
  });
}
