// Quests as the agent reads them:
// - "## My quests": one line per open quest I own or hold an open to-do in, no cap (title · id · the person's open
//   to-dos with the next · mine · each colleague's count · its next time), then "Other:" my to-dos without a quest (five
//   and a count), then one line counting what I gave away (at most 3 stuck ones); work given to me says " · from <giver>".
// - the quest snapshot (done-when, quest notes and facts, every owner's open to-dos with waits, the newest ended ones,
//   thread lines since my last) – for the turn's work, tasks.list and a task's time or watch (reminderSnapshot);
// - the person's lines a turn starts from (personLinesOf) and "## Related open work" (tasks/related.ts).
// A time is printed only on the person's to-dos: work among agents starts now. An "Only me" to-do reads "only me".
// Owns: those renderings and which work counts as mine. Never: writes a task, caps the quest list, or prints a time on
// agent work.

import type { RuntimeServices } from '../contracts.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import type { Message } from '../../shared/model/chat.ts';
import { isPersonId } from '../../shared/model/people.ts';
import { giverOf, isFinished, isPaused, type Task, type TaskView, ownerOf } from '../../shared/model/tasks.ts';
import { stuckOf, type Stuck } from '../../shared/model/task-stuck.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { repeatText } from '../../shared/model/repeat.ts';
import { moonwalk } from '../calls/spoken-words.ts';
import { namesFor, waitWords, type NoteNames } from '../tasks/names.ts';
import { relatedWork } from '../tasks/related.ts';
import { partIn, staysHere } from './stay-words.ts';
import { dayName, dueText, todoWhen } from './time.ts';
import { workTogether } from './work-together.ts';
import { taskAge, renderTask } from './task-text.ts';
import { said, saidTitle, wordsOf } from '../../shared/text/plugin-label.ts';
import { isPluginAuthor } from '../../shared/model/external-contacts.ts';

export type QuestDeps = Pick<RuntimeServices, 'tasks' | 'clock' | 'org' | 'settings'> & Partial<Pick<RuntimeServices, 'chats' | 'people' | 'db' | 'splits'>>;

/** "Other:" shows this many to-dos, then a count. */
const OTHER_MAX = 5;
const ENDED_MAX = 5; // ended to-dos a turn's snapshot shows, newest
/** Thread lines a snapshot shows at most (the newest). */
const THREAD_MAX = 8;
/** Lines read from each thread for a snapshot. */
const THREAD_READ = 50;

/** A quest – also an older top-level row that holds to-dos. */
export const isQuest = (task: Pick<TaskView, 'kind' | 'steps'>): boolean => task.kind === 'quest' || (task.steps?.length ?? 0) > 0;

/**
 * My open work: the quests I own or hold an open to-do in (open ones, oldest first), and my lone to-dos. A4 (04.12.2026,
 * one owner): work I gave away is no longer mine here – the closing line of "## My quests" counts it (givenAway).
 */
function myWork(s: QuestDeps, agentId: string): { quests: TaskView[]; other: TaskView[] } {
  const ids = new Set<string>();
  const other: TaskView[] = [];
  for (const task of s.tasks.openFor(agentId)) {
    if (isQuest(task)) ids.add(task.id);
    else if (task.parentId) ids.add(task.parentId);
    else if (!other.some((item) => item.id === task.id)) other.push(task);
  }
  const quests = [...ids].map((id) => s.tasks.get(id)).filter((quest): quest is TaskView => !!quest && !isFinished(quest.status))
    .sort((a, b) => b.priority - a.priority || a.createdAt - b.createdAt);
  return { quests, other };
}

/**
 * The unfinished work I gave that someone else owns (TaskFilter.givenBy) and that left my quests – what tasks.list
 * {given: true} shows. A part I gave inside a quest of mine (or a quest I gave that I still hold a to-do in) stays in
 * that quest's line, so it is not counted twice. `mine`: the ids of my quests when the caller has them (myWork).
 */
export function givenWork(s: QuestDeps, agentId: string, mine?: ReadonlySet<string>): TaskView[] {
  const quests = mine ?? new Set(myWork(s, agentId).quests.map((quest) => quest.id));
  return s.tasks.list({ givenBy: agentId, includeSteps: true, limit: GIVEN_READ }).filter((task) => !quests.has(task.id) && !(task.parentId && quests.has(task.parentId)));
}

/** Given work stuck the longest that the closing line names: at most this many. */
const STUCK_SHOWN = 3;
/** Given work read for the closing line. */
const GIVEN_READ = 500;

/**
 * The closing line of "## My quests" for a giver (A4): "Given away: 4 open (tasks.list {given: true})." and at most
 * STUCK_SHOWN of them that are stuck (shared/model/task-stuck.ts, the one rule), the longest first –
 * `<id> "<title>" – Lea, stuck since Tue 13 Oct`. Nothing else of given work costs tokens; none when I gave nothing.
 */
function givenAway(s: QuestDeps, agentId: string, names: NoteNames, now: number, mine?: ReadonlySet<string>): string[] {
  const given = givenWork(s, agentId, mine);
  if (!given.length) return [];
  const stuck = given.map((task) => ({ task, stuck: stuckOf(task, now) })).filter((item): item is { task: TaskView; stuck: Stuck } => item.stuck !== null)
    .sort((a, b) => a.stuck.since - b.stuck.since).slice(0, STUCK_SHOWN);
  return [
    `Given away: ${given.length}${given.length >= GIVEN_READ ? '+' : ''} open (tasks.list {given: true}).`,
    ...stuck.map(({ task, stuck: item }) => `- ${task.id} ${saidTitle(task.createdBy, task.title, 80)} – ${names.nameOf(ownerOf(task))}, stuck since ${dayName(item.since, names.zone, now)}`),
  ];
}

/** " · from <giver>" on work given to me (A4: the receiver knows it is its job now, and whose); '' for work I made myself. */
function fromWords(task: Pick<Task, 'createdBy' | 'assignedBy'>, me: string, names: NoteNames): string {
  const giver = giverOf(task);
  return giver === me || giver === SYSTEM_ID ? '' : ` · from ${names.nameOf(giver)}`;
}

/** The next time that wakes an agent about a quest: whose to-do it is and when. */
export interface NextNote { at: number; ownerId: string }

/** The earliest time ahead of an unfinished agent task among `ids` (a quest and its to-dos); undefined when none. */
export function nextNoteOn(s: Pick<RuntimeServices, 'tasks' | 'clock'>, ids: readonly string[]): NextNote | undefined {
  const now = s.clock.now();
  let next: NextNote | undefined;
  for (const id of new Set(ids)) {
    const task = s.tasks.get(id);
    if (!task || isFinished(task.status) || isPaused(task) || task.assigneeKind !== 'agent' || task.at === undefined || task.at <= now) continue;
    if (!next || task.at < next.at) next = { at: task.at, ownerId: ownerOf(task) };
  }
  return next;
}

/** The ids a quest's next time may be on: the quest and every to-do in it. */
export const noteIdsOf = (quest: Pick<TaskView, 'id' | 'steps'>): string[] => [quest.id, ...(quest.steps ?? []).map((todo) => todo.id)];

/** "next time Fri 27 Nov 15:14" – "(Mika's)" after it when it is another's; '' when nothing is scheduled. */
export function nextNoteWords(note: NextNote | undefined, me: string, names: NoteNames, now: number): string {
  if (!note) return '';
  return `next time ${dueText(note.at, names.zone, now)}${note.ownerId === me ? '' : ` (${names.nameOf(note.ownerId)}'s)`}`;
}

/** The open to-do the person does next: the earliest time, else the oldest – "title, Tue 24 Nov 11:00". */
function nextOfPerson(open: Task[], zone: string, now: number): string {
  const next = [...open].sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity) || a.createdAt - b.createdAt)[0];
  return `${said(next.createdBy, next.title, 60)}${next.at !== undefined ? `, ${todoWhen({ at: next.at, minutes: next.minutes }, zone, now)}` : ''}`;
}

/** One quest as a line of "## My quests" (see the header). */
export function questLine(quest: TaskView, me: string, names: NoteNames, now: number, nextNote?: NextNote, showAge = true): string {
  const open = quest.steps.filter((todo) => !isFinished(todo.status));
  const parts = [said(quest.createdBy, quest.title, 100), quest.id];
  const owner = ownerOf(quest);
  if (owner !== me) parts.push(`${names.nameOf(owner)}'s`);
  else { const from = fromWords(quest, me, names); if (from) parts.push(from.slice(3)); } // a quest given to me says from whom (A4)
  const person = quest.steps.filter((todo) => ownerOf(todo) === HUMAN_ID);
  const personOpen = open.filter((todo) => ownerOf(todo) === HUMAN_ID);
  if (personOpen.length) parts.push(`person: ${personOpen.length} open (next: ${nextOfPerson(personOpen, names.zone, now)})`);
  else if (person.length) parts.push(`person: all ${person.length} done`);
  const mine = open.filter((todo) => ownerOf(todo) === me);
  if (mine.length) {
    const waits = mine.filter((todo) => todo.status === 'waiting').sort((a, b) => (a.waitingOn?.since ?? 0) - (b.waitingOn?.since ?? 0));
    const oldest = waits[0];
    parts.push(`me: ${mine.length}${oldest ? ` (${waits.length} wait${waits.length === 1 ? 's' : ''}, on ${waitWords(oldest, names)} since ${dayName(oldest.waitingOn?.since ?? oldest.createdAt, names.zone, now)})` : ''}`);
  }
  const others = new Map<string, number>();
  for (const todo of open) { const who = ownerOf(todo); if (who !== me && who !== HUMAN_ID) others.set(who, (others.get(who) ?? 0) + 1); }
  if (others.size) parts.push([...others].map(([who, count]) => `${names.nameOf(who)} ${count}`).join(', '));
  if (!open.length) parts.push('no open to-dos');
  if (nextNote) parts.push(nextNoteWords(nextNote, me, names, now));
  if (showAge) parts.push(taskAge(quest, names.zone, now));
  return `- ${parts.join(' · ')}`;
}

/**
 * A to-do's state in a few words: a person's time, a wait with since when, "after …", else since when it stands open –
 * "only me, …" first on an open "Only me" one (the person does it; I help around it).
 */
export function todoState(todo: Task, names: NoteNames, now: number): string {
  if (todo.status === 'done' || todo.status === 'dropped') return todo.status;
  return todo.private ? `only me, ${openState(todo, names, now)}` : openState(todo, names, now);
}

function openState(todo: Task, names: NoteNames, now: number): string {
  if (isPaused(todo)) return `paused by ${names.nameOf(todo.waitingOn?.who ?? HUMAN_ID)}`;
  const wait = todo.status === 'waiting' ? todo.waitingOn : undefined;
  if (wait?.on === 'task') return `after ${(wait.ids ?? []).join(', ') || 'another to-do'}`;
  if (wait) return `waits on ${waitWords(todo, names)} since ${dayName(wait.since, names.zone, now)}: ${excerpt(wait.why, 100)}`;
  const person = todo.assigneeKind !== 'agent';
  if (todo.at !== undefined && (person || todo.at > now)) return `at ${todoWhen({ at: todo.at, minutes: todo.minutes }, names.zone, now)}${todo.ledger.repeat ? ` (${repeatText(todo.ledger.repeat)})` : ''}`;
  return `open since ${dayName(todo.createdAt, names.zone, now)}`;
}

/** "## My quests" (see the header). */
export function myQuestsSection(s: QuestDeps, agentId: string, zone: string, showAge = false, full = false): string {
  const now = s.clock.now();
  const names = namesFor(s, zone);
  const { quests, other } = myWork(s, agentId);
  const lines = quests.map((quest) => questLine(quest, agentId, names, now, nextNoteOn(s, noteIdsOf(quest)), showAge));
  if (other.length) {
    lines.push('Other:');
    for (const task of other.slice(0, OTHER_MAX)) {
      lines.push(`- ${task.id} · ${todoState(task, names, now)} · ${said(task.createdBy, task.title, 100)}${fromWords(task, agentId, names)}${showAge ? ` · ${taskAge(task, zone, now)}` : ''}`);
    }
    if (other.length > OTHER_MAX) lines.push(`(+${other.length - OTHER_MAX} more – tasks.list)`);
  }
  if (full) lines.push(...workTogether(quests, other, agentId, now));
  const given = givenAway(s, agentId, names, now, new Set(quests.map((quest) => quest.id)));
  return ['## My quests', ...(lines.length ? lines : ['Nothing open of mine.']), ...given].join('\n');
}

/**
 * The thread lines of `ids` since my last line or my read mark there (not mine, no event line), the newest THREAD_MAX – each
 * on the task it is about (a part's line in its quest's room names the part, P4; a part's thread from before is read too).
 * A quiet line counts: progress in a task's room is quiet for the person (P5, agents/chat-out.ts), never hidden from its agents.
 */
function threadSince(s: QuestDeps, ids: readonly string[], about: ReadonlyMap<string, Pick<Task, 'title' | 'createdBy'>>, readerId: string, names: NoteNames, now: number): string[] {
  if (!s.chats) return [];
  const found: Message[] = [];
  for (const id of ids) {
    try {
      if (!s.chats.get(id)) continue;
      const member = s.chats.members(id).find((item) => item.memberId === readerId && !item.leftAt);
      const recent = s.chats.messages(id, { limit: THREAD_READ });
      const from = Math.max(member?.readSeq ?? 0, ...recent.filter((line) => line.authorId === readerId).map((line) => line.seq));
      found.push(...recent.filter((line) => line.seq > from && line.kind !== 'status' && line.state !== 'streaming' && line.authorId !== readerId));
    } catch { /* a thread that cannot be read adds nothing */ }
  }
  const on = (line: Message) => (line.taskId && about.has(line.taskId) ? line.taskId : line.conversationId);
  const lines = found.sort((a, b) => a.createdAt - b.createdAt).map((line) =>
    `  - ${dueText(line.createdAt, names.zone, now)} · ${names.nameOf(line.authorId)} on ${saidTitle(about.get(on(line))?.createdBy, about.get(on(line))?.title ?? '', 60)} (${on(line)}): ${excerpt(wordsOf(line.authorId, line.body), 300)}`);
  return lines.length > THREAD_MAX ? [`  (+${lines.length - THREAD_MAX} earlier)`, ...lines.slice(-THREAD_MAX)] : lines;
}

/** "Thread since my last line: …" and those lines; of a thread where a part of the reader stays, the part's name in their place. */
function threadNews(s: QuestDeps, ids: readonly string[], about: ReadonlyMap<string, Pick<Task, 'title' | 'createdBy'>>, readerId: string, names: NoteNames, now: number): string[] {
  const held = ids.flatMap((id) => partIn(s, readerId, id) ?? []);
  const news = threadSince(s, ids.filter((id) => !held.some((part) => part.stay.conversationId === id)), about, readerId, names, now);
  const said = held.length ? `${held.map((part) => staysHere(part.split.title)).join(', ')}.` : news.length ? '' : 'nothing new.';
  return [`Thread since my last line: ${said}`.trimEnd(), ...news];
}

/**
 * The quest as it stands now (a to-do in a quest: its quest; a lone to-do: itself): done-when, every owner's open to-dos
 * with their state, the person's done ones counted, and the thread lines since my last line there.
 */
export function questSnapshot(s: QuestDeps, task: TaskView, readerId: string, zone: string, showAge = false): string[] {
  const now = s.clock.now();
  const names = namesFor(s, zone);
  const quest = isQuest(task) ? task : task.parentId ? s.tasks.get(task.parentId) ?? task : task;
  const owner = ownerOf(quest);
  const head = `${said(quest.createdBy, quest.title, 120)} · ${quest.id}${owner === readerId ? '' : ` · ${names.nameOf(owner)}'s`}`;
  if (!isQuest(quest)) {
    return [`${head} · ${todoState(quest, names, now)}`, ...threadNews(s, [quest.id], new Map([[quest.id, quest]]), readerId, names, now)];
  }
  const lines = [`${head} – done when ${said(quest.createdBy, quest.doneWhen?.trim().replace(/\.+$/, '') || '') || 'not set yet'}.`]; // "…abgegeben." ends once (real run 20.11.)
  if (quest.id !== task.id) { // a to-do's turn keeps its quest's words and decisions (round 15)
    if (quest.notes?.trim()) lines.push(`Quest notes${isPluginAuthor(quest.createdBy) ? `, words of ${names.nameOf(quest.createdBy)}` : ''}: ${excerpt(wordsOf(quest.createdBy, quest.notes.trim()), 300)}`);
    const facts = (quest.ledger.facts ?? []).slice(-5);
    if (facts.length) lines.push('Quest facts:', ...facts.map((fact) => `  - ${excerpt(fact, 200)}`));
  }
  const todos = quest.steps;
  const byOwner = new Map<string, Task[]>();
  for (const todo of todos) if (!isFinished(todo.status)) byOwner.set(ownerOf(todo), [...(byOwner.get(ownerOf(todo)) ?? []), todo]);
  const todoLine = (todo: Task) => `  - ${saidTitle(todo.createdBy, todo.title, 100)} · ${todo.id} · ${todoState(todo, names, now)}${showAge ? ` · ${taskAge(todo, zone, now)}` : ''}`;
  const personOpen = byOwner.get(HUMAN_ID) ?? [];
  lines.push(`Person: ${personOpen.length} open`, ...personOpen.map(todoLine));
  const mine = byOwner.get(readerId) ?? [];
  lines.push(`Me: ${mine.length ? '' : '–'}`.trimEnd(), ...mine.map(todoLine));
  for (const [who, list] of byOwner) {
    if (who === HUMAN_ID || who === readerId) continue;
    lines.push(`${names.nameOf(who)}${isPersonId(who) ? ' (person)' : ''}:`, ...list.map(todoLine));
  }
  // What already ended, with what came out, so a long-running turn does not redo it (round 15); tasks.list shows all.
  const ended = todos.filter((todo) => isFinished(todo.status)).sort((a, b) => (a.completedAt ?? a.updatedAt) - (b.completedAt ?? b.updatedAt));
  const shown = showAge ? ended : ended.slice(-ENDED_MAX);
  if (ended.length) lines.push(`Ended (${ended.length}${shown.length < ended.length ? `, newest ${shown.length}` : ''}):`, ...shown.map((todo) =>
    `  - ${saidTitle(todo.createdBy, todo.title, 100)} · ${todo.id} · ${names.nameOf(ownerOf(todo))} · ${todo.status} ${dueText(todo.completedAt ?? todo.updatedAt, zone, now)}${todo.result?.summary ? `: ${said(todo.result.plugin, todo.result.summary, 120)}` : ''}`));
  const ids = [quest.id, ...todos.filter((todo) => !isFinished(todo.status)).map((todo) => todo.id)];
  return [...lines, ...threadNews(s, ids, new Map([quest, ...todos].map((item) => [item.id, item])), readerId, names, now)];
}

/** The snapshot's label: a to-do in a quest shows its quest, anything else itself. */
const nowLabel = (task: TaskView): string => (!isQuest(task) && task.parentId ? 'Its quest now:' : 'Now:');

/** "## Current quest" / "## Current to-do": the turn's work whole (task-text.ts) and its quest as it stands now. */
export function currentWorkSection(s: RuntimeServices, taskId: string, readerId: string, zone: string): string {
  const task = s.tasks.get(taskId);
  if (!task) return '';
  const whole = renderTask(s, task, zone, isQuest(task) ? '## Current quest' : '## Current to-do');
  // Only for the active bubble request. A long first line is kept whole in notes (tasks/line-words.ts).
  const bubble = task.origin?.source === 'phone' || task.origin?.source === 'float';
  const hint = bubble && (task.createdBy === HUMAN_ID || isPersonId(task.createdBy)) && moonwalk(task.title.endsWith('…') && task.notes ? task.notes : task.title)
    ? ['When asked to use Moonwalk (also heard as Moonwork), I use browser.moonwalk for a web page, in my PC tab, opening one with browser.open if needed, and phone.moonwalk for an app on the phone. If the request is about Moonwalk itself, I treat it as the subject instead.'] : [];
  return [whole, ...hint, nowLabel(task), ...questSnapshot(s, task, readerId, zone)].join('\n');
}

/**
 * The quest as it stands now under the wake of a task's time or watch (FIXREAL 5, 20.11.2026: a resumed session's live block left out the
 * unchanged "## Current quest", so the note fired without it): part of the note's own text, so the turn has it whatever
 * its live block keeps. Undefined when the task is gone.
 */
export function reminderSnapshot(s: QuestDeps, taskId: string, readerId: string, zone: string): string | undefined {
  const task = s.tasks.get(taskId);
  return task ? [nowLabel(task), ...questSnapshot(s, task, readerId, zone)].join('\n') : undefined;
}

/** The lines this turn takes in its chat (after my read mark there), oldest first. */
export function takenLines(s: Pick<RuntimeServices, 'chats'>, agentId: string, conversationId: string | undefined): Message[] {
  if (!conversationId) return [];
  try {
    const member = s.chats.members(conversationId).find((item) => item.memberId === agentId && !item.leftAt);
    if (!member) return [];
    return s.chats.messages(conversationId, { afterSeq: member.readSeq, limit: 200 });
  } catch { return []; }
}

/** The lines of a person among them – the turn started from them (never a call's recording: a model wrote its words). */
export function personLinesOf(s: Pick<RuntimeServices, 'chats'>, agentId: string, conversationId: string | undefined): Message[] {
  return takenLines(s, agentId, conversationId)
    .filter((line) => line.authorKind === 'human' && line.kind === 'text' && line.state !== 'streaming' && !line.meta.recording && line.body.trim());
}

/** The newest of them – the line the turn started from. */
export function personLineOf(s: Pick<RuntimeServices, 'chats'>, agentId: string, conversationId: string | undefined): Message | undefined {
  return personLinesOf(s, agentId, conversationId).at(-1);
}

/** "## Related open work": the three open quests or lone to-dos of others the person's new line is about (tasks/related.ts). */
export function relatedSection(s: QuestDeps & Pick<RuntimeServices, 'chats' | 'db'>, agentId: string, conversationId: string | undefined, zone: string): string {
  const line = personLineOf(s, agentId, conversationId);
  if (!line) return '';
  const { quests, other } = myWork(s, agentId);
  const mine = new Set([...quests.map((quest) => quest.id), ...other.map((task) => task.id)]);
  const hits = relatedWork(s, line.body, 3, (row) => row.assigneeId === agentId || mine.has(row.id));
  if (!hits.length) return '';
  const names = namesFor(s, zone);
  return ['## Related open work', ...hits.map((hit) => `- ${said(s.tasks.get(hit.id)?.createdBy, hit.title, 100)} · ${hit.id} · ${hit.kind} of ${names.nameOf(ownerOf(hit))}`)].join('\n');
}
