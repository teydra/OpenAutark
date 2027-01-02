// Task model ("simplified Asana"), human to-dos with adaptive widgets, and watches.
// A task is its own row of one of two kinds (Quests round 20.11.2026): a quest – a goal with an end (doneWhen), owned by an
// agent or a person, holding to-dos – or a to-do – one thing one owner does, in a quest (parentId) or not. One level only:
// a quest never sits in a quest, a to-do never holds to-dos. `at`/`minutes` is the one "when" of a task: a person does it
// then (calendar, ring); an agent is woken for its own then (tasks/due.ts). Rebuild tasks P2
// (30.11.2026): a task never lives in a chat – its work happens in its own room (runtime/tasks/thread.ts), where it came from
// is its origin (a chat too: `chat:<id>`); only a to-do made from an ask block points to that message (`messageId`, its chat
// `conversationId`). Four stored states – open, waiting (on whom or what, why, since), done, dropped; "working" is only a
// live run on it (TaskView.running). Rebuild tasks P8 (30.11.2026): a pause is a kind of wait (`on: 'paused'`), the ring is
// stored once (ledger.ringedAt), and a repeat is one word (shared/model/repeat.ts).
// 04.12.2026 (A3/A4): a to-do made by tasks.add {ask} points to its line in its room too (`messageId`, `conversationId`); a
// task given on keeps the chain of its givers (`ledger.givers`).
// Owns: shapes for tasks, results/evidence, watches, the pause (pausedWait, isPaused), the drop (dropOf) and the repeat presets (TODO_REPEATS).
// Never: a second task world – the Tasks page, the PWA and the phone are queries over these rows.

import type { UiBlock } from '../blocks/catalog.ts';
import type { Attachment } from './chat.ts';
import type { Origin } from './origin.ts';
import { HUMAN_ID } from '../ids.ts';

export type TaskStatus = 'open' | 'waiting' | 'done' | 'dropped';

/** A quest holds to-dos (one level); a to-do is one thing one owner does. */
export type TaskKind = 'quest' | 'todo';
export const TASK_KINDS: readonly TaskKind[] = ['quest', 'todo'];

/** 'team': stored, not yet placed – this PC gives such a row its owner (runtime/tasks/ownership.ts place). */
export type AssigneeKind = 'team' | 'agent' | 'human';

/** Personal to-dos keep their own conversation (and phone drafts). Agents still work together in the quest. */
export function roomOf(task: Pick<Task, 'id' | 'parentId'> & Partial<Pick<Task, 'assigneeKind'>>): string {
  return task.assigneeKind === 'human' ? task.id : task.parentId ?? task.id;
}

/**
 * Who owns a task, as an id: the one reading. The person is stored without an id (never 'human'); an agent row without
 * one has no owner ('').
 */
export function ownerOf(task: { assigneeKind: AssigneeKind; assigneeId?: string }): string {
  return task.assigneeId ?? (task.assigneeKind === 'agent' ? '' : HUMAN_ID);
}

export type Verification = 'reported_by_human' | 'claimed_by_agent' | 'verified';

export interface Evidence {
  kind: 'file' | 'link' | 'tool' | 'check' | 'note' | 'screenshot';
  label: string;
  ref?: string; // file id, url, run item id …
  passed?: boolean; // a check: whether it passed on exactly this build or target
}

/** The evidence a result's one line links: a failed check first, else a passed one, else the first with something to open. */
export function proofOf(result: { evidence: Evidence[] } | undefined): Evidence | undefined {
  const evidence = result?.evidence ?? [];
  return evidence.find((item) => item.passed === false) ?? evidence.find((item) => item.passed && item.ref) ?? evidence.find((item) => item.ref);
}

/** How a finished task reads: 'Verified' only when something passed for it and nothing failed. */
export function stateWord(task: { status: string; result?: { evidence: Evidence[]; verification: Verification } }): string {
  if (task.status !== 'done') return 'Dropped';
  if (task.result?.evidence.some((item) => item.passed === false)) return 'Check failed';
  return task.result?.verification === 'verified' ? 'Verified' : 'Done';
}

export interface TaskResult {
  summary: string; // what came out – for a dropped task why ("Dropped by Felix: …")
  alsoHandled?: string[]; // side work everyone should know ("Also handled: …")
  evidence: Evidence[];
  followUps?: Array<{ scheduleId?: string; taskId?: string; label: string }>;
  verification: Verification;
  answer?: unknown; // structured answer from a human widget (record/choice/form …)
  /** Why a claimed result is not 'verified' ("Not independently checked: …"), one muted line under the result. */
  verificationNote?: string;
  /** The plugin (its author id) whose words the summary holds; absent for everyone else's result (runtime/tasks/service.ts finish). */
  plugin?: string;
  /** Finished quietly (a quest closing its to-dos, a removed message) – nobody gets a notice. */
  quiet?: true;
}

/** One logged change of a task (runtime/tasks/changes.ts): who changed which of the logged fields, with the values before and after (null = none). */
export interface TaskChange {
  id: string;
  at: number;
  by: string; // the actor's id: 'human', a per_… id, 'system' or an agent id
  kind: 'update' | 'finish' | 'give';
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}

/** A question that stood on a person's to-do before the open one (no block: it had none), and the message that asked it. */
export interface EarlierAsk { block?: UiBlock; messageId?: string }

/** What a task keeps across turns and owners (the ledger column: one JSON container, read as it is by older PCs too). */
export interface TaskLedger {
  facts?: string[]; // lines learned or decided, kept for whoever works on it next
  movedAt?: number; // its last real move: a status change, a new fact, a give, a finished to-do
  doneCount?: number; // how often the person ticked off a repeating to-do (its author hears only the first)
  answeredAt?: number; // when the person last ticked off a repeating to-do: the same tap a moment later is no second round (tasks/human.ts answer)
  askDetail?: string; // a permission ask: the exact step behind "Details" – its title is the plain sentence (shared/text/permission-words.ts)
  askedIn?: string; // a permission ask: the chat or task room it was asked from – the answer arrives there, so answering opens it (ui/tasks/jump.ts)
  askedFor?: string; // a permission ask: the agent's work task that waits for the answer – while this to-do is open, that task says "Waits for you: allow a step" (ui/tasks/asks.ts)
  askedRun?: string; // a permission ask: the run whose step is held – a split part or another turn beside it is not (ui/tasks/waiting.ts holdsRun)
  ringedAt?: number; // handled up to this moment, synced with the row (tasks/due.ts): a person's ring and an agent's wake are due when the task's time is reached and lies after it
  repeat?: string; // the task repeats by this word (shared/model/repeat.ts): an agent's `at` moves on at each wake, a person's at Done
  repeatFrom?: number; // the time a repeating task's next round counts from, when not its `at`: after "Later", and a monthly one's first day
  timeSet?: { by: string; at: number }; // who set its time (`at` or repeat) and when (tasks/create.ts, service.ts update): a time an agent set on its own task wakes it as its own note (tasks/due.ts)
  hidden?: true; // a person's to-do its agent took out of their list while nothing is needed of them (tasks.save shown); its time or a new question shows it again
  earlier?: EarlierAsk[]; // the last questions it had before this one: a late answer to one of them is no answer to the open one (runtime/tasks/earlier-ask.ts)
  watch?: TaskWatch; // wakes the owner at each change of what it watches (runtime/waits/on)
  changes?: TaskChange[]; // the last logged changes within 24 hours (the undo's source; runtime/tasks/changes.ts)
  theirs?: number; // a task a plugin made: when a person first changed, gave, paused, timed or finished it – from then on it is the person's, for good, and the plugin changes it no more (runtime/tasks/changes.ts takeInHand, rpc/plugin-writes.ts)
  givers?: string[]; // A4 (04.12.2026): who handed it on, oldest first, each once, the last 5 (runtime/tasks/give.ts) – each hears how it ends
  team?: string; // task router (07.12.2026): a 'team' row's team label (the composer's team chip) – its placing picks among that team's agents only
  routed?: { to: string; at: number; why: string; unsure?: true }; // task router (07.12.2026): whom the router gave it to ('human' = the person), its line why and whether it was unsure – the pick a later owner is measured against (runtime/tasks/give.ts); the handoff line in its room shows it
  kept?: 'note' | 'file'; // the person's bubble line the router kept instead of giving it (runtime/tasks/keep.ts); opened again it is a task, never offered for keeping a second time
}

/**
 * What a waiting task waits on: a person or agent (`who`), tasks (`ids`), something outside, or its pause – the person's
 * Stop (`paused`, `who` stopped it; rebuild tasks P8: a kind of wait, no magic words) – `why` in one short line.
 */
export interface TaskWait {
  on: 'who' | 'task' | 'outside' | 'paused';
  who?: string; // an agent id, 'human' (the owner) or a colleague's per_… id; on 'paused' who stopped it
  ids?: string[]; // on 'task'
  why: string;
  since: number;
}

export interface Task {
  id: string;
  kind: TaskKind;
  conversationId?: string; // the chat of the message it points to (messageId) – a to-do made from an ask block or an ask's room line; no other task has one
  messageId?: string; // the ask block's message a to-do was made from, or its asker's line in its room (tasks/human.ts); an older row's card no task points to any more
  parentId?: string; // a to-do's quest
  title: string; // the goal, short
  notes: string; // what is to be done now (markdown)
  status: TaskStatus;
  assigneeKind: AssigneeKind;
  assigneeId?: string; // agent id or a colleague's per_… id; absent (or 'human') for the owner
  createdBy: string; // 'human', a per_… id, 'system' or an agent id
  priority: 0 | 1 | 2; // 0 normal, 1 high, 2 urgent
  at?: number; // the one "when" (epoch ms): a person does it then (calendar, ring); an agent is woken for its own then (tasks/due.ts)
  minutes?: number; // how long it takes (its length on the calendar)
  doneWhen?: string; // the outcome in one line (checked once by the verifier, tasks/verification.ts)
  dependsOn?: string[]; // the tasks this one comes after (tasks/depends.ts)
  widget?: UiBlock; // how a person answers (ask block from the catalog)
  waitingOn?: TaskWait;
  result?: TaskResult;
  ledger: TaskLedger;
  sort: number;
  rev: number; // optimistic concurrency counter
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
  /** Who last gave it its owner ("given by"); that giver hears how it ends. */
  assignedBy?: string;
  private?: boolean; // "Only me": the person does it themselves – the AI sees it and helps around it, never takes it over
  spaceId?: string; // its space (a block to-do without one: its chat's – runtime/tasks/space.ts); absent = the company-wide space
  origin?: Origin; // why it exists (runtime-written)
  files?: Attachment[]; // the files it was posted with (a quick task's)
}

/** A task with its to-dos (a quest's), as rendered in chats and on the Tasks page. */
export interface TaskView extends Task {
  steps: Task[]; // a quest's to-dos (none for a to-do)
  progress: { done: number; total: number };
  conversationTitle: string; // the chat of its message as the viewer names it; '' for every task that points to none
  running: boolean; // a turn runs on it right now ("Working")
  /** What its own turns and its split parts' turns used so far (store/run-cost.ts taskSpent); absent: nothing priced yet. */
  spent?: Spent;
}

/** Used so far in USD: `usd` every turn at its price (a plan turn at list price), `charged` the real money of it; `unpriced`: turns without a price are not in it. */
export interface Spent { usd: number; charged: number; unpriced?: boolean }

export interface TaskFilter {
  conversationId?: string;
  kind?: TaskKind;
  status?: TaskStatus[];
  assigneeKind?: AssigneeKind;
  assigneeId?: string;
  spaceId?: string;
  search?: string;
  includeSteps?: boolean;
  limit?: number;
  /** Only tasks finished (done/dropped) at or after this epoch ms. */
  completedSince?: number;
  /** Unfinished tasks this actor gave (assigned_by, else created_by) that someone else owns – "Given by me". */
  givenBy?: string;
  /** Runtime only: tasks whose dedupe key (create's clientId) starts with this – a runtime feature finds its own to-dos by key. */
  clientIdPrefix?: string;
}

export interface CreateTaskInput {
  conversationId?: string; // the chat it was started from: its origin (`chat:<id>`) and space – never where it lives
  origin?: Origin; // why it exists (runtime code only – never taken from an agent's or a person's input)
  spaceId?: string; // runtime only – its space (a quick task's chosen space)
  kind?: TaskKind; // default 'todo'
  title: string;
  notes?: string;
  waitingOn?: Omit<TaskWait, 'since'>; // runtime only: create directly in a wait
  repeat?: string; // a repeat word (shared/model/repeat.ts); needs `at`
  watch?: TaskWatch; // runtime only: what wakes its agent at each change
  assignedBy?: string; // runtime only – the person whose chat line started it: its giver, who reads it and hears its end
  assigneeKind?: AssigneeKind;
  assigneeId?: string;
  at?: number;
  minutes?: number;
  priority?: Task['priority'];
  doneWhen?: string;
  dependsOn?: string[];
  parentId?: string; // the quest a to-do goes into
  widget?: UiBlock;
  clientId?: string;
  files?: Attachment[]; // runtime only – a quick task's stored files (tasks/quick.ts)
  private?: boolean;
}

export const UNFINISHED: readonly TaskStatus[] = ['open', 'waiting'];

export function isFinished(status: TaskStatus): boolean { return status === 'done' || status === 'dropped'; }

/** Who gave the task: the one who last gave it its owner, else its maker ("given by"; the rule of TaskFilter.givenBy). */
export function giverOf(task: Pick<Task, 'createdBy' | 'assignedBy'>): string {
  return task.assignedBy ?? task.createdBy;
}

/** The repeats a chat's timer block offers (shared/model/repeat.ts reads every form). */
export const TODO_REPEATS = ['daily', 'weekdays', 'weekly'] as const;
export type TodoRepeat = (typeof TODO_REPEATS)[number];

/** The wait a person's Stop leaves (`who` stopped it): nothing runs on the task until they or its owner move it on. */
export function pausedWait(who: string, since: number): TaskWait {
  return { on: 'paused', who, why: 'Paused', since };
}

/** A paused task: a wait on 'paused'. */
export function isPaused(task: Pick<Task, 'status' | 'waitingOn'>): boolean {
  return task.status === 'waiting' && task.waitingOn?.on === 'paused';
}

/** The drop a task stands under, told from an earlier or later one by its time; undefined while it is not dropped. */
export function dropOf(task: Pick<Task, 'status' | 'completedAt'> | undefined): number | undefined {
  return task?.status === 'dropped' ? task.completedAt : undefined;
}

// ---------------------------------------------------------------- watches

/** What a watch looks at – exactly one source (runtime/waits/on). */
export type WatchSource =
  | { page: string; part?: string } // a web page; part: words just before the value (e.g. "Preis"), else the whole text
  | { folder: string } // a folder on this PC: a file added or changed (top level)
  | { mail: { from?: string; subject?: string } } // new mail in any connected mailbox, automatic mail included
  | { notification: { phone?: string; app?: string; from?: string; text?: string } } // a new notification on the person's Autark-app phone (phone: its device id, default every one here); app: words of its app's name or package, from: of its title (the sender), text: of its text
  | { hook: string }; // a URL other programs call: the secret token in its path

/** A task that wakes its owner at each change of what it watches (ledger.watch), until it ends; `since` starts a new baseline. */
export interface TaskWatch { on: WatchSource; since: number }

// ---------------------------------------------------------------- mini-app to-dos (addition F01)

/**
 * The widget of a to-do an agent programmed itself (an ```app todo=true fence): it points back at
 * the fence – the message stays the only copy of the app's HTML – and is no catalog block (never
 * validated as an ask block, no "Show as…", no timer). Stored in the to-do's widget column.
 * `Task.widget` is still typed `UiBlock`; shared/blocks/app-todo.ts `appWidgetOf` reads this one from it.
 */
export interface AppTodoWidget {
  type: 'app';
  messageId: string; // the agent message that holds the fence
  index: number; // the fence's parse index (the chat's blockIndex)
  title?: string;
  permissions: string[]; // what the app may ask the person for (granted by them, once)
  expand?: boolean;
}

// ---------------------------------------------------------------- declined to-dos (addition F06)

/**
 * The answer that declines a to-do ("Can't do this…", todos.decline): exactly these keys. The dropped to-do keeps it as `result.answer`.
 */
export interface DeclineAnswer {
  declined: true;
  reason?: string; // one line, why the person cannot or will not do it
}
