// tasks.list (Quests round 20.11.2026, one reader for the work instead of tasks.list, tasks.get and the calendar's to-dos):
// without an id my quests one line each as "## My quests" shows them (context/quest-text.ts); `who` another owner's
// or everyone's quests and lone to-dos, or a person's own list; `search` the open work a text is about (tasks/related.ts – the word
// index that finds a to-do's quest); `done` what ended in the last two weeks; with an id one quest or to-do whole – its
// notes and plan (context/task-text.ts), its quest's next note (anyone's, as on every quest line), every to-do in its quest with who, when and since when, every ended one with its result (questSnapshot), and
// its thread (context/render.ts) – a to-do of a quest its quest's room, one log per task (P4), and its own earlier lines. No
// time is printed on agent work. 04.12.2026 (A4, one owner): `given` – what I gave away that is still open (it left
// "## My quests"; context/quest-text.ts givenWork), a quest as its line, a to-do with its owner and state.
// 19.12.2026 (simpler tool set, Stanislaus #144): a task read whole also says what it has used so far and the company's
// limit per task (settings ai.taskSpendUsd; tasks/ownership.ts spentCheck pauses past it), so spend.used is an old name
// of this tool – its taskId is `id`, and without one it reads the task I work on. `search` is now `query` (oldFields).
// Owns: this tool and its line format for a lone to-do. Never: writes anything.

import type { ToolContext } from '../types.ts';
import { failure, text } from '../types.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { UNFINISHED, isFinished, type Task, type TaskFilter, type TaskView, ownerOf } from '../../../shared/model/tasks.ts';
import { said } from '../../../shared/text/plugin-label.ts';
import { isPersonId } from '../../../shared/model/people.ts';
import { waitsForMe } from '../../../shared/model/person-lists.ts';
import { profileZone } from '../../context/time.ts';
import { humanLabel, renderMessages } from '../../context/render.ts';
import { renderTask, taskAge } from '../../context/task-text.ts';
import { givenWork, isQuest, myQuestsSection, nextNoteOn, nextNoteWords, noteIdsOf, questLine, questSnapshot, todoState } from '../../context/quest-text.ts';
import { namesFor, type NoteNames } from '../../tasks/names.ts';
import { relatedWork } from '../../tasks/related.ts';
import { aiOf } from '../../../shared/model/system.ts';
import { defineTool, internal } from './util.ts';
import { receiverOf, requireTask } from './tasks-util.ts';
import { roomOf } from '../../tasks/thread.ts';

const DONE_DAYS = 14;
const DAY = 24 * 60 * 60_000;
const THREAD_LINES = 30;
const LONE_MAX = 30;
/** A person's own list: whole for nearly everyone, and still bounded for the agent that reads it (3.1.32). */
const PERSON_MAX = 200;
/** The most rows one read of the store gives (tasks/repo.ts). */
const READ_MAX = 1000;
/** spend.used without a taskId: the task I work on (a blank id of tasks.list itself lists my quests, as before 19.12.2026). */
const MY_TASK = '\u0000my task';

/** A lone to-do (or one found on its own) as a line: id · owner · state · title · its quest. */
function todoLine(task: Task, me: string, names: NoteNames, now: number, includeAge = true): string {
  const owner = ownerOf(task);
  return `- ${task.id} · ${owner === me ? 'me' : names.nameOf(owner)} · ${todoState(task, names, now)} · ${said(task.createdBy, task.title, 120)}${task.ledger?.hidden ? ' · not in their list now' : ''}${task.parentId ? ` · in ${task.parentId}` : ''}${includeAge ? ` · ${taskAge(task, names.zone, now)}` : ''}`;
}

/** One quest or to-do whole (see the header). */
function whole(ctx: ToolContext, id: string): string {
  const s = ctx.services;
  const task = requireTask(ctx, id);
  const zone = profileZone(s);
  const now = s.clock.now();
  const names = namesFor(s, zone);
  const quest = isQuest(task);
  const limit = s.settings ? aiOf(s.settings.get()).taskSpendUsd : undefined; // a host without settings states none
  const lines = [renderTask(s, task, zone, quest ? '## Quest' : '## To-do'), ...(task.spent ? [] : ['Used so far: nothing priced yet']), // renderTask names a price
    ...(limit === undefined ? [] : [limit ? `Limit per task: $${limit}, then Autark pauses it and asks.` : 'No limit per task.']),
    ...(task.ledger?.hidden ? ['Not in their list now (shown: false).'] : []),
    quest ? 'Now:' : task.parentId ? 'Its quest now:' : 'Now:', ...questSnapshot(s, task, ctx.agent.id, zone, true)];
  const holder = quest ? task : task.parentId ? s.tasks.get(task.parentId) ?? task : task; // the quest its snapshot shows
  const note = nextNoteWords(nextNoteOn(s, noteIdsOf(holder)), ctx.agent.id, names, now);
  if (note) lines.push(`${note.charAt(0).toUpperCase()}${note.slice(1)}${holder.id === task.id ? '' : ` (on ${holder.id})`}.`);
  // One log per task (P4): a to-do of a quest reads its quest's room; its own thread from before stays readable.
  const render = (id: string) => (s.chats.get(id) ? renderMessages({ services: s, agentId: ctx.agent.id, humanName: humanLabel(s), zone, now }, s.chats.messages(id, { limit: THREAD_LINES }), { images: false }).lines : []);
  const room = roomOf(task);
  const rendered = render(room);
  const where = room === task.id ? '' : ` of its quest ${room}`;
  lines.push(rendered.length ? `Thread${where} (a line to ${task.id} lands there):` : `Thread${where}: nothing yet (a line to ${task.id} lands there).`, ...rendered);
  const earlier = room === task.id ? [] : render(task.id);
  if (earlier.length) lines.push('Earlier lines (its own thread before one log):', ...earlier);
  return lines.join('\n');
}

/** The owner filter `who` names ("all": none); a string says why not. */
function ownerFilter(ctx: ToolContext, who: string): Pick<TaskFilter, 'assigneeKind' | 'assigneeId'> | string | undefined {
  if (who === 'all') return undefined;
  const id = receiverOf(ctx, who);
  if (typeof id !== 'string') return id.refused;
  if (id === 'team') return 'Name me, a colleague, a person, "person" or "all".';
  if (id === HUMAN_ID || isPersonId(id)) return { assigneeKind: 'human', ...(id === HUMAN_ID ? {} : { assigneeId: id }) };
  return { assigneeKind: 'agent', assigneeId: id };
}

/**
 * Open work as quest lines, then lone to-dos. 22.12.2026: a person's is the list they have under Tasks – each to-do itself, also a
 * quest's, and the work that waits for their answer, up to PERSON_MAX: "## In people's task lists now" sends the reader here for the rest.
 */
function openLines(ctx: ToolContext, found: TaskView[], ownerId: string | undefined, person: boolean): string[] {
  const s = ctx.services;
  const zone = profileZone(s);
  const now = s.clock.now();
  const names = namesFor(s, zone);
  const ids = new Set<string>();
  const lone: TaskView[] = [];
  for (const task of found) {
    if (ownerId !== undefined && ownerOf(task) !== ownerId && !(person && waitsForMe(task, ownerId))) continue;
    if (isQuest(task)) ids.add(task.id);
    else if (task.parentId && !person) ids.add(task.parentId);
    else lone.push(task);
  }
  const quests = [...ids].map((id) => s.tasks.get(id)).filter((quest): quest is TaskView => !!quest && !isFinished(quest.status));
  const lines = quests.map((quest) => questLine(quest, ctx.agent.id, names, now, nextNoteOn(s, noteIdsOf(quest))));
  const max = person ? PERSON_MAX : LONE_MAX;
  if (lone.length) lines.push('Other:', ...lone.slice(0, max).map((task) => todoLine(task, ctx.agent.id, names, now)));
  if (lone.length > max) lines.push(`(+${lone.length - max} more)`);
  return lines;
}

/** One open task: a quest as its quest line, a to-do as its own. */
function openLine(ctx: ToolContext, task: TaskView, names: NoteNames, now: number): string {
  if (!isQuest(task)) return todoLine(task, ctx.agent.id, names, now);
  return questLine(task, ctx.agent.id, names, now, nextNoteOn(ctx.services, noteIdsOf(task)));
}

/** What I gave away that is still open, one line each – a quest as its quest line, a to-do with its owner and state (A4). */
function givenLines(ctx: ToolContext, names: NoteNames, now: number): string[] {
  const s = ctx.services;
  return givenWork(s, ctx.agent.id).map((task) => openLine(ctx, task, names, now));
}

export const listTool = defineTool<{ id?: string; who?: string; query?: string; done?: boolean; given?: boolean }>({
  name: 'tasks.list',
  description: "Shows the work as it stands: my quests one line each, or one quest or to-do whole. With an id I see every to-do in it, for me, my colleagues and the person, with who has it, when and since when, its thread, and what it has used so far against the company's limit per task. A person I work for has a list that is true: what stands open there long I ask about, update, or drop with the reason.",
  inputSchema: {
    type: 'object',
    properties: {
      id: { type: 'string', description: 'One quest or to-do, whole.' },
      who: { type: 'string', description: '"me" (default), a colleague or a person by name or id, "person", or "all".' },
      query: { type: 'string', maxLength: 2000, description: 'Words from a line or a title, to find the open work they belong to.' },
      done: { type: 'boolean', description: `true: what ended in the last ${DONE_DAYS} days.` },
      given: { type: 'boolean', description: 'true: what I gave away and is still open, with who has it and how it stands.' },
    },
    additionalProperties: false,
  },
  category: 'read',
  needs: {},
  replaces: { 'spend.used': (args) => ({ id: typeof args.taskId === 'string' && args.taskId.trim() ? args.taskId : MY_TASK }) },
  oldFields: { search: 'query' },
  shape: ({ id, ...args }) => (typeof id === 'string' && !id.trim() ? args : { ...(id === undefined ? {} : { id }), ...args }), // a blank id lists, as before
  describe: (args) => internal(args.id === MY_TASK ? 'Read the task I work on' : args.id ? `Read ${args.id}` : args.given ? 'List what I gave away' : 'List the work', args.id === MY_TASK ? undefined : args.id),
  async run(args, ctx) {
    if (args.id !== undefined) {
      const id = args.id === MY_TASK ? ctx.taskId || ctx.split?.parentTaskId : args.id.trim();
      return id ? text(whole(ctx, id)) : failure('No task: name one with id.');
    }
    const s = ctx.services;
    const zone = profileZone(s);
    const now = s.clock.now();
    const names = namesFor(s, zone);
    if (args.given) { const lines = givenLines(ctx, names, now); return text(lines.length ? lines.join('\n') : 'I gave away nothing that is still open.'); }
    const search = args.query;
    const who = args.who?.trim() || (search ? 'all' : 'me');
    const owner = ownerFilter(ctx, who);
    if (typeof owner === 'string') return failure(owner);
    const ownerId = owner ? owner.assigneeId ?? (owner.assigneeKind === 'human' ? HUMAN_ID : undefined) : undefined;
    if (args.done) {
      const ended = s.tasks.list({ ...owner, completedSince: now - DONE_DAYS * DAY, ...(search ? { search } : {}), includeSteps: true, limit: 50 })
        .filter((task) => ownerId === undefined || ownerOf(task) === ownerId);
      return text(ended.length ? ended.map((task) => `${todoLine(task, ctx.agent.id, names, now, false)}${task.result ? ` – ${said(task.result.plugin, task.result.summary, 160)}` : ''} · ${taskAge(task, zone, now)}`).join('\n') : 'Nothing ended in that time.');
    }
    if (search?.trim()) {
      const hits = relatedWork(s, search, 10, ownerId === undefined ? undefined : (row) => ownerOf(row) !== ownerId);
      const found = hits.map((hit) => s.tasks.get(hit.id)).filter((task): task is TaskView => !!task);
      return text(found.length ? found.map((task) => openLine(ctx, task, names, now)).join('\n') : 'No open work fits these words.');
    }
    if (who === 'me') return text(myQuestsSection(s, ctx.agent.id, zone, true));
    const person = owner?.assigneeKind === 'human';
    const found = s.tasks.list({ ...owner, status: [...UNFINISHED], includeSteps: true, limit: READ_MAX });
    if (person) found.push(...s.tasks.list({ assigneeKind: 'agent', status: ['waiting'], includeSteps: true, limit: READ_MAX }));
    const lines = openLines(ctx, found, ownerId, person);
    return text(lines.length ? lines.join('\n') : 'Nothing open there.');
  },
});
