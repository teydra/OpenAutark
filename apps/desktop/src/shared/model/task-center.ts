// The person's line (Quests round 20.11.2026, runtime/tasks/quick.ts – the one intake): a task at once. Rebuild tasks P5
// (07.12.2026): no target and not "Only me" – "team", the router places it, unless it carries a time they confirmed (then
// their own, on their calendar); "Only me" – their own to-do, in a quest, at a time they confirmed; a target other than
// 'me' – straight to that agent, manager's branch, team or person of the organisation.
// Joins Methods by module augmentation.
// Owns: the shapes only. Never: behaviour or a second task store.

import type { TaskView } from './tasks.ts';

/**
 * An optional addressee of a quick task: one agent, a manager's branch (`id` = the manager's agent id), a team
 * (`id` = the team name agents carry in Agent.team), one active person of the organisation ('per_…', the owner's
 * quick task only: she owns it – no chat, rebuild tasks P3) or 'me' (`id` = 'human': the person's own to-do).
 */
export type QuickTargetKind = 'agent' | 'branch' | 'team' | 'person' | 'me';
export const QUICK_TARGET_KINDS: readonly QuickTargetKind[] = ['agent', 'branch', 'team', 'person', 'me'];
export interface QuickTaskTarget {
  kind: QuickTargetKind;
  id: string;
}

/**
 * One line of the person's text as runtime/tasks/quick.ts quickCreate takes it (tasks.addLine makes each line through it):
 * a task now – the router's to place, or their own with a time they confirmed or with Settings › day.aiHelps off.
 */
export interface QuickTaskParams {
  text: string;
  /** Files uploaded with files.upload (kept with the task). */
  attachments?: Array<{ fileId: string; name?: string; durationMs?: number }>;
  priority?: 0 | 1 | 2;
  /** The space a chat-free task belongs to. */
  spaceId?: string;
  at?: number;
  /** How long the person needs (with at: its length on the calendar). */
  minutes?: number;
  /** The quest the to-do goes into. */
  quest?: string;
  /** Idempotency key: a retried post returns the task the first one made. */
  clientId?: string;
}

export interface QuickTaskResult {
  task: TaskView;
}

/**
 * The longest line a person sends in one go – the Tasks page's line, the floating to-do button, the Android bubble (its task
 * and its line to a run that holds the phone): the one home of this limit; every door and the phone read it here (the phone
 * keeps no cap of its own and shows a refusal with the words back in its field). 12.12.2026: a 16-minute dictated prompt
 * (about 42,000 characters) is a real use – 8000 cut it.
 */
export const LINE_TEXT_MAX = 100_000;

/**
 * `tasks.addLine` (Einfach-Runde 29.11.2026: one task door): whatever a person sends as a task – the Tasks page's line, the
 * floating to-do button, the Android bubble – as raw text. The runtime runs the line rule (shared/model/task-line.ts): one
 * to-do per non-empty line, a used time phrase leaves the title and gives the time.
 */
export interface AddLineParams {
  /** The raw text, as typed or said (up to LINE_TEXT_MAX characters); each non-empty line becomes a to-do. */
  text: string;
  /** Idempotency key of this send: line n stands under `${clientId}:${n}`, so a retried send makes nothing twice (up to 100 characters). */
  clientId: string;
  /** Files uploaded with files.upload; they go on the first to-do. */
  attachments?: Array<{ fileId: string; name?: string }>;
  quest?: string;
  /** A click into a calendar slot: every line gets this time (and the default length). */
  slotAt?: number;
  /** The time phrase (its lower-cased words, as in the text) the person picked – used even when it is a day alone or one of several. */
  picked?: string;
  /** The time phrases (lower-cased words) the person removed with ×; they are not used on their own. */
  dropped?: string[];
  /** Where the line comes from (see LineFrom); none: typed. */
  from?: LineFrom;
  /**
   * 12.12.2026: write the line as a DRAFT (runtime/tasks/draft.ts) – no router, no wake, no thread; every call with the same
   * clientId updates the one row. `text` null/absent keeps the words, `attachments` are added (a fileId once), `seq` is the
   * writer's text version (an older one is ignored), `pieces` how many audio pieces it holds in all, `open` whether its bubble
   * is open. A write to a line that was sent already changes nothing and answers it. Without `draft`, a call whose clientId
   * names a draft SENDS it: its words, time and files become the line (one wake). One door – the bubble's Send is this call.
   */
  draft?: boolean;
  /**
   * The draft line's task id – what the first draft write answered (`tasks[0].id`). Every later write (words, an audio piece, a
   * shot, `open`) and the Send carry it: the id travels with the synced row, so any linked PC finds the draft, while `clientId`
   * only dedupes the first write (a PC's own key – it never syncs). An unknown id (deleted, or not synced here yet) is no draft:
   * the call goes on by `clientId`, so words are never lost. Must match `clientId`.
   */
  taskId?: string;
  seq?: number;
  pieces?: number;
  open?: boolean;
}

/**
 * Where a line sent to tasks.addLine comes from – every door names itself, the door's rule is the same for all (rebuild
 * tasks P7): 'phone' (the Android bubble) and 'float' (the computer's float bar) give the task that origin; `{ chat }` (the
 * chat's /todo, a chat the caller reads) gives it that chat as origin. None: typed (the Tasks page's line, a calendar slot).
 */
export type LineFrom = LineDevice | { chat: string };
/** The devices' own doors. */
export const LINE_DEVICES = ['phone', 'float'] as const;
export type LineDevice = (typeof LINE_DEVICES)[number];

export interface AddLineResult {
  /** The to-dos that stand, in the order of the lines. */
  tasks: TaskView[];
  /** The titles of the lines that did not stand (the others did; send those again). */
  failed: string[];
}

declare module '../api/methods.ts' {
  interface Methods {
    /** 'todo': the one task door – the raw text, one task per line (each made by runtime/tasks/quick.ts quickCreate), the time phrase rule of the Tasks page's line (runtime/tasks/line.ts). */
    'tasks.addLine': { params: AddLineParams; result: AddLineResult };
  }
}
