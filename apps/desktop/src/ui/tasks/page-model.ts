// The Tasks page's lists, pure (Quests round 20.11.2026; rebuild tasks P5, plan §2.5, 30.11.2026): the quest column on
// the left (with the person's to-dos first, then the AI's, "Other" for the person's to-dos without a quest) with a colour
// from the quest's id, and the lists by state – one job in one list:
//   Needs you   one card per question that waits on the person (shared/model/waiting-cards.ts) and the person's tasks
//               that need them now – shared/model/todo-later.ts needsYou, the one rule of the badge, this list and the push;
//   Yours       the person's other open tasks (their "Only me" lines that wait for their time): today's first, then Later;
//   Asked by you  what the person gave to someone else, at any level (a to-do inside an agent's quest is its own row), until it
//               is done – done ones stay for the day, their answer ready – or dropped: running first, then what waits on them, then the
//               newest; six rows, "All n" opens the rest (09.12.2026, Stanislaus: "I don't even see them anymore" – his asks
//               drowned in Working). One row per task: it is not shown again under Working, Waiting or Done today;
//   Working     everyone else's open tasks – agents', colleagues', the team's –, one row per job: a top task with the work
//               of its parts (a part's owner running makes its task run), running ones first;
//   Waiting     the same rows while they wait (on someone, a task or outside; Paused is a kind of wait), the longest first –
//               without the team's own setup chores (setupChore);
//   Done today  what finished since the day began: the person's own tasks and everyone else's jobs, in the order done.
// A job a card or a needing part of the person stands for shows under Needs you only (its card or part).
// Owns: these selections and their order. Never: the store, rpc, the DOM or a clock – callers pass the tasks, the time
// and the day's bounds in the person's zone.

import { HUMAN_ID } from '../../shared/ids.ts';
import { ORIGINS } from '../../shared/model/origin.ts';
import { isHumanActor } from '../../shared/model/people.ts';
import { isLater, needsYou, onForYouList } from '../../shared/model/todo-later.ts';
import { askedBy, giverOf, isFinished, type Schedule, type Task } from '../../shared/model/tasks.ts';
import { cardAsks, type WaitingCard } from '../../shared/model/waiting-cards.ts';
import { doneText, momentText } from './when-text.ts';

/** How many quest colours there are (tokens.css --wf-c1 … --wf-c8, the mockup's eight). */
export const HUES = 8;

/** A quest's colour (1…HUES), the same on every device: a hash of its id. */
export function questHue(id: string): number {
  let hash = 2166136261;
  for (let index = 0; index < id.length; index++) hash = Math.imul(hash ^ id.charCodeAt(index), 16777619);
  return ((hash >>> 0) % HUES) + 1;
}

export const isOpen = (task: Pick<Task, 'status'>): boolean => task.status === 'open' || task.status === 'waiting';
/** The person's own (this device's person: no assignee id, or 'human'). */
export const isMine = (task: Pick<Task, 'assigneeKind' | 'assigneeId'>): boolean => task.assigneeKind === 'human' && (!task.assigneeId || task.assigneeId === HUMAN_ID);
/** Who has a task: 'human' for the person, its agent's or colleague's id, 'team' while Autark has not picked one yet. */
export const doerOf = (task: Pick<Task, 'assigneeKind' | 'assigneeId'>): string => (isMine(task) ? HUMAN_ID : task.assigneeKind === 'team' || !task.assigneeId ? 'team' : task.assigneeId);

/** The to-dos of every quest in `index`, by quest id. */
export function childrenOf(index: ReadonlyMap<string, Task>): Map<string, Task[]> {
  const out = new Map<string, Task[]>();
  for (const task of index.values()) {
    if (!task.parentId) continue;
    const list = out.get(task.parentId);
    if (list) list.push(task); else out.set(task.parentId, [task]);
  }
  return out;
}

export interface QuestLine { quest: Task; hue: number; mine: number; open: number }

/** The left column: open quests with the person's open to-dos ("With you"), the rest ("AI only"), and "Other". */
export function questLines(index: ReadonlyMap<string, Task>, children: ReadonlyMap<string, Task[]> = childrenOf(index)): { withYou: QuestLine[]; aiOnly: QuestLine[]; other: number } {
  const withYou: QuestLine[] = [];
  const aiOnly: QuestLine[] = [];
  let other = 0;
  for (const task of index.values()) {
    if (task.kind === 'quest') {
      if (!isOpen(task)) continue;
      const open = (children.get(task.id) ?? []).filter(isOpen);
      const line = { quest: task, hue: questHue(task.id), mine: open.filter(isMine).length, open: open.length };
      (line.mine ? withYou : aiOnly).push(line);
    } else if (isOpen(task) && isMine(task) && !(task.parentId && index.get(task.parentId)?.kind === 'quest')) other++;
  }
  const newest = (a: QuestLine, b: QuestLine) => b.quest.createdAt - a.quest.createdAt || a.quest.id.localeCompare(b.quest.id);
  return { withYou: withYou.sort(newest), aiOnly: aiOnly.sort(newest), other };
}

/** The quests a to-do can move into: the open ones in the quest column's order (with the person's to-dos first). */
export function questChoices(index: ReadonlyMap<string, Task>): Array<Pick<Task, 'id' | 'title'>> {
  const lists = questLines(index);
  return [...lists.withYou, ...lists.aiOnly].map((line) => ({ id: line.quest.id, title: line.quest.title }));
}

/** The person's open to-dos in order: what is due (overdue and today, timed ones by their time, then the rest by age) and Later. */
export function forYou<T extends Task>(todos: readonly T[], now: number, dayEnd: number, otherOnly = false): { now: T[]; later: T[] } {
  const out = { now: [] as T[], later: [] as T[] };
  for (const task of todos) {
    if (!onForYouList(task) || (otherOnly && task.parentId)) continue; // a quest of the person's is a quest, not a to-do (onForYouList)
    (isLater(task, now, dayEnd) ? out.later : out.now).push(task);
  }
  const key = (task: T) => task.at ?? dayEnd - 1;
  const order = (a: T, b: T) => key(a) - key(b) || a.createdAt - b.createdAt;
  out.now.sort(order);
  out.later.sort(order);
  return out;
}

/**
 * A chore an agent gave itself from Autark's own setup (origin "system" – its face and voice) while it waits on something no
 * person was asked for. It is the team's business: a person read it in their Waiting list as their own job (10.12.2026, first
 * setup as an older user). The person's lists leave it out; the agent's own work (?owner=) still shows it.
 */
export function setupChore(task: Task): boolean {
  if (task.assigneeKind !== 'agent' || giverOf(task) !== task.assigneeId || task.origin?.source !== ORIGINS.faceAndVoice.source
    || task.origin.label !== ORIGINS.faceAndVoice.label) return false;
  const wait = task.status === 'waiting' ? task.waitingOn : undefined;
  return wait !== undefined && wait.on !== 'paused' && !(wait.on === 'who' && isHumanActor(wait.who));
}

/**
 * The state line of a finished row. A job the person gave says its answer is there ("Answer ready · 15:58" – a struck-through,
 * faded row read as cancelled), or that it is still being written while the turn runs; every other one "done 15:58".
 */
export function finishedText(row: Pick<WorkRow, 'task' | 'who' | 'running'>, doer: string, now: number, zone?: string): string {
  const { task } = row;
  const at = task.completedAt ?? task.updatedAt;
  const result = task.result;
  const answers = giverOf(task) === HUMAN_ID && !isMine(task) && result !== undefined && result.verification !== 'reported_by_human' && !result.quiet;
  if (!answers) return doneText(at, now, zone);
  return row.running ? `${doer} is writing the answer` : `Answer ready · ${momentText(at, now, zone)}`;
}

/** "Done today" of the person: their own to-dos finished since `dayStart`, in the order they were done. */
export function doneToday<T extends Task>(finished: readonly T[], dayStart: number): T[] {
  return finished
    .filter((task) => task.kind !== 'quest' && task.status === 'done' && isMine(task) && (task.completedAt ?? 0) >= dayStart)
    .sort((a, b) => (a.completedAt ?? 0) - (b.completedAt ?? 0));
}

/** The next active reminder about the task or one of its parts (the agent's own note), if any. */
export function nextNote(schedules: readonly Schedule[], ids: ReadonlySet<string>): Schedule | undefined {
  let best: Schedule | undefined;
  for (const item of schedules) {
    if (item.kind !== 'reminder' || !item.active || !item.taskId || !ids.has(item.taskId) || item.nextAt === undefined) continue;
    if (!best || item.nextAt < (best.nextAt ?? Infinity)) best = item;
  }
  return best;
}

/** A task's progress: its parts done of all (dropped ones left out). */
export function questProgress(todos: readonly Task[]): { done: number; total: number } {
  const counted = todos.filter((task) => task.status !== 'dropped');
  return { done: counted.filter((task) => task.status === 'done').length, total: counted.length };
}

/**
 * One job of someone else on the lists: a top task, who has it (doerOf), whether it or a part runs now (`runPart`: the part
 * whose turn runs while the task's own does not), its parts and the next note its agents left themselves.
 */
export interface WorkRow { task: Task; who: string; running: boolean; runPart?: Task; parts: readonly Task[]; note?: Schedule }

export interface ListsInput {
  index: ReadonlyMap<string, Task>;
  /** The person's own open to-dos (todos.list). */
  todos: readonly Task[];
  /** What finished since `dayStart` (every level). */
  finished: readonly Task[];
  cards: readonly WaitingCard[];
  running: ReadonlySet<string>;
  schedules: readonly Schedule[];
  now: number;
  dayStart: number;
  dayEnd: number;
  /** ?owner=: the others' work of this one only (an agent's, a colleague's, 'team'). */
  owner?: string;
  /** "Other": the person's lists without the parts of a task. */
  otherOnly?: boolean;
  children?: ReadonlyMap<string, Task[]>;
}

export interface PageLists {
  needs: { cards: readonly WaitingCard[]; tasks: Task[]; count: number };
  yours: { now: Task[]; later: Task[] };
  /** What the person gave to someone else (see askedBy): all rows in order; the page shows `ASKED_SHOWN` of them closed. */
  askedByYou: WorkRow[];
  working: WorkRow[];
  waiting: WorkRow[];
  /** In the order done; `row` for someone else's job, none for the person's own task. */
  done: Array<{ task: Task; row?: WorkRow }>;
}

/**
 * The rows "Done today" shows while closed (08.12.2026, Sara's first setup: the first task left the page for the closed
 * fold and its answer took 4 clicks) – of others' work only: one whose turn still runs (its answer comes after "done"),
 * one whose room holds lines the person has not read (`news`, its row's dot), and the open one. The person's own ticked
 * to-dos stay folded.
 */
export function stillShown(done: PageLists['done'], news: (taskId: string) => boolean, selected: string | null): PageLists['done'] {
  return done.filter(({ task, row }) => row !== undefined && (row.running || news(task.id) || task.id === selected));
}

/**
 * "Asked by you": the tasks the person asked for (made or gave – askedBy) that someone else does, also after an agent passed them on, – at any level, a to-do inside an
 * agent's quest as its own row, but never both a quest and its to-do. Unfinished ones, and done ones of today (faded by the
 * row's `done`; a dropped one is gone). Order: running, then waiting on the person, then the unfinished newest first, then
 * the done ones. `cards`: the ids a Needs you card already answers – they show there. ?owner= narrows it like Working.
 */
/** How far up the parents "Asked by you" looks for a given quest above a to-do (quests nest at most a few levels). */
const PARENT_HOPS = 8;

function askedByYou(index: ReadonlyMap<string, Task>, input: ListsInput, makeRow: (task: Task) => WorkRow, cards: ReadonlySet<string>): WorkRow[] {
  const all = new Map<string, Task>(index);
  for (const task of input.finished) if (!all.has(task.id)) all.set(task.id, task);
  const given = (task: Task) =>
    askedBy(task, HUMAN_ID) && !isMine(task) && (isOpen(task) || (task.status === 'done' && (task.completedAt ?? 0) >= input.dayStart));
  const underAsk = (task: Task) => {
    for (let id = task.parentId, hops = 0; id && hops < PARENT_HOPS; hops++) {
      const parent = all.get(id);
      if (!parent) return false;
      if (given(parent)) return true;
      id = parent.parentId;
    }
    return false;
  };
  const rows: WorkRow[] = [];
  for (const task of all.values()) {
    if (!given(task) || underAsk(task) || cards.has(task.id)) continue;
    const row = makeRow(task);
    if (input.owner && row.who !== input.owner && !row.parts.some((part) => doerOf(part) === input.owner)) continue;
    rows.push(row);
  }
  const rank = (row: WorkRow) => (row.task.status === 'done' ? 3 : row.running ? 0 : row.task.waitingOn?.on === 'who' && row.task.waitingOn.who === HUMAN_ID ? 1 : 2);
  return rows.sort((a, b) => rank(a) - rank(b) || b.task.createdAt - a.task.createdAt || a.task.id.localeCompare(b.task.id));
}

/** How many "Asked by you" rows show before the "All n" fold. */
export const ASKED_SHOWN = 6;

/** The rows "Asked by you" shows: the first `ASKED_SHOWN`, or all of them once the fold is open. */
export function askedShown(rows: readonly WorkRow[], open: boolean): WorkRow[] {
  return open ? [...rows] : rows.slice(0, ASKED_SHOWN);
}

/** The page's lists on today (see the header). */
export function pageLists(input: ListsInput): PageLists {
  const { index, now, dayEnd } = input;
  const children = input.children ?? childrenOf(index);
  const hidden = cardAsks(input.cards);
  const own = forYou(input.todos.filter((task) => !hidden.has(task.id)), now, dayEnd, input.otherOnly);
  const needs = own.now.filter((task) => needsYou(task, now, dayEnd));
  const yours = { now: own.now.filter((task) => !needs.includes(task)), later: own.later };
  const topOf = (task: Task) => (task.parentId && index.has(task.parentId) ? task.parentId : task.id);
  const covered = new Set([...input.cards.flatMap((card) => card.taskIds), ...needs.map((task) => task.id)].map((id) => index.get(id)).filter((task): task is Task => Boolean(task)).map(topOf));
  const working: WorkRow[] = [];
  const waiting: WorkRow[] = [];
  const done: PageLists['done'] = doneToday(input.finished, input.dayStart).map((task) => ({ task }));
  const makeRow = (task: Task): WorkRow => {
    const parts = children.get(task.id) ?? [];
    const note = nextNote(input.schedules, new Set([task.id, ...parts.map((part) => part.id)]));
    const runPart = input.running.has(task.id) ? undefined : parts.find((part) => input.running.has(part.id));
    return { task, who: doerOf(task), running: input.running.has(task.id) || Boolean(runPart), ...(runPart ? { runPart } : {}), parts, ...(note ? { note } : {}) };
  };
  const askedBy = askedByYou(index, input, makeRow, new Set([...input.cards.flatMap((card) => card.taskIds), ...needs.map((task) => task.id)]));
  const asked = new Set(askedBy.map((row) => row.task.id));
  for (const task of index.values()) {
    if (topOf(task) !== task.id || asked.has(task.id)) continue; // a part counts for its task; an ask of the person has its own list
    const parts = children.get(task.id) ?? [];
    if (input.owner && doerOf(task) !== input.owner && !parts.some((part) => doerOf(part) === input.owner)) continue;
    const others = parts.filter((part) => !isMine(part) && isOpen(part));
    const row = () => makeRow(task);
    if (isFinished(task.status)) {
      if (task.status === 'done' && (task.completedAt ?? 0) >= input.dayStart && !(isMine(task) && task.kind !== 'quest')) done.push({ task, row: row() });
      continue;
    }
    if (covered.has(task.id) || (isMine(task) && !others.length)) continue; // under Needs you, or the person's own (Yours, the quest column)
    const shown = row();
    const waits = !shown.running && (isMine(task) ? others.every((part) => part.status === 'waiting') : task.status === 'waiting');
    if (waits && !input.owner && setupChore(task)) continue;
    (waits ? waiting : working).push(shown);
  }
  const since = (row: WorkRow) => row.task.waitingOn?.since ?? Math.min(row.task.updatedAt, ...row.parts.map((part) => part.waitingOn?.since ?? Infinity));
  working.sort((a, b) => Number(b.running) - Number(a.running) || b.task.createdAt - a.task.createdAt);
  waiting.sort((a, b) => since(a) - since(b));
  done.sort((a, b) => (a.task.completedAt ?? 0) - (b.task.completedAt ?? 0));
  return { needs: { cards: input.cards, tasks: needs, count: input.cards.filter((card) => !card.later).length + needs.length }, yours, askedByYou: askedBy, working, waiting, done };
}
