// Task model ("simplified Asana"), human to-dos with adaptive widgets, and schedules.
// A task is its own row of one of two kinds (Quests round 20.11.2026): a quest – a goal with an end (doneWhen), owned by an
// agent or a person, holding to-dos – or a to-do – one thing one owner does, in a quest (parentId) or not. One level only:
// a quest never sits in a quest, a to-do never holds to-dos. `at`/`minutes` is the one "when" of a task: a person does it
// then (calendar, ring); an agent's shows on the calendar's AI lane and never wakes anyone by itself. Rebuild tasks P2
// (30.11.2026): a task never lives in a chat – its work happens in its own room (runtime/tasks/thread.ts), where it came from
// is its origin (a chat too: `chat:<id>`); only a to-do made from an ask block points to that message (`messageId`, its chat
// `conversationId`). Four stored states – open, waiting (on whom or what, why, since), done, dropped; "working" is only a
// live run on it (TaskView.running). Rebuild tasks P8 (30.11.2026): a pause is a kind of wait (`on: 'paused'`), the ring is
// stored once (ledger.ringedAt), and a repeat has one form (a ScheduleSpec; daily · weekdays · weekly are presets).
// 04.12.2026 (A3/A4): a to-do made by tasks.add {ask} points to its line in its room too (`messageId`, `conversationId`); a
// task given on keeps the chain of its givers (`ledger.givers`).
// Owns: shapes for tasks, results/evidence, schedules, the pause (pausedWait, isPaused) and the repeat presets (presetOf).
// Never: a second task world – the Tasks page, the PWA and the phone are queries over these rows.

import type { UiBlock } from '../blocks/catalog.ts';
import type { Attachment } from './chat.ts';
import type { Origin } from './origin.ts';
import { HUMAN_ID } from '../ids.ts';

/**
 * Four states a task lives in, and a fifth that is no work yet: 'draft' (12.12.2026) – the line the Android bubble is still
 * writing (tasks.addLine {draft: true}). It is the one hidden state: every read for agents is an allow-list over
 * open/waiting (nothing to add there), and the two reads without a status filter use the one predicate in
 * runtime/tasks/repo.ts (DRAFT_HIDDEN / isDraft). Sending the line (tasks.addLine with the same clientId, no `draft`) turns it
 * into an ordinary line and wakes its owner once; until then it never wakes an agent or the router.
 */
export type TaskStatus = 'open' | 'waiting' | 'done' | 'dropped' | 'draft';

/** A quest holds to-dos (one level); a to-do is one thing one owner does. */
export type TaskKind = 'quest' | 'todo';
export const TASK_KINDS: readonly TaskKind[] = ['quest', 'todo'];

/** 'team': stored, not yet placed – the watcher gives such a row its owner (runtime/tasks/watch.ts place). */
export type AssigneeKind = 'team' | 'agent' | 'human';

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
  /** Set when it was undone (tasks.undo), and by whom. */
  undone?: number;
  undoneBy?: string;
}

/**
 * One checklist item (P5): a stable id, its words, its tick, and – once handed over – who does it and the linked task that
 * ticks it when done (shared/model/task-plan.ts; runtime/tasks/checklist.ts).
 */
export interface ChecklistItem { id: string; text: string; done: boolean; owner?: string; taskId?: string }

/**
 * A 'draft' line's own facts (kept in ledger.draft, so they sync with the row): `clientId` – the bare id the writer sends
 * (tasks.addLine {clientId}), also what the Tasks card sends to turn the draft into a line; `seq` – the writer's newest
 * text version the line holds (an older write is ignored, so a late retry never overwrites newer words); `pieces` – how many
 * audio pieces the writer holds in all (the card says "12/30 audio pieces on the PC" against `files.length`); `open` – the
 * bubble that writes it is open (false: it closed; none: unknown – the card then shows after DRAFT_IDLE_MS without a write).
 */
export interface DraftMeta { clientId: string; seq: number; pieces?: number; open?: boolean }

/** A draft nobody wrote to for this long shows as "Recording interrupted" even when its writer never said it closed (the app was killed). */
export const DRAFT_IDLE_MS = 3 * 60_000;

/** A line in the draft state (the one test; the one hiding rule for agents is runtime/tasks/repo.ts DRAFT_HIDDEN). */
export function isDraft(task: Pick<Task, 'status'>): boolean { return task.status === 'draft'; }

/**
 * Whether the Tasks card "Recording interrupted" shows this line: a draft whose bubble is not open (`open` false), or that no
 * writer touched for DRAFT_IDLE_MS (its app was killed before it could say it closed). A draft whose bubble is open and
 * writing stays out of the page – the bubble is its place.
 */
export function isInterruptedDraft(task: Pick<Task, 'status' | 'ledger' | 'updatedAt'>, now: number): boolean {
  if (task.status !== 'draft') return false;
  const meta = task.ledger.draft;
  return meta?.open !== true || now - task.updatedAt >= DRAFT_IDLE_MS;
}

/** What a task keeps across turns and owners (the ledger column: one JSON container, read as it is by older PCs too). */
export interface TaskLedger {
  draft?: DraftMeta; // a 'draft' line's own facts (tasks/draft.ts): what the phone's bubble last wrote, how many audio pieces it expects, whether it is open
  plan?: string[]; // the steps, "✓ " before a done one (tasks.update plan) – kept in step with checklist for older PCs
  checklist?: ChecklistItem[]; // the same steps with ids, owners and linked tasks (read through task-plan.ts readChecklist)
  item?: { of: string; id: string }; // this task is checklist item `id` of task `of`, handed over (its end ticks it there)
  again?: string; // the finished task this one runs again ("Run again")
  facts?: string[]; // lines learned or decided, kept for whoever works on it next
  movedAt?: number; // its last real move: a status change, a new plan or fact, a give, a finished to-do
  doneCount?: number; // how often the person ticked off a repeating to-do (its author hears only the first)
  askDetail?: string; // a permission ask: the exact step behind "Details" – its title is the plain sentence (shared/text/permission-words.ts)
  askedIn?: string; // a permission ask: the chat or task room it was asked from – the answer arrives there, so answering opens it (ui/tasks/jump.ts)
  askedFor?: string; // a permission ask: the agent's work task that waits for the answer – while this to-do is open, that task says "Waits for you: allow a step" (ui/tasks/asks.ts)
  ringedAt?: number; // rung up to this moment – the one record of the person's ring, synced with the row (tasks/watch.ts): a ring is due when its time is reached and lies after it
  escalated?: { since: number; level: number }; // the stuck escalation told up to this step (1 manager, 2 head) for the standstill since (tasks/stuck-escalation.ts)
  changes?: TaskChange[]; // the last logged changes within 24 hours (the undo's source; runtime/tasks/changes.ts)
  givers?: string[]; // A4 (04.12.2026): who handed it on, oldest first, each once, the last 5 (runtime/tasks/give.ts) – each hears how it ends
  team?: string; // task router (07.12.2026): a 'team' row's team label (the composer's team chip) – its placing picks among that team's agents only
  routed?: { to: string; at: number; why: string; unsure?: true }; // task router (07.12.2026): whom the router gave it to ('human' = the person), its line why and whether it was unsure – the pick a later owner is measured against (runtime/tasks/give.ts); the handoff line in its room shows it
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
  until?: number; // local follow-up instant, independent of the calendar's at
  followedUp?: boolean; // delivery recorded for this deadline
  later?: true; // the person said "Later" on its card: the card rests until `until`, then its owner follows up (P7)
  opens?: true; // a delayed start, not a follow-up: at `until` the task opens by itself and its owner is woken to do it (org/own-face.ts)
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
  at?: number; // the one "when" (epoch ms): a person does it then (calendar, ring); an agent's shows on the AI lane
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
}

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
  plan?: string[];
  checklist?: ChecklistItem[]; // runtime only – the checklist with ids, owners and linked tasks (plan follows from it)
  item?: { of: string; id: string }; // runtime only – the checklist item this task is (runtime/tasks/checklist.ts)
  again?: string; // runtime only – the finished task this one runs again
  waitingOn?: Omit<TaskWait, 'since'>; // runtime only: create directly in a wait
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

/** Whether `who` asked for this task: made it or gave it. An agent passing it on changes its giver, not its asker. */
export function askedBy(task: Pick<Task, 'createdBy' | 'assignedBy'>, who: string): boolean {
  return task.createdBy === who || giverOf(task) === who;
}

/**
 * The words that make a person's to-do repeat (Repeat › Daily · Weekdays · Weekly, a timer block's `repeat`): presets – each
 * writes one ScheduleSpec at the to-do's time (runtime/schedules/when.ts presetSpec, the translator of tasks.remind's words),
 * the one stored form of a repeat (its timer widget's `repeat`; a Done moves its `at` to the spec's next time).
 */
export const TODO_REPEATS = ['daily', 'weekdays', 'weekly'] as const;
export type TodoRepeat = (typeof TODO_REPEATS)[number];

/**
 * The preset a stored repeat is (the menu's tick): a word an older row still holds, or a spec of one clock time every day,
 * Monday to Friday or on one weekday; undefined for any other rule.
 */
export function presetOf(repeat: unknown): TodoRepeat | undefined {
  if (typeof repeat === 'string') return (TODO_REPEATS as readonly string[]).includes(repeat) ? repeat as TodoRepeat : undefined;
  if (!repeat || typeof repeat !== 'object') return undefined;
  const spec = repeat as ScheduleSpec;
  if (spec.times?.length !== 1 || spec.cron !== undefined || spec.everyMs !== undefined || spec.window || spec.until !== undefined || spec.maxRuns !== undefined) return undefined;
  if (!spec.days) return 'daily';
  if (spec.days.join() === '1,2,3,4,5') return 'weekdays';
  return spec.days.length === 1 ? 'weekly' : undefined;
}

/** Every task of the lists once by id, a quest's to-dos (its steps) included; of two copies the newer (rev) wins. */
export function everyTask(...lists: ReadonlyArray<readonly TaskView[]>): Map<string, Task> {
  const byId = new Map<string, Task>();
  const put = (task: Task) => { const known = byId.get(task.id); if (!known || task.rev > known.rev) byId.set(task.id, task); };
  for (const list of lists) for (const task of list) { put(task); for (const step of task.steps ?? []) put(step); }
  return byId;
}

/** The wait a person's Stop leaves (`who` stopped it): nothing runs on the task until they or its owner move it on. */
export function pausedWait(who: string, since: number): TaskWait {
  return { on: 'paused', who, why: 'Paused', since };
}

/** A paused task: a wait on 'paused'. */
export function isPaused(task: Pick<Task, 'status' | 'waitingOn'>): boolean {
  return task.status === 'waiting' && task.waitingOn?.on === 'paused';
}

// ---------------------------------------------------------------- schedules

export type ScheduleKind =
  | 'message' // a visible chat message sent at the given time (as if typed then) – "Send later"
  | 'reminder'; // an agent's own note at a time, once or repeating (taskId: the quest or to-do it is about)

export interface ScheduleSpec {
  at?: number; // one-off epoch ms; with cron / times "not before", with everyMs the interval's anchor
  cron?: string; // 5-field cron (croner syntax)
  everyMs?: number; // fixed interval (>= 60_000)
  times?: string[]; // B-044: clock times each local day ("09:00", "13:30"; 1–24, in `tz`) – several times a day without cron
  tz?: string; // IANA zone; default OS zone
  until?: number;
  maxRuns?: number;
  except?: string[]; // YYYY-MM-DD dates to skip
  days?: number[]; // only fire on these local weekdays (0 Sunday … 6 Saturday, in `tz`)
  window?: { from: string; to: string }; // only fire between HH:MM and HH:MM
  catchUp?: 'once' | 'all' | 'skip'; // what to do with fires missed while the PC was off
  watch?: WatchSource; // 3.4.53: fires when this changes instead of at a time (runtime/watch); until/maxRuns still end it
}

/** 3.4.53: what a watch (a reminder that fires on a change) looks at – exactly one source. */
export type WatchSource =
  | { page: string; part?: string } // a web page; part: words just before the value (e.g. "Preis"), else the whole text
  | { folder: string } // a folder on this PC: a file added or changed (top level)
  | { mail: { from?: string; subject?: string } } // new mail in any connected mailbox, automatic mail included
  | { notification: { phone?: string; app?: string; from?: string; text?: string } } // 3.1.216: a new notification on the person's Autark-app phone (phone: its device id, default every one here); app: words of its app's name or package, from: of its title (the sender), text: of its text
  | { hook: string }; // a URL other programs call: the secret token in its path

export interface ScheduleRun {
  plannedAt: number;
  handledAt: number;
  status: 'wake-queued' | 'sent' | 'missed' | 'skipped' | 'failed';
  reason?: string;
}

export interface Schedule {
  id: string;
  ownerId: string; // 'human' or agent id
  conversationId?: string;
  taskId?: string;
  kind: ScheduleKind;
  title: string; // shown as a small chip ("Look at the signing quest · daily 09:00")
  spec: ScheduleSpec;
  payload: { body?: string; note?: string; mentions?: string[]; priority?: 'normal' | 'important'; silent?: boolean; ultra?: true }; // silent (B-050 K4): a quiet scheduled message; ultra (B-057): Ultra suggested for it
  nextAt?: number;
  lastAt?: number;
  /** Read only: up to three upcoming times, starting with the next armed (or displayed) occurrence. */
  nextRuns?: number[];
  /** Read only: attempts recorded on this PC, newest first. */
  recentRuns?: ScheduleRun[];
  runs: number;
  /** Still runs (neither paused nor ended). Owner 21.11.2026: what no longer runs reaches an agent only when it asks. */
  active: boolean;
  pausedBy?: string; // B-044: who paused it ('human' or an agent id); only the person resumes what the person paused
  createdAt: number;
}

// ---------------------------------------------------------------- mini-app to-dos (addition F01)

/**
 * The widget of a to-do an agent programmed itself (an ```app todo=true fence): it points back at
 * the fence – the message stays the only copy of the app's HTML – and is no catalog block (never
 * validated as an ask block, no "Show as…", no timer). Stored in the to-do's widget column.
 * `Task.widget` is still typed `UiBlock`; read it as a TodoWidget through
 * shared/blocks/app-todo.ts `appWidgetOf`.
 */
export interface AppTodoWidget {
  type: 'app';
  messageId: string; // the agent message that holds the fence
  index: number; // the fence's parse index (the chat's blockIndex)
  title?: string;
  permissions: string[]; // what the app may ask the person for (granted by them, once)
  expand?: boolean;
}

/** What a human to-do's widget column holds: a catalog ask block or a mini-app. */
export type TodoWidget = UiBlock | AppTodoWidget;

// ---------------------------------------------------------------- declined to-dos (addition F06)

/**
 * The answer that declines a to-do ("Can't do this…", todos.decline): exactly these keys. The dropped to-do keeps it as `result.answer`.
 */
export interface DeclineAnswer {
  declined: true;
  reason?: string; // one line, why the person cannot or will not do it
}
