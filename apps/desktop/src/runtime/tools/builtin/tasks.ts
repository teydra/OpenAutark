// The task tool (Quests round 20.11.2026, one tool since 19.12.2026 – Stanislaus #144): tasks.save here, tasks.list
// (tasks-list.ts). Without id tasks.save puts a to-do into a quest – for me, a colleague, the person or "team" – or starts
// a quest (quest "new"); with id it keeps one true: words, the person's time (`at`: the one way to do something later –
// once or with `repeat`), what it watches (`when`), its quest, its owner (= give), a wait in one line (`waiting`; "" ends
// it), open again, done (with its result – the one verification against done-when runs as before) or dropped. Its old
// names tasks.add (and the near guess tasks.create) and tasks.update reach it through `replaces`: an old add never
// changes a task, an old update never makes one. Every capability of the old commands stays: give is `for`, finish is
// status done with result, a preparation is notes, an order is `after`, a person's to-do with a time is `at`, an
// appointment for the person is their to-do with a time. On an agent's task `at` wakes its owner then (tasks/due.ts);
// one on a person's to-do stands when their words this turn name it (on one to-do per quest) or I am their assistant
// (personTimeRefused); a quest holds no time (QUEST_TIME – its to-dos carry the times); a day without a clock takes no
// length (DAY_LENGTH – it would ring at midnight). Without an id or quest, the task my turn is about is the default only
// when the turn began on it – its thread, a note or wake on it (tasks-util.ts turnTask); a turn from a chat line names
// one. A to-do made in a turn a person's line started carries that line in its thread (tasks-util.ts keepPersonLine), and
// that person is its giver: they read it and hear how it ends (rebuild tasks P2, plan §2.7 – a task never enters the chat
// it came from; the chat is its origin). The same open ask to the same person is made once. R2.13 (measured 20.11.: of
// 304 old finishes 69 were quiet, 47 had follow-ups, 19 alsoHandled): a close can be quiet and carry its side work
// (alsoHandled); its follow-ups are what I set up in the same turn – my new to-dos –, listed with the result by
// themselves; `priority` (normal · high · urgent).
// An "Only me" task is the person's to do: I add notes, a time, its quest around it, but never give it to an agent or
// close it, nor its quest while it is open (tasks/service.ts onlyMeLine, refused here before anything changes).
// 02.12.2026 (task_52zcqqxn): done or dropped on a task someone else already ended is an error naming who ended it and
// why (tasks/taken.ts endedLine) – no silent success. 3.1.46: another result on one I closed myself replaces the old one, any
// other result that would go nowhere is refused with what to do (tasks/result-again.ts).
// 04.12.2026: (A3) an ask says what and why – its question as the title, its context in notes (catalog.ts askProblem,
// refused here) – and stands as my line in its room, the to-do anchored to it (tasks/human.ts postAsk); (A4) a give to a
// colleague carries doneWhen (GIVE_NEEDS_DONE_WHEN); (A5) a stamp in a wait line is a task only when one has that id;
// (C2) a closing save answers with `rate` – one line per public skill I used and have not rated, once each; (Q2) a give
// answers with `given` – who owns it now and that it left my quests.
// Owns: this tool definition, the wait line's reading and the dedupe of an ask. Never: a model or a mode on a task (both
// are the agent's own), or an old name's mapping anywhere but `replaces` below.

import type { ToolContext, ToolDef } from '../types.ts';
import { EFFORT_PROPERTY, WHEN_PROPERTY, failure, json } from '../types.ts';
import { validate } from '../validate.ts';
import { HUMAN_ID, TASK_REF } from '../../../shared/ids.ts';
import { askProblem, type UiBlock } from '../../../shared/blocks/catalog.ts';
import { isFinished, type Evidence, type Task, type TaskResult, type TaskWait, ownerOf } from '../../../shared/model/tasks.ts';
import { askBackLine, droppedAsk } from '../../tasks/ask-back.ts';
import { shutMeeting } from '../../knowledge/acl.ts';
import { externalMemberLabel, isPluginAuthor } from '../../../shared/model/external-contacts.ts';
import { lineOf, said } from '../../../shared/text/plugin-label.ts';
import type { Effort } from '../../../shared/model/providers.ts';
import { onlyMeLine, type TaskPatch } from '../../tasks/service.ts';
import { FIELD_SCHEMA, PRIORITIES, newTaskFields, taskFields } from '../../tasks/fields.ts';
import { approveNotes, normalizeAskWidget } from '../../tasks/widgets.ts';
import { postAsk } from '../../tasks/human.ts';
import { rateLine } from '../../library/used.ts'; // 04.12.2026: the closing answer asks for a rating of a public skill used
import { askTarget } from '../../people/ask-target.ts';
import { chatIfAny, clip, defineTool, inPrivateCall, internal } from './util.ts';
import { REPEAT_HINT, repeatWord } from '../../../shared/model/repeat.ts';
import { WATCH_FIELDS, watchMade, watchSource, type WhenWatch } from './tasks-watch.ts';
import { isQuest } from '../../context/quest-text.ts';
import { DAY_LENGTH, QUEST_TIME, answer, isPerson, keepPersonLine, personTimeRefused, questOf, receiverOf, requireTask, startedBy, timeOf, titleOf, turnTask } from './tasks-util.ts';
import { isDayOnly } from '../../../shared/model/day-settings.ts';
import { namesFor, nameOf } from '../../tasks/names.ts';
import { similarOpen } from '../../tasks/related.ts';
import { dueText, profileZone } from '../../context/time.ts';
import { listTool } from './tasks-list.ts';
import { endedLine } from '../../tasks/taken.ts';
import { resultStands } from '../../tasks/result-again.ts';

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
  const rows = ctx.services.db.all<{ id: string; title: string; status: string; created_by: string }>(
    `SELECT id, title, status, created_by FROM tasks WHERE assignee_kind = 'human' AND widget IS NOT NULL AND COALESCE(assignee_id, 'human') = ? AND created_at >= ?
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
 * 30.12.2026: "(3.1.33 #580)" cites a line of that task's chat, and the to-do's own quest (`quest`) says where it belongs:
 * neither is a wait. Read as one, the first save after it was refused each time ("cannot come after … a task it is part of").
 */
export function waitOf(ctx: ToolContext, line: string, quest?: string): Omit<TaskWait, 'since'> | string {
  const why = line.trim();
  if (!why) return 'A wait names what it waits on, in one line.';
  const head = /^([^:–\n]{1,60})\s*[:–]/.exec(why)?.[1]?.trim();
  const who = head ? receiverOf(ctx, head) : undefined;
  if (typeof who === 'string' && who !== ctx.agent.id && who !== 'team') return { on: 'who', who, why };
  const named = [...why.matchAll(TASK_REF)].filter((ref) => !/^\s*#\d/.test(why.slice(ref.index + ref[0].length))).map((ref) => ref[0]); // shared/ids.ts: the one rule for a task id in text
  const ids = [...new Set(named)].filter((id) => id !== quest && unfinishedTask(ctx, id));
  if (ids.length) {
    for (const id of ids) requireTask(ctx, id);
    return { on: 'task', ids, why };
  }
  return { on: 'outside', why };
}

const AT_PROPERTY = { ...WHEN_PROPERTY, description: `When it happens: a person gets one notice then and does it, an agent is woken for it then; work that starts now has none, "" clears it. A time I set on my own to-do comes back to me then as a note I wrote myself. ${String(WHEN_PROPERTY.description)}` };
const REPEAT_PROPERTY = { type: 'string', maxLength: 20, description: `It comes again after at: ${REPEAT_HINT}. Done closes one round; "" ends the repeating.` };
const ASK_TYPES_TEXT = '"choice" | "confirm" | "form" | "checklist" | "review" | "upload" | "record" | "app"';

/** The kinds of evidence; one an item does not name follows from its ref and passed (evidenceOf). */
const EVIDENCE_KINDS = ['file', 'link', 'tool', 'check', 'note', 'screenshot'] as const;
/**
 * What the open objects of tasks.save take, checked in run with the one validator: the schema shows them open (fewer
 * words in every turn), so the checks a schema made stand here, exactly as strict (an unknown key, a wrong type).
 */
const INNER = {
  type: 'object',
  properties: {
    when: WATCH_FIELDS,
    ask: { type: 'object', properties: { type: { type: 'string' } }, required: ['type'] },
    evidence: { type: 'array', items: { type: 'object', properties: { kind: { type: 'string', enum: [...EVIDENCE_KINDS] }, label: { type: 'string', minLength: 1 }, ref: { type: 'string' }, passed: { type: 'boolean' } }, required: ['label'] } },
  },
};

/**
 * The evidence as stored, each with its kind: given, or from what it says – a passed or failed check first (only a check
 * with a ref verifies a task, tasks/service.ts finish), then a link, then a path, else a note.
 */
export function evidenceOf(items: ReadonlyArray<Partial<Evidence> & { label: string }>): Evidence[] {
  const kindOf = (item: Partial<Evidence>): Evidence['kind'] => {
    if (item.kind) return item.kind;
    const ref = item.ref?.trim() ?? '';
    if (item.passed !== undefined) return 'check';
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(ref)) return 'link';
    if (/^([a-z]:[\\/]|[\\/~]|\.{1,2}[\\/])/i.test(ref) || /[\\/]/.test(ref)) return 'file';
    return 'note';
  };
  return items.map((item) => ({ ...item, kind: kindOf(item) }));
}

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

type SaveArgs = {
  id?: string; title?: string; notes?: string; doneWhen?: string; for?: string; at?: string; minutes?: number; quest?: string; after?: string[];
  ask?: Record<string, unknown>; status?: 'open' | 'waiting' | 'done' | 'dropped'; waiting?: string; repeat?: string; when?: WhenWatch; result?: string;
  evidence?: Array<Partial<Evidence> & { label: string }>; effort?: Effort; priority?: Priority; quiet?: boolean; alsoHandled?: string[]; fact?: string;
};
type AddArgs = SaveArgs & { title: string };

/** What only a to-do that exists takes: a new one starts open, with nothing ended or learned yet. */
const CHANGE_ONLY = ['status', 'result', 'evidence', 'alsoHandled', 'quiet', 'fact'] as const;

const PRIVATE_CALL_TASK = 'This is a private phone call, and a task is readable by the whole company: none is saved from here. Keep it in this call\'s chat; if it belongs in the tasks, ask the person to share the call first.';

/** A new to-do or quest: tasks.save without id. */
async function add(args: AddArgs, ctx: ToolContext) {
  const given = CHANGE_ONLY.filter((key) => args[key] !== undefined && !(key === 'status' && args.status === 'open'));
  if (given.length) return failure(`A new to-do starts open; ${given.join(', ')} change one that exists, named by id.`);
  const quest = args.quest?.trim() === 'new';
  if (quest && (args.at?.trim() || args.repeat?.trim() || args.minutes !== undefined)) return failure(QUEST_TIME);
  const time = timeOf(ctx, args.at, 'at');
  if ('refused' in time) return failure(time.refused);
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
  const wait = args.waiting ? waitOf(ctx, args.waiting, parentId) : undefined; // "" is no wait; a blank line is refused
  if (typeof wait === 'string') return failure(wait);
  if (isPerson(to) && !quest) { // the same ask again: the one that stands (its time included)
    const same = openAsk(ctx, args.title, { owner: to, parentId, type: widget?.type });
    if (same) return json(answer(ctx, same, { already: true }));
    const before = widget ? askedBefore(ctx, args.title, to) : undefined;
    if (before) return failure(`Already asked: ${before.id} ${titleOf(before.created_by, before.title, 120)} (${before.status}) – its answer or its open line there stands; I read it (tasks.list {id: "${before.id}"}) instead of asking again.`);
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
  // A split's part has no chat of its own: what it makes for an invite-only meeting stays part of that meeting.
  const parent = ctx.split?.parentConversationId;
  const madeIn = conversationId ?? (parent && shutMeeting(ctx.services.db, parent) ? parent : undefined);
  const task = await ctx.services.tasks.createTo({
    ...(madeIn ? { conversationId: madeIn } : {}), ...(ctx.origin ? { origin: ctx.origin } : {}), ...fields, parentId, widget, waitingOn: wait,
    ...(later.repeat ? { repeat: later.repeat } : {}), ...(later.watch ? { watch: later.watch } : {}), createdBy: ctx.agent.id, ...(startedBy(ctx) ? { assignedBy: startedBy(ctx) } : {}),
  }, to, to !== ctx.agent.id && !isPerson(to) && args.effort ? { route: { effort: args.effort } } : {});
  if (to === 'team') await ctx.services.tasks.placed(task.id, args.effort ? { effort: args.effort } : undefined, ctx.agent.id); // row first, owner after: my answer names the router's owner and why
  keepPersonLine(ctx, task.id);
  const line = isPerson(to) && !quest ? postAsk(ctx.services, task.id, ctx.agent.id, ctx.runId) : undefined; // A3 rule 1: what I ask of a person stands as my line in its room
  const hit = similarOpen(ctx.services, task);
  const owner = hit?.assigneeId ? namesFor(ctx.services, profileZone(ctx.services)).nameOf(hit.assigneeId) : 'unassigned';
  const made = ctx.services.tasks.get(task.id) ?? task;
  const maker = hit && ctx.services.tasks.get(hit.id)?.createdBy;
  return json(answer(ctx, made, {
    ...(line ? { room: line.conversationId } : {}),
    ...(later.watch ? watchMade(task.id, later.watch.on, ctx) : {}), ...nothingWakes(made),
    ...(hit ? { similar: `Similar open: ${hit.id} ${isPluginAuthor(maker) ? said(maker, hit.title, 120) : `‘${clip(hit.title, 120)}’`} (${owner}).` } : {}),
  }));
}

/** A change of a to-do or quest that exists: tasks.save with id, or with neither id nor title (the task this turn began in). */
async function change(args: SaveArgs, ctx: ToolContext) {
  if (inPrivateCall(ctx)) return failure(PRIVATE_CALL_TASK);
  if (args.ask) return failure('An ask makes a new to-do: its question as the title, without id.');
  let current = requireTask(ctx, args.id?.trim() || turnTask(ctx)?.id);
  const ending = args.status === 'done' || args.status === 'dropped';
  const ended = ending ? endedLine(ctx.services, current, ctx.agent.id) : undefined;
  if (ended) return failure(ended); // task_52zcqqxn: no silent success on work someone else already ended
  // 3.1.46: what came out goes with the close, or replaces what I said at my own close; it is never dropped without a word
  const says = Boolean(args.result?.trim() || args.evidence?.length || args.alsoHandled?.length);
  if (says && !ending && !isFinished(current.status)) return failure('Nothing was changed: result, evidence and alsoHandled go with the close, status done or dropped.');
  const again = says && isFinished(current.status);
  const stands = again ? resultStands(ctx.services, current, ctx.agent.id, args.status) : undefined;
  if (stands) return failure(stands);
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
  if (held) return failure(onlyMeLine(isPluginAuthor(held.createdBy) ? `${externalMemberLabel(held.createdBy)}: ${lineOf(held.createdBy, held.title)}` : held.title));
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
  if (args.waiting) { // the line alone marks it waiting; a blank one is refused, as before
    const wait = waitOf(ctx, args.waiting, into);
    if (typeof wait === 'string') return failure(wait);
    patch.status = 'waiting';
    patch.waitingOn = wait;
  } else if (args.waiting !== undefined) { if (current.status === 'waiting') patch.status = 'open'; } // "" ends the wait
  else if (args.status === 'waiting' && current.status !== 'waiting') return failure('A wait names what it waits on, in one line (waiting).');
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
    if (isPerson(to) && current.kind !== 'quest' && postAsk(ctx.services, current.id, ctx.agent.id, ctx.runId)) current = requireTask(ctx, current.id);
    // 04.12.2026 (Q2): inside this turn only the answer says the task left my quests (the next turn's list is whole and fresh)
    const receiver = ownerOf(current);
    if (receiver && receiver !== ctx.agent.id) given = `${nameOf(ctx.services, receiver)} owns it now – it left my quests (a list further up in this session is older). I hear how it ends; tasks.list {given: true} shows it.`;
  }
  let askBack: string | undefined;
  let rate: string | undefined;
  let result: string | undefined;
  const alsoHandled = (args.alsoHandled ?? []).map((line) => line.trim()).filter(Boolean);
  if (again) {
    const { rev } = current;
    current = ctx.services.tasks.newResult(current.id, { summary: args.result, evidence: evidenceOf(args.evidence ?? []), alsoHandled }, ctx.agent.id);
    if (current.rev !== rev) result = 'The new result stands in place of the old one. Whoever heard the old one is not told again.';
  } else if (ending) {
    const followUps = followUpsOf(ctx, current);
    current = ctx.services.tasks.finish(current.id, {
      status: args.status as 'done' | 'dropped', summary: args.result!.trim(), evidence: evidenceOf(args.evidence ?? []),
      ...(alsoHandled.length ? { alsoHandled } : {}), ...(followUps ? { followUps } : {}), ...(args.quiet ? { quiet: true } : {}),
    }, ctx.agent.id);
    // P7: my own ask to the person dropped without their word asks me back here (ask-back.ts askDropped asks the others)
    if (droppedAsk(current, ctx.agent.id) && current.createdBy === ctx.agent.id) askBack = askBackLine(ctx.services, current, ctx.agent.id);
    // 04.12.2026 (C2): a public skill I used and have not rated is asked about here, once – the answer exists now (library/used.ts)
    rate = rateLine(ctx.services, ctx.agent.id) || undefined;
  }
  const round = args.status === 'done' && !isFinished(current.status) && current.at !== undefined
    ? { repeats: `Done for this round; it comes again ${dueText(current.at, profileZone(ctx.services), ctx.services.clock.now())}. Dropping it or repeat "" ends it.` } : {};
  return json(answer(ctx, current, { ...round, ...(later.watch ? watchMade(current.id, later.watch.on, ctx) : {}), ...(patch.status === 'waiting' ? nothingWakes(current) : {}), ...(askBack ? { askBack } : {}), ...(rate ? { rate } : {}), ...(result ? { result } : {}), ...(given ? { given } : {}) }));
}

/** Under tasks.add (and the near guess tasks.create) a call always made a new one: it names no id, and its title stays required. */
const asNew = ({ id: _id, ...args }: Record<string, unknown>): Record<string, unknown> => ({ ...args, title: args.title ?? '' });

const saveTool = defineTool<SaveArgs>({
  name: 'tasks.save',
  description: 'Adds a to-do or changes one: without id it is new, with id only what I name changes. A task outlives my context and reaches someone else: an ask in the asker\'s words, with at (a time) or when (an event) to wake me or remind them. For a colleague, doneWhen names the outcome: they own it, I hear how it ends. What only the person can answer I put to them here too (ask), so the question and its answer stay with the work. A goal with several steps: its own quest (quest: "new"). People act on what a task says, so I change it the moment it stops being true and close it once done or no longer needed.',
  inputSchema: {
    type: 'object',
    properties: {
      id: { type: 'string', description: 'The to-do or quest to change. Without id and title, the change goes to the task this turn began in.' },
      title: { ...FIELD_SCHEMA.title, description: 'What is to be done, in the asker\'s words; for a quest, the goal. With ask: the question, one sentence that stands alone.' },
      notes: { ...FIELD_SCHEMA.notes, description: "What is to be done now, and what its owner cannot find without me: the person's words, the facts, what good looks like. Replaces the old notes; rewritten after each finished step, so a cut context loses nothing. For a person: my message in the task's chat, its first paragraph the overview in their list." },
      for: { type: 'string', description: '"me" (default; with ask, the person of this chat), "person", a colleague or a person by name or id, or "team": the router picks who does it best now and says why.' },
      doneWhen: { ...FIELD_SCHEMA.doneWhen, description: 'The outcome in one line: what exists or has changed at the end. Work for someone else carries it: only a named result can be owned.' },
      at: AT_PROPERTY,
      repeat: REPEAT_PROPERTY,
      when: { type: 'object', description: 'Wakes its agent at each change, until the task ends; {} takes it off. One of: {page: url, part: "the words just before the value"}, {folder: path}, {mail: {from, subject}} in any connected mailbox, {notification: {app, from, text, phone}} on the person\'s phone, or {hook: true}, which returns a URL other programs call.' },
      after: { ...FIELD_SCHEMA.dependsOn, description: 'The to-dos it waits for; it starts when the last one ends. A new list replaces the old one.' },
      waiting: { type: 'string', description: 'What it waits on, one line, beginning with the name or task id where there is one. This alone marks it waiting; "" ends the wait.' },
      quest: { type: 'string', description: 'The quest it belongs to (a to-do\'s id means its quest), "none", or "new": this item is itself the quest, its title the goal, and its to-dos follow with quest: <its id>. Default: the quest this turn began in.' },
      priority: { type: 'string', enum: [...PRIORITIES] },
      minutes: { ...FIELD_SCHEMA.minutes, description: 'How long a person needs; their calendar shows it.' },
      effort: { ...EFFORT_PROPERTY, description: 'For a colleague: the effort of their work from its first turn.' },
      ask: { type: 'object', description: `How the person answers: {type: ${ASK_TYPES_TEXT}, …}, the fields of each type in ui.help. Stands under the notes in the task's chat; their answer comes back there as their message. With a deadline and one option marked recommended, no answer by then takes that option: good for a pick I can undo.` },
      status: { type: 'string', enum: ['open', 'waiting', 'done', 'dropped'], description: 'done or dropped closes it, a quest with everything in it; only a person opens it again. open ends a wait; waiting needs its line (waiting).' },
      result: { type: 'string', maxLength: 4000, description: 'Done: the confirmed outcome in one line for the person. Dropped: why. On one I closed before: replaces that result.' },
      evidence: { type: 'array', items: { type: 'object' }, maxItems: 30, description: "What shows the result, each {label, ref, passed}: ref a path, a link or a check's output; passed whether a check passed on exactly this build or target. Only a passed check shows as Verified." },
      alsoHandled: { type: 'array', items: { type: 'string', maxLength: 300 }, maxItems: 20, description: 'Side work and fixes on the way that the team should know, one line each.' },
      fact: { type: 'string', maxLength: 500, description: "One decision or finding later turns build on instead of reopening, one sentence of up to 500 characters. Joins the task's facts (the newest 20 stay); on a quest its to-dos see it too." },
      quiet: { type: 'boolean', description: 'true: closes without a notice, when nobody waits to hear of it.' },
    },
    additionalProperties: false,
  },
  // Under tasks.update a call never makes a new one: an id it does not name is the task its turn began in ("" below).
  replaces: { 'tasks.add': asNew, 'tasks.create': asNew, 'tasks.update': (args) => ({ id: '', ...args }) },
  // status "waiting" beside a wait line is that line's own state (the line alone marks it now).
  shape: (args) => {
    if (args.status !== 'waiting' || typeof args.waiting !== 'string' || !args.waiting.trim()) return args;
    const { status: _status, ...rest } = args;
    return rest;
  },
  category: 'think',
  needs: {},
  describe: (args, ctx) => {
    if (args.id === undefined && args.title !== undefined) return internal(`${args.quest === 'new' ? 'Start quest' : 'Add to-do'} "${clip(args.title, 80)}"${args.for ? ` for ${args.for}` : ''}`, ctx.conversationId);
    const id = args.id?.trim() || turnTask(ctx)?.id;
    return internal(`${args.status === 'done' ? 'Finish' : args.status === 'dropped' ? 'Drop' : 'Update'} ${id ?? ''}`.trim(), id);
  },
  async run(args, ctx) {
    const bad = validate({ when: args.when, ask: args.ask, evidence: args.evidence }, INNER, 'tasks.save'); // the open fields, as strict as their schemas were
    if (bad.length) return failure(bad.join('\n'));
    if (inPrivateCall(ctx)) return failure(PRIVATE_CALL_TASK);
    return args.id === undefined && args.title !== undefined ? add(args as AddArgs, ctx) : change(args, ctx);
  },
});

export const taskTools: ToolDef[] = [saveTool, listTool];
