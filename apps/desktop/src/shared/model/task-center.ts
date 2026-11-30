// The person's line (Quests round 20.11.2026, runtime/tasks/quick.ts – the one intake): their own to-do at once, in a
// quest, at a time they confirmed; their assistant sorts it. Bridge until the old composer goes: a target other than
// 'me' hands the line straight to an agent, a manager's branch, a team or a person of the organisation.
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

/** `tasks.quickCreate`: the person's line – their to-do now, sorted by their assistant (target: the bridge, see the header). */
export interface QuickTaskParams {
  text: string;
  /** Files uploaded with files.upload (kept with the task). */
  attachments?: Array<{ fileId: string; name?: string; durationMs?: number }>;
  target?: QuickTaskTarget;
  priority?: 0 | 1 | 2;
  /** The space a chat-free task belongs to. */
  spaceId?: string;
  at?: number;
  /** How long the person needs (with at: its length on the calendar). */
  minutes?: number;
  /** The quest the to-do goes into. */
  quest?: string;
  /** "Only me": the person does it themselves; the AI keeps it in view and never takes it over. */
  private?: boolean;
  /** Idempotency key: a retried post returns the task the first one made. */
  clientId?: string;
}

export interface QuickTaskResult {
  task: TaskView;
  /** The assistant that was woken to sort it, when one was. */
  assistantId?: string;
}

/**
 * `tasks.addLine` (Einfach-Runde 29.11.2026: one task door): whatever a person sends as a task – the Tasks page's line, the
 * floating to-do button, the Android bubble – as raw text. The runtime runs the line rule (shared/model/task-line.ts): one
 * to-do per non-empty line, a used time phrase leaves the title and gives the time.
 */
export interface AddLineParams {
  /** The raw text, as typed or said (up to 8000 characters); each non-empty line becomes a to-do. */
  text: string;
  /** Idempotency key of this send: line n stands under `${clientId}:${n}`, so a retried send makes nothing twice (up to 100 characters). */
  clientId: string;
  /** Files uploaded with files.upload; they go on the first to-do. */
  attachments?: Array<{ fileId: string; name?: string }>;
  quest?: string;
  target?: QuickTaskTarget;
  private?: boolean;
  /** A click into a calendar slot: every line gets this time (and the default length). */
  slotAt?: number;
  /** The time phrase (its lower-cased words, as in the text) the person picked – used even when it is a day alone or one of several. */
  picked?: string;
  /** The time phrases (lower-cased words) the person removed with ×; they are not used on their own. */
  dropped?: string[];
  /** Where the line comes from (see LineFrom); none: typed. */
  from?: LineFrom;
}

/**
 * Where a line sent to tasks.addLine comes from – every door names itself, the door's rule is the same for all (rebuild
 * tasks P7): 'phone' (the Android bubble) and 'float' (the computer's float bar) give the task that origin; `{ chat }` (the
 * chat's /todo, a chat the caller reads) gives it that chat as origin. Rebuild tasks P6: `{ message }` – "New task from this
 * message" in a chat message's menu: the message (one the caller reads) is the one task – its words (the text, when given,
 * instead), its files on it, its chat as the task's origin – and its line stands quoted as the task's first log line; no
 * time phrase is read from it (they meant the day it was written). None: typed (the Tasks page's line, a calendar slot).
 */
export type LineFrom = LineDevice | { chat: string } | { message: string };
/** The devices' own doors. */
export const LINE_DEVICES = ['phone', 'float'] as const;
export type LineDevice = (typeof LINE_DEVICES)[number];

export interface AddLineResult {
  /** The to-dos that stand, in the order of the lines. */
  tasks: TaskView[];
  /** The assistant that was woken to sort them, when one was. */
  assistantId?: string;
  /** The titles of the lines that did not stand (the others did; send those again). */
  failed: string[];
}

declare module '../api/methods.ts' {
  interface Methods {
    /** 'todo': the one task door – the raw text, one to-do per line, the time phrase rule of the Tasks page's line (runtime/tasks/line.ts). */
    'tasks.addLine': { params: AddLineParams; result: AddLineResult };
    /** 'tasks': the person's line (runtime/tasks/quick.ts) – their to-do now, their assistant woken to sort it ("Only me" too, never handed on). */
    'tasks.quickCreate': { params: QuickTaskParams; result: QuickTaskResult };
  }
}
