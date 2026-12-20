// The task tools (Quests round 20.11.2026: four commands instead of twenty – CONTRACT "AI"): tasks.add and tasks.update
// here, tasks.list (tasks-list.ts). tasks.add puts a to-do into a quest – for me, a
// colleague, the person or "team" – or starts a quest (quest "new"); tasks.update keeps one true: words, the person's
// time (`at`: the one way to do something later – once or with `repeat`), what it watches (`when`), its quest, its owner (= give), a wait in one line, open again, done (with its result – the one verification against
// done-when runs as before) or dropped. Every capability of the old commands stays: give is `for`, finish is status done
// with result, a preparation is notes, an order is `after`, a person's to-do with a time is `at`, an appointment for the
// person is their to-do with a time. On an agent's task `at` wakes its owner then (tasks/due.ts); one on a person's
// to-do stands when their words this turn name it (on one to-do per quest) or I am their assistant (personTimeRefused); a quest holds no time
// (QUEST_TIME – its to-dos carry the times); a day without a clock takes no length (DAY_LENGTH – it would ring at
// midnight). Without an id or quest, the task my turn is about is the default only when the turn began on it – its
// thread, a note or wake on it (tasks-util.ts turnTask); a turn from a chat line names one. A to-do made in a
// turn a person's line started carries that line in its thread (tasks-util.ts keepPersonLine), and that person is its
// giver: they read it and hear how it ends (rebuild tasks P2, plan §2.7 – a task never enters the chat it came from; the chat
// is its origin). The same open ask to the
// same person is made once. R2.13 (measured 20.11.: of 304 old finishes 69 were quiet, 47 had follow-ups, 19 alsoHandled):
// a close can be quiet and carry its side work (alsoHandled); its follow-ups are what I set up in the same turn – my new
// to-dos –, listed with the result by themselves; `priority` (normal · high · urgent) on add and update.
// An "Only me" task is the person's to do: I add notes, a time, its quest around it, but never give it to an agent or
// close it, nor its quest while it is open (tasks/service.ts onlyMeLine, refused here before anything changes).
// 02.12.2026 (task_52zcqqxn): done or dropped on a task someone else already ended is an error naming who ended it and
// why (tasks/taken.ts endedLine) – no silent success.
// 04.12.2026: (A3) an ask says what and why – its question as the title, its context in notes (catalog.ts askProblem,
// refused here) – and stands as my line in its room, the to-do anchored to it (tasks/human.ts postAsk); (A4) a give to a
// colleague carries doneWhen (GIVE_NEEDS_DONE_WHEN); (A5) a stamp in a wait line is a task only when one has that id;
// (C2) a closing tasks.update answers with `rate` – one line per public skill I used and have not rated, once each; (Q2) a give answers with `given` – who owns it now and that it left my quests.
// Owns: these two tool definitions, the wait line's reading and the dedupe of an ask. Never: an alias of an old argument
// name, or a model or a mode on a task (both are the agent's own).

import type { ToolContext, ToolDef } from '../types.ts';
import { EFFORT_PROPERTY, WHEN_PROPERTY, failure, json } from '../types.ts';
import { HUMAN_ID, TASK_REF } from '../../../shared/ids.ts';
import { askProblem, type UiBlock } from '../../../shared/blocks/catalog.ts';
import { isFinished, type Evidence, type Task, type TaskResult, type TaskWait, ownerOf } from '../../../shared/model/tasks.ts';
import { askBackLine, droppedAsk } from '../../tasks/ask-back.ts';
import type { Effort } from '../../../shared/model/providers.ts';
import { onlyMeLine, type TaskPatch } from '../../tasks/service.ts';
import { FIELD_SCHEMA, PRIORITIES, newTaskFields, taskFields } from '../../tasks/fields.ts';
import { approveNotes, normalizeAskWidget } from '../../tasks/widgets.ts';
import { postAsk } from '../../tasks/human.ts';
import { rateLine } from '../../library/used.ts'; // 04.12.2026: the closing answer asks for a rating of a public skill used
import { askTarget } from '../../people/ask-target.ts';
import { chatIfAny, clip, defineTool, internal } from './util.ts';
import { REPEAT_HINT, repeatWord } from '../../../shared/model/repeat.ts';
import { WATCH_SCHEMA, watchMade, watchSource, type WhenWatch } from './tasks-watch.ts';
import { isQuest } from '../../context/quest-text.ts';
import { DAY_LENGTH, QUEST_TIME, answer, isPerson, keepPersonLine, personTimeRefused, questOf, receiverOf, requireTask, startedBy, timeOf, turnTask } from './tasks-util.ts';
import { isDayOnly } from '../../../shared/model/day-settings.ts';
import { namesFor, nameOf } from '../../tasks/names.ts';
import { similarOpen } from '../../tasks/related.ts';
import { dueText, profileZone } from '../../context/time.ts';
import { listTool } from './tasks-list.ts';
import { endedLine } from '../../tasks/taken.ts';

const ASK_TYPES_TEXT = 'record, upload, choice, form, confirm, checklist, review or app';

/** A4 (04.12.2026): the refusal of a give to a colleague without the outcome in one line. */
export const GIVE_NEEDS_DONE_WHEN = 'A task I give needs doneWhen: the outcome in one line – what exists or changed when it is done.';

/** A give to `to` needs doneWhen: it goes to another agent (a colleague, or "team" – Autark picks one) – a person's line needs none. */
const givesToColleague = (ctx: ToolContext, to: string): boolean => to !== ctx.agent.id && !isPerson(to);

/** My still open to-do for the same person with the same title, ask type and quest (one is enough; a quest is never one). SQLite's lower() is ASCII-only, so the titles meet in JavaScript. */
function openAsk(ctx: ToolContext, title: string, at: { owner: string; parentId?: string; type?: string }) {
  const same = (text: string) => text.trim().toLowerCase();
  const rows = ctx.services.db.all<{ id: string; title: string }>(
    `SELECT id, title FROM tasks WHERE created_by = ? AND assignee_kind = 'human' AND kind = 'todo' AND status IN ('open', 'waiting') AND parent_id IS ?
       AND COALESCE(assignee_id, 'human') = ? AND COALESCE(json_extract(widget, '$.type'), '') = ?`,
    [ctx.agent.id, at.parentId ?? null, at.owner, at.type ?? '']);
  const row = rows.find((candidate) => same(candidate.title) === same(title));
  return row ? ctx.services.tasks.get(row.id) : undefined;
}

/** Audit 20.12.2026 (one question asked up to 11 times): an ask with the same words that any agent put to this person in
 * the last 7 days – answered, dropped or open in another quest. Words only: case, punctuation and spacing do not count. */
function askedBefore(ctx: ToolContext, title: string, owner: string) {
  const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? '';
  const rows = ctx.services.db.all<{ id: string; title: string; status: string }>(
    `SELECT id, title, status FROM tasks WHERE assignee_kind = 'human' AND widget IS NOT NULL AND COALESCE(assignee_id, 'human') = ? AND created_at >= ?
     ORDER BY created_at DESC`, [owner, ctx.services.clock.now() - 7 * 86_400_000]);
  return rows.find((row) => words(row.title) === words(title));
}

/**
 * The ask block as stored, carrying the title as its question where it has none – the person reads it where the block
 * stands (its room line, its card; 04.12.2026: a block without a question field gets the title as its title); a string
 * says why not.
 */
function askOf(raw: Record<string, unknown>, title: string): UiBlock | string {
  const normal = normalizeAskWidget(raw);
  if (typeof normal === 'string') return normal;
  const has = (value: unknown) => typeof value === 'string' && value.trim() !== '';
  if (normal.type === 'choice' || normal.type === 'review') { if (!has(normal.question)) normal.question = title; }
  else if (normal.type === 'confirm' && !has(normal.instructions)) normal.instructions = title;
  else if (!has(normal.title) && normal.instructions !== title) normal.title = title;
  return normal;
}

/** A task with this id exists and is still unfinished (a failing lookup is none). */
function unfinishedTask(ctx: ToolContext, id: string): boolean {
  try { const task = ctx.services.tasks.get(id); return Boolean(task) && !isFinished(task!.status); } catch { return false; }
}

/**
 * The wait a line names: "<name>: …" of a member → on them; else ids of unfinished tasks → after them; else something
 * outside. A5 (04.12.2026): a stamp ("1.3.58") counts only when a task has that id – "2.1.332" in a wait line stays text.
 * Feedback 4DC52B8C (08.12.2026): "Lea: merge #380 (task 3.4.2)" waited on 3.4.2, and a line naming a finished task made a
 * wait on it – the follow-up repair then reopened the task and woke its owner, who set the same line again, four times.
 * So the name first wins (as the tool says: "a name or task id first"), and a finished task is context, never a wait.
 */
export function waitOf(ctx: ToolContext, line: string): Omit<TaskWait, 'since'> | string {
  const why = line.trim();
  if (!why) return 'A wait names what it waits on, in one line.';
  const head = /^([^:–\n]{1,60})\s*[:–]/.exec(why)?.[1]?.trim();
  const who = head ? receiverOf(ctx, head) : undefined;
  if (typeof who === 'string' && who !== ctx.agent.id && who !== 'team') return { on: 'who', who, why };
  const ids = [...new Set(why.match(TASK_REF) ?? [])].filter((id) => unfinishedTask(ctx, id)); // shared/ids.ts: the one rule for a task id in text
  if (ids.length) {
    for (const id of ids) requireTask(ctx, id);
    return { on: 'task', ids, why };
  }
  return { on: 'outside', why };
}

const WAIT_PROPERTY = { type: 'string', description: 'What it waits on, in one line: a name or task id first when it waits on them.' };
const AT_PROPERTY = { ...WHEN_PROPERTY, description: `When it happens: a person does it then, an agent is woken for it then (work that starts now has none). ${String(WHEN_PROPERTY.description)}` };
const REPEAT_PROPERTY = { type: 'string', maxLength: 20, description: `It comes again after \`at\`: ${REPEAT_HINT}. "done" ends one round; "" or dropping it ends the repeating.` };

/** `repeat` and `when` as a patch takes them (absent: not said; null: ends it), for a task of `owner` with the time `at`; a string says why not. */
function laterOf(ctx: ToolContext, args: { repeat?: string; when?: WhenWatch }, owner: string, at: number | undefined): Pick<TaskPatch, 'repeat' | 'watch'> | string {
  const out: Pick<TaskPatch, 'repeat' | 'watch'> = {};
  if (args.repeat !== undefined) {
    const word = repeatWord(args.repeat);
    if (args.repeat.trim() && !word) return `repeat is ${REPEAT_HINT}.`;
    if (word && at === undefined) return 'A repeat needs at: the first time.';
    out.repeat = word ?? null;
  }
  if (args.when !== undefined) {
    if (!Object.keys(args.when).length) out.watch = null;
    else if (isPerson(owner)) return 'when wakes an agent: for names me or a colleague.';
    else {
      const source = watchSource(args.when, ctx);
      if (typeof source === 'string') return source;
      out.watch = { on: source, since: ctx.services.clock.now() };
    }
  }
  return out;
}

/** Said when a wait leaves an agent's task with nothing that will wake it. */
const nothingWakes = (task: Task): Record<string, string> =>
  task.assigneeKind === 'agent' && task.status === 'waiting' && task.waitingOn?.on === 'outside' && !task.ledger.watch && task.at === undefined
    ? { wakes: 'Nothing wakes me for this by itself: at (when I look again) or when (what I watch) does.' } : {};
type Priority = (typeof PRIORITIES)[number];
const PRIORITY_PROPERTY = { type: 'string', enum: [...PRIORITIES], description: 'How urgent it is for whoever does it.' } as const;
const priorityOf = (word: Priority | undefined) => word && PRIORITIES.indexOf(word);

/** My new open to-dos of this turn besides `task` (not inside it), listed with its result as its follow-ups (R2.13); none when the turn's start is unknown. */
function followUpsOf(ctx: ToolContext, task: Task): TaskResult['followUps'] {
  let since: number | undefined;
  try { since = ctx.services.runs.get(ctx.runId)?.startedAt; } catch { since = undefined; }
  if (since === undefined) return undefined;
  const todos = ctx.services.db.all<{ id: string; title: string }>(
    `SELECT id, title FROM tasks WHERE created_by = ? AND created_at >= ? AND id <> ? AND parent_id IS NOT ? AND status IN ('open', 'waiting')
     ORDER BY created_at LIMIT 10`, [ctx.agent.id, since, task.id, task.id]);
  const items = todos.map((row) => ({ taskId: row.id, label: clip(row.title, 120) }));
  return items.length ? items : undefined;
}

type AddArgs = { title: string; for?: string; quest?: string; at?: string; minutes?: number; notes?: string; ask?: Record<string, unknown>; after?: string[]; waiting?: string; repeat?: string; when?: WhenWatch; doneWhen?: string; effort?: Effort; priority?: Priority };

const addTool = defineTool<AddArgs>({
  name: 'tasks.add',
  description: 'Puts a to-do into a quest for me, a colleague or the person, with a time when it has one. A goal with several steps gets its own quest (quest: "new"); what the person does stays theirs, and I hand them only what I could not do myself. An ask I answer with questions is unfinished: its to-do waits on the person.',
  inputSchema: {
    type: 'object',
    properties: {
      title: { ...FIELD_SCHEMA.title, description: 'What is to be done, in the words of whoever asked for it. With ask: the question, one sentence that stands alone.' },
      for: { type: 'string', description: '"me" (default; with ask: the person of this chat), "person", a colleague or a person by name or id, or "team" – the router picks the one who gets it done best now and answers why (my way to ask who should get it). A colleague owns it from then on and I hear how it ends; a task I give a colleague carries doneWhen.' },
      quest: { type: 'string', description: 'The quest it goes into (a to-do\'s id means its quest), or "none". "new" makes this item itself the quest: its title is the goal, not a step, it holds no time, and its to-dos follow with further tasks.add {quest: <its id>}. Default: the quest my turn is about when it began in that quest\'s thread or from a note or wake on it; a line in a chat names none.' },
      at: AT_PROPERTY,
      repeat: REPEAT_PROPERTY,
      when: WATCH_SCHEMA,
      minutes: { ...FIELD_SCHEMA.minutes, description: 'How long the person needs; their calendar shows it.' },
      notes: { ...FIELD_SCHEMA.notes, description: "What is to be done now and what whoever takes it on cannot find without me: the person's words, the facts, what good looks like. With ask: what it is about, what I do with the answer and what each option leads to." },
      ask: { type: 'object', properties: { type: { type: 'string' } }, required: ['type'], description: `How the person answers: an ask block – ${ASK_TYPES_TEXT} – with its fields (ui.help shows them). It stands as my line in the task's room, notes above it; their answer comes back as their line there.` },
      after: { ...FIELD_SCHEMA.dependsOn, description: 'The to-dos it comes after; it waits until the last of them ends.' },
      waiting: WAIT_PROPERTY,
      doneWhen: { ...FIELD_SCHEMA.doneWhen, description: 'The outcome in one line – what exists or changed when it is done. A task I give a colleague needs it.' },
      effort: { ...EFFORT_PROPERTY, description: "The effort a colleague's work runs at from its first turn." },
      priority: PRIORITY_PROPERTY,
    },
    required: ['title'], additionalProperties: false,
  },
  category: 'think',
  needs: {},
  describe: (args, ctx) => internal(`${args.quest === 'new' ? 'Start quest' : 'Add to-do'} "${clip(args.title, 80)}"${args.for ? ` for ${args.for}` : ''}`, ctx.conversationId),
  async run(args, ctx) {
    const quest = args.quest?.trim() === 'new';
    if (quest && (args.at?.trim() || args.repeat?.trim() || args.minutes !== undefined)) return failure(QUEST_TIME);
    const time = timeOf(ctx, args.at, 'at');
    if ('refused' in time) return failure(time.refused);
    const wait = args.waiting === undefined ? undefined : waitOf(ctx, args.waiting);
    if (typeof wait === 'string') return failure(wait);
    const conversationId = chatIfAny(ctx, undefined);
    let widget: UiBlock | undefined;
    let notes = args.notes?.trim() ?? '';
    if (args.ask) {
      notes = [notes, approveNotes(args.ask)].filter(Boolean).join('\n\n');
      const block = askOf(args.ask, args.title);
      if (typeof block === 'string') return failure(block);
      const problem = askProblem(block, notes); // A3 rule 3: what and why, refused here where I can still fix it
      if (problem) return failure(problem);
      widget = block;
    }
    const fields = newTaskFields({ // the one check of a task's fields (tasks/fields.ts), before anything changes
      title: args.title, notes: notes || undefined, doneWhen: args.doneWhen, at: time.at, minutes: args.minutes, priority: priorityOf(args.priority),
      dependsOn: args.after, kind: quest ? 'quest' : undefined,
    });
    // An ask without `for` goes to the person of this chat (who wrote last), else the person who owns the organisation.
    const asked = args.for === undefined && widget ? (conversationId ? askTarget(ctx.services.db, conversationId, (ctx.services.chats.get(conversationId)?.lastSeq ?? 0) + 1, widget) : undefined) ?? HUMAN_ID : undefined;
    const to = asked ?? receiverOf(ctx, args.for);
    if (typeof to !== 'string') return failure(to.refused);
    if (widget && !isPerson(to)) return failure('An ask is how a person answers: for names a person.');
    const parentId = quest ? undefined : questOf(ctx, args.quest);
    if (isPerson(to) && !quest) { // the same ask again: the one that stands (its time included)
      const same = openAsk(ctx, args.title, { owner: to, parentId, type: widget?.type });
      if (same) return json(answer(ctx, same, { already: true }));
      const before = widget ? askedBefore(ctx, args.title, to) : undefined;
      if (before) return failure(`Already asked: ${before.id} "${clip(before.title, 120)}" (${before.status}) – its answer or its open line there stands; I read it (tasks.list {id: "${before.id}"}) instead of asking again.`);
    }
    if (typeof time.at === 'number' && isPerson(to)) {
      const refused = personTimeRefused(ctx, to, time.at, { quest: parentId });
      if (refused) return failure(refused);
    }
    const later = laterOf(ctx, args, to, time.at ?? undefined);
    if (typeof later === 'string') return failure(later);
    if (time.day && args.minutes !== undefined) return failure(DAY_LENGTH);
    if (givesToColleague(ctx, to) && !args.doneWhen?.trim()) return failure(GIVE_NEEDS_DONE_WHEN); // A4: the outcome travels with the work
    for (const after of args.after ?? []) requireTask(ctx, after);
    const task = await ctx.services.tasks.createTo({
      ...(conversationId ? { conversationId } : {}), ...(ctx.origin ? { origin: ctx.origin } : {}), ...fields, parentId, widget, waitingOn: wait,
      ...(later.repeat ? { repeat: later.repeat } : {}), ...(later.watch ? { watch: later.watch } : {}), createdBy: ctx.agent.id, ...(startedBy(ctx) ? { assignedBy: startedBy(ctx) } : {}),
    }, to, to !== ctx.agent.id && !isPerson(to) && args.effort ? { route: { effort: args.effort } } : {});
    if (to === 'team') await ctx.services.tasks.placed(task.id, args.effort ? { effort: args.effort } : undefined, ctx.agent.id); // row first, owner after: my answer names the router's owner and why
    keepPersonLine(ctx, task.id);
    const line = widget ? postAsk(ctx.services, task.id, ctx.agent.id, ctx.runId) : undefined; // A3 rule 1: my ask stands as my line in its room
    const hit = similarOpen(ctx.services, task);
    const owner = hit?.assigneeId ? namesFor(ctx.services, profileZone(ctx.services)).nameOf(hit.assigneeId) : 'unassigned';
    const made = ctx.services.tasks.get(task.id) ?? task;
    return json(answer(ctx, made, {
      ...(line ? { room: line.conversationId } : {}),
      ...(later.watch ? watchMade(task.id, later.watch.on, ctx) : {}), ...nothingWakes(made),
      ...(hit ? { similar: `Similar open: ${hit.id} ‘${clip(hit.title, 120)}’ (${owner}).` } : {}),
    }));
  },
});

type UpdateArgs = {
  id?: string; title?: string; notes?: string; doneWhen?: string; for?: string; at?: string; minutes?: number; quest?: string; after?: string[];
  status?: 'open' | 'waiting' | 'done' | 'dropped'; waiting?: string; repeat?: string; when?: WhenWatch; result?: string; evidence?: Evidence[]; effort?: Effort;
  priority?: Priority; quiet?: boolean; alsoHandled?: string[]; fact?: string;
};

const updateTool = defineTool<UpdateArgs>({
  name: 'tasks.update',
  description: 'Keeps a to-do or quest true: new words, a time, another owner, a wait, done or dropped. The person acts on what it says, so the moment it stops being true I change it, and when it is done or no longer needed I close it – a quest with everything in it.',
  inputSchema: {
    type: 'object',
    properties: {
      id: { type: 'string', description: 'The quest or to-do; default the one my turn is about when it began in its thread or from a note or wake on it – a line in a chat names none.' },
      title: FIELD_SCHEMA.title,
      notes: { ...FIELD_SCHEMA.notes, description: 'What is to be done now; it replaces the notes.' },
      doneWhen: FIELD_SCHEMA.doneWhen,
      for: { type: 'string', description: 'A new owner: "me", "person", a colleague or a person by name or id, or "team". They hear of it at once, and I hear how it ends; it leaves my quests (tasks.list {given: true} shows it). To a colleague only with doneWhen on the task.' },
      at: AT_PROPERTY,
      repeat: REPEAT_PROPERTY,
      when: WATCH_SCHEMA,
      minutes: FIELD_SCHEMA.minutes,
      effort: { ...EFFORT_PROPERTY, description: "With for: the effort the new owner's work runs at from its first turn." },
      quest: { type: 'string', description: 'The quest it moves into, or "none".' },
      after: { ...FIELD_SCHEMA.dependsOn, description: 'The to-dos it comes after; it replaces the list.' },
      status: { type: 'string', enum: ['open', 'waiting', 'done', 'dropped'] },
      waiting: WAIT_PROPERTY,
      fact: { type: 'string', maxLength: 500, description: "One decision or finding later turns must keep and not re-litigate, appended to the task's facts (the newest 20 stay); on a quest its to-dos see it too." },
      result: { type: 'string', maxLength: 4000, description: 'Done: what came out, in a few lines the person reads; dropped: why.' },
      evidence: {
        type: 'array', maxItems: 30, description: 'What shows the result: files, links, checks.',
        items: { type: 'object', properties: { kind: { type: 'string', enum: ['file', 'link', 'tool', 'check', 'note', 'screenshot'] }, label: { type: 'string', minLength: 1 }, ref: { type: 'string' }, passed: { type: 'boolean', description: 'a check: did it pass on exactly this build or target (ref: its output); only a passed one shows as Verified' } }, required: ['kind', 'label'] },
      },
      alsoHandled: { type: 'array', items: { type: 'string', maxLength: 300 }, maxItems: 20, description: "Done or dropped: side work and fixes I did on the way that everyone should know, one line each – our team's report." },
      quiet: { type: 'boolean', description: 'Done or dropped: I close it without a notice to anyone – nobody waits to hear about it.' },
      priority: PRIORITY_PROPERTY,
    },
    additionalProperties: false,
  },
  category: 'think',
  needs: {},
  describe: (args, ctx) => {
    const id = args.id ?? turnTask(ctx)?.id;
    return internal(`${args.status === 'done' ? 'Finish' : args.status === 'dropped' ? 'Drop' : 'Update'} ${id ?? ''}`.trim(), id);
  },
  async run(args, ctx) {
    let current = requireTask(ctx, args.id ?? turnTask(ctx)?.id);
    const ending = args.status === 'done' || args.status === 'dropped';
    const ended = ending ? endedLine(ctx.services, current, ctx.agent.id) : undefined;
    if (ended) return failure(ended); // task_52zcqqxn: no silent success on work someone else already ended
    const to = args.for === undefined ? undefined : receiverOf(ctx, args.for);
    if (to !== undefined && typeof to !== 'string') return failure(to.refused);
    const time = timeOf(ctx, args.at, 'at');
    if ('refused' in time) return failure(time.refused);
    const ownerAfter = to ?? ownerOf(current);
    if (isQuest(current) && (typeof time.at === 'number' || args.minutes !== undefined)) return failure(QUEST_TIME);
    const into = args.quest === undefined ? current.parentId : args.quest.trim() === 'none' ? undefined : questOf(ctx, args.quest); // its quest after this call
    if (typeof time.at === 'number') { // on the person's to-do the time it already has stands as it is
      const refused = !isPerson(ownerAfter) || time.at === current.at ? undefined : personTimeRefused(ctx, ownerAfter, time.at, { quest: into, id: current.id });
      if (refused) return failure(refused);
    }
    // A day without a clock takes no length – neither with it nor later on a to-do that stands as a day (isDayOnly).
    const dayOnly = time.day === true || (time.at === undefined && isDayOnly(current, profileZone(ctx.services)));
    if (dayOnly && args.minutes !== undefined) return failure(DAY_LENGTH);
    if (ending && !args.result?.trim()) return failure('A to-do or quest I close says in result what came out, or why it is no longer needed.');
    // "Only me" (tasks/service.ts onlyMeLine): never to an agent or the team, never closed by me – nor its quest while it is open
    if (current.private && ((typeof to === 'string' && !isPerson(to)) || ending)) return failure(onlyMeLine());
    const held = ending ? current.steps?.find((todo) => todo.private && !isFinished(todo.status)) : undefined;
    if (held) return failure(onlyMeLine(held.title));
    // A4: a give to a colleague carries the outcome in one line – this call's doneWhen or the one the task has.
    const doneWhen = args.doneWhen !== undefined ? args.doneWhen.trim() : current.doneWhen?.trim();
    if (typeof to === 'string' && to !== ownerOf(current) && givesToColleague(ctx, to) && !doneWhen) return failure(GIVE_NEEDS_DONE_WHEN);
    const later = laterOf(ctx, args, ownerAfter ?? ctx.agent.id, time.at === undefined ? current.at : time.at ?? undefined);
    if (typeof later === 'string') return failure(later);
    for (const after of args.after ?? []) requireTask(ctx, after);
    const patch: TaskPatch = { ...later, ...(time.at === null && current.ledger.repeat ? { repeat: null } : {}), ...taskFields({ // the one check (tasks/fields.ts)
      title: args.title, notes: args.notes, doneWhen: args.doneWhen, at: time.at, minutes: args.minutes, priority: priorityOf(args.priority),
      dependsOn: args.after,
    }), ...(args.fact?.trim() ? { fact: args.fact } : {}) };
    if (args.minutes === undefined && time.day && current.minutes !== undefined) patch.minutes = null; // the length went with the clock time the day replaces
    if (args.quest !== undefined) patch.parentId = into ?? null;
    if (args.waiting !== undefined) {
      const wait = waitOf(ctx, args.waiting);
      if (typeof wait === 'string') return failure(wait);
      patch.status = 'waiting';
      patch.waitingOn = wait;
    } else if (args.status === 'waiting' && current.status !== 'waiting') return failure('A wait names what it waits on, in one line (waiting).');
    else if (args.status === 'open' || args.status === 'waiting') patch.status = args.status; // the wait it has stays: its why is a label, not a new line
    const gives = typeof to === 'string' && to !== ownerOf(current);
    const { status, waitingOn, ...rest } = patch;
    const now = gives && waitingOn?.on === 'who' ? rest : patch; // asked with a new owner: the new owner asks, after the give
    if (Object.keys(now).length) current = ctx.services.tasks.update(current.id, now, ctx.agent.id);
    let given: string | undefined;
    if (gives) {
      current = await ctx.services.tasks.give(current.id, to, ctx.agent.id, args.effort ? { effort: args.effort } : {});
      if (to === 'team') current = (await ctx.services.tasks.placed(current.id, args.effort ? { effort: args.effort } : undefined, ctx.agent.id)) ?? current; // row first, owner after
      if (now !== patch) current = ctx.services.tasks.update(current.id, { status, waitingOn }, ctx.agent.id);
      // 04.12.2026 (Q2): inside this turn only the answer says the task left my quests (the next turn's list is whole and fresh)
      const receiver = ownerOf(current);
      if (receiver && receiver !== ctx.agent.id) given = `${nameOf(ctx.services, receiver)} owns it now – it left my quests (a list further up in this session is older). I hear how it ends; tasks.list {given: true} shows it.`;
    }
    let askBack: string | undefined;
    let rate: string | undefined;
    if (ending) {
      const alsoHandled = (args.alsoHandled ?? []).map((line) => line.trim()).filter(Boolean);
      const followUps = followUpsOf(ctx, current);
      current = ctx.services.tasks.finish(current.id, {
        status: args.status as 'done' | 'dropped', summary: args.result!.trim(), evidence: args.evidence ?? [],
        ...(alsoHandled.length ? { alsoHandled } : {}), ...(followUps ? { followUps } : {}), ...(args.quiet ? { quiet: true } : {}),
      }, ctx.agent.id);
      // P7: my own ask to the person dropped without their word asks me back here (ask-back.ts askDropped asks the others)
      if (droppedAsk(current, ctx.agent.id) && current.createdBy === ctx.agent.id) askBack = askBackLine(ctx.services, current, ctx.agent.id);
      // 04.12.2026 (C2): a public skill I used and have not rated is asked about here, once – the answer exists now (library/used.ts)
      rate = rateLine(ctx.services, ctx.agent.id) || undefined;
    }
    const round = args.status === 'done' && !isFinished(current.status) && current.at !== undefined
      ? { repeats: `Done for this round; it comes again ${dueText(current.at, profileZone(ctx.services), ctx.services.clock.now())}. Dropping it or repeat "" ends it.` } : {};
    return json(answer(ctx, current, { ...round, ...(later.watch ? watchMade(current.id, later.watch.on, ctx) : {}), ...(patch.status === 'waiting' ? nothingWakes(current) : {}), ...(askBack ? { askBack } : {}), ...(rate ? { rate } : {}), ...(given ? { given } : {}) }));
  },
});

export const taskTools: ToolDef[] = [addTool, updateTool, listTool];
