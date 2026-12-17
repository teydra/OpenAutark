// A task's own time (`at`) is the one way to do something later. When it comes:
//  - a person's to-do pushes them once (all that fall due together in one notice, notify/due.ts; a timer in its own words; a
//    day without a time at the start of that working day). It rings on one PC (companyHere), and after a start or a sleep it
//    waits SETTLE_MS so that a stamp another PC set arrives first;
//    An ask whose deadline it is takes its recommended option instead (16.12.2026, ring; "Later" never goes past it – human.ts snooze – and before it only reminds);
//  - a person's own appointment (calendar, not all day) joins the same notice SOON_MS before it starts, once per start (kv);
//  - an agent's task wakes its owner on the PC the owner runs on. A repeating task (ledger.repeat) moves to its next time
//    at once; a task that only waited for its time ('outside') opens.
// Either way the row is stamped first (ledger.ringedAt, "handled up to"): never twice, never lost.
// 16.12.2026: a time that passed while the PC slept or Autark was closed, handled LATE_MS or more after it, leaves a fact on the
// task ("Ran 2 h late: the PC was asleep.") – the agent's wake says it too – so a late run is never silent.
// Owns: those three. Never: calls a model or wakes a paused task.

import { excerpt } from '../../shared/text/chat-names.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import { deadlineAnswer } from '../../shared/blocks/catalog.ts';
import { nextRepeat, repeatText } from '../../shared/model/repeat.ts';
import { ringAt } from '../../shared/model/day-settings.ts';
import { isPaused, ownerOf, type Task } from '../../shared/model/tasks.ts';
import type { RuntimeServices } from '../contracts.ts';
import { companyHere, homeElsewhere } from '../devices/sync/home.ts';
import { dayZone, daySettings } from '../day/clock.ts';
import { DueNotices, type DueItem } from '../notify/due.ts';
import type { ClockSource, RuntimeClock } from '../wakes/clock.ts';
import { clockText, dueText } from '../context/time.ts';
import { CalendarRepo } from '../calendar/repo.ts';
import { KvRepo } from '../store/kv.ts';
import type { CalendarEvent } from '../../shared/model/calendar.ts';
import { tell } from './give.ts';
import type { TaskServiceImpl } from './service.ts';

/** How long a ring that came due while this PC was away waits for the sync. */
export const SETTLE_MS = 60_000;
/** A time that is reached but could not be handled is tried again after this. */
const RETRY_MS = 60_000;
/** A time handled this much after it, because the PC was away, ran late (and says so). */
export const LATE_MS = 5 * 60_000;
/** How long before its start a person's appointment is noticed. */
export const SOON_MS = 10 * 60_000;
/** kv: appointment id -> the start it was noticed for (a moved one is noticed again). */
const SOON_NS = 'calendar-soon';

export type DueDeps = Pick<RuntimeServices, 'tasks' | 'wakes' | 'clock' | 'db' | 'bus' | 'org' | 'settings'>
  & Partial<Pick<RuntimeServices, 'log' | 'notifications' | 'people' | 'devices' | 'paths'>>;

export class TaskTimes implements ClockSource {
  private readonly s: DueDeps;
  private readonly notices = new DueNotices();
  private backAt: number | undefined;
  private awayWhy = 'Autark was not running';

  constructor(deps: DueDeps) { this.s = deps; }

  /** Joins the clock: a task written with a time arms it, one already due is handled at once. */
  join(clock: RuntimeClock): void {
    this.backAt = this.s.clock.now(); // what came due while the app was closed waits for the sync
    clock.add(this);
    this.s.bus.on('task.upserted', (task) => {
      if (task.at === undefined) return;
      if (task.at > this.s.clock.now()) clock.arm(); else queueMicrotask(() => clock.tick());
    });
    this.s.bus.on('calendar.upserted', (event) => {
      if (event.kind !== 'event') return;
      if (event.startAt - SOON_MS > this.s.clock.now()) clock.arm(); else queueMicrotask(() => clock.tick());
    });
  }

  private get t(): TaskServiceImpl { return this.s.tasks as unknown as TaskServiceImpl; }

  resumed(now: number): void { this.backAt = now; this.awayWhy = 'the PC was asleep'; }

  /** The fact for a time handled late because this PC was away, as a list of none or one. */
  private late(at: number, now: number): string[] {
    if (this.backAt === undefined || at >= this.backAt || now - at < LATE_MS) return [];
    const minutes = Math.round((now - at) / 60_000);
    return [`Ran ${minutes < 120 ? `${minutes} min` : `${Math.round(minutes / 60)} h`} late: ${this.awayWhy}.`];
  }

  next(now: number): number | undefined {
    const moments: number[] = [];
    const later = this.t.repo.nextTimeAfter(now);
    if (later !== undefined) moments.push(later);
    for (const { task, at } of this.unhandled(now)) {
      const wait = this.settling(task, at, now);
      moments.push(at > now ? at : wait ?? now + RETRY_MS);
    }
    for (const { startAt } of this.coming(now)) moments.push(startAt - SOON_MS > now ? startAt - SOON_MS : now + RETRY_MS);
    return moments.length ? Math.min(...moments) : undefined;
  }

  run(now: number): void {
    const rings: DueItem[] = [];
    for (const { task, at } of this.unhandled(now)) {
      if (at > now || this.settling(task, at, now) !== undefined) continue;
      try {
        if (task.assigneeKind === 'agent') this.wake(task, now);
        else this.ring(task, at, rings);
      } catch (error) {
        this.s.log?.warn('task time not handled – tried again', { taskId: task.id, error: String(error) });
      }
    }
    this.soon(now, rings);
    for (const { who, notice } of this.notices.notices(rings, now)) tell(this.s, who, notice); // one due notice per person
  }

  /** The persons' appointments still ahead and not yet noticed; declined ones never. */
  private coming(now: number): CalendarEvent[] {
    if (!companyHere(this.s)) return [];
    const kv = new KvRepo(this.s.db);
    return new CalendarRepo(this.s.db).personalFrom(now)
      .filter((event) => event.meeting?.response !== 'declined' && kv.get<number>(SOON_NS, event.id) !== event.startAt);
  }

  private soon(now: number, rings: DueItem[]): void {
    for (const event of this.coming(now)) {
      if (event.startAt - SOON_MS > now) continue;
      try {
        new KvRepo(this.s.db).set(SOON_NS, event.id, event.startAt, now); // stamped first, as a to-do is
        rings.push({ who: event.ownerId, lead: 'Soon', title: `${excerpt(event.title ?? 'Appointment', 80)} at ${clockText(event.startAt, dayZone(this.s))}`,
          body: excerpt(event.meeting?.location ?? event.notes ?? '', 160) });
      } catch (error) {
        this.s.log?.warn('appointment not noticed – tried again', { eventId: event.id, error: String(error) });
      }
    }
  }

  /** Tasks handled here whose time is reached (or is today's work start) and not yet handled. */
  private unhandled(now: number): Array<{ task: Task; at: number }> {
    const zone = dayZone(this.s);
    const { workStart } = daySettings(this.s);
    const out: Array<{ task: Task; at: number }> = [];
    for (const task of this.t.repo.dueTimes(now)) {
      // a timer's or a deadline's 00:00 is a clock time, not a day without one
      const at = task.assigneeKind === 'human' && task.widget?.type !== 'timer' && !task.widget?.deadline ? ringAt(task, zone, workStart) : task.at;
      if (at === undefined || (task.ledger.ringedAt ?? 0) >= at || isPaused(task) || task.waitingOn?.on === 'task' || !this.here(task)) continue; // a wait on other tasks holds its time until released
      out.push({ task, at });
    }
    return out;
  }

  private here(task: Task): boolean {
    if (task.assigneeKind !== 'agent') return companyHere(this.s);
    const agent = task.assigneeId ? this.s.org.get(task.assigneeId) : undefined;
    return agent !== undefined && agent.archivedAt === undefined && !homeElsewhere(this.s, agent.id);
  }

  /** When a person's ring that came due while this PC was away may go; undefined: now. */
  private settling(task: Task, at: number, now: number): number | undefined {
    if (task.assigneeKind !== 'human' || this.backAt === undefined) return undefined;
    const end = this.backAt + SETTLE_MS;
    return at < this.backAt && now < end ? end : undefined;
  }

  private ring(task: Task, at: number, rings: DueItem[]): void {
    // 16.12.2026: an ask whose deadline passed unanswered takes its recommended option (catalog.ts deadlineAnswer) – the line
    // in its room says so (tasks/human.ts answer) and its asker is woken as for any answer; the person can still change it.
    const auto = deadlineAnswer(task.widget);
    const deadline = Date.parse(String(task.widget?.deadline));
    if (auto && deadline <= this.s.clock.now()) { this.t.answer({ taskId: task.id, answer: auto, by: SYSTEM_ID }); return; }
    const late = this.late(at, this.s.clock.now());
    this.t.emit(this.t.mutate(task.id, (draft) => {
      draft.ledger = { ...draft.ledger, ringedAt: Math.max(draft.ledger.ringedAt ?? 0, at), ...(late.length ? { facts: [...(draft.ledger.facts ?? []), ...late].slice(-20) } : {}) };
      if (auto) draft.at = deadline; // "Later" reminded before the deadline: that is its time again
    }));
    const item = { who: ownerOf(task)!, title: excerpt(task.title, 80), body: excerpt(task.notes, 160), taskId: task.id };
    if (task.widget?.type === 'timer') tell(this.s, item.who, { kind: 'todo', title: item.title, body: item.body, taskId: task.id });
    else rings.push(item);
  }

  private wake(task: Task, now: number): void {
    const zone = dayZone(this.s);
    const repeat = task.ledger.repeat;
    const from = task.ledger.repeatFrom ?? task.at!;
    const next = repeat ? nextRepeat(repeat, from, Math.max(now, task.at!), zone) : undefined;
    const opens = task.status === 'waiting' && task.waitingOn?.on === 'outside';
    const again = repeat && next !== undefined
      ? ` It repeats ${repeatText(repeat)} (next: ${dueText(next, zone, now)}): I do this round and leave it open; tasks.update {repeat: ""} or dropping it ends it. Nothing new: I post nothing – its history keeps that I ran.` : '';
    const late = this.late(task.at!, now);
    const saved = this.s.db.tx(() => {
      const row = this.t.mutate(task.id, (draft) => {
        draft.ledger = { ...draft.ledger, ringedAt: now, movedAt: now, ...(late.length ? { facts: [...(draft.ledger.facts ?? []), ...late].slice(-20) } : {}) };
        if (next !== undefined) draft.at = next;
        if (repeat && !/^\d+[mh]$/.test(repeat)) draft.ledger.repeatFrom = from; // calendar repeats keep their anchor clock time across a clock change
        if (opens) { draft.status = 'open'; delete draft.waitingOn; }
      });
      tell(this.s, ownerOf(task)!, { reason: 'schedule', taskId: task.id, key: `at:${task.id}`, note: `It is time for "${excerpt(task.title, 80)}" (${task.id}).${late.map((line) => ` ${line}`).join('')}${again}` });
      return row;
    });
    this.t.emit(saved);
  }
}
