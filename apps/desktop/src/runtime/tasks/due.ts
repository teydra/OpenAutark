// A task's own time (`at`) is the one way to do something later. When it comes:
//  - a person's to-do pushes them once (all that fall due together in one notice, notify/due.ts; a timer in its own words; a
//    day without a time at the start of that working day). It rings on one of their PCs (devices/sync/home.ts turnOf), and
//    after a start or a sleep it waits SETTLE_MS so that a stamp another PC set arrives first;
//    An ask whose deadline it is takes its recommended option instead (16.12.2026, ring; "Later" never goes past it – human.ts snooze – and before it only reminds);
//  - a person's own appointment (calendar, not all day) or meeting is noticed SOON_MS before it starts, once per start (calendar/noticed.ts),
//    in a notice of its own that stays until it starts (notify/due.ts) – on every receiver, the phones too;
//  - an agent's task wakes its owner on the PC the owner runs on. A repeating task (ledger.repeat) moves to its next time
//    at once; a task that only waited for its time ('outside') opens. 20.12.2026 (Stanislaus): a time the agent set on its
//    own task comes back as a note it wrote itself – when it wrote it, the note, the time now (wakeNote); no second timer system;
//  - a 'team' row that its maker's PC did not place (it went off, or made it without asking for an owner) is placed in turn.
// Either way the row is stamped first (ledger.ringedAt, "handled up to"): never twice, never lost.
// 16.12.2026: a time that passed while the PC slept or Autark was closed, handled LATE_MS or more after it, leaves a fact on the
// task ("Ran 2 h late: the PC was asleep.") – the agent's wake says it too – so a late run is never silent.
// Owns: those four and the words of an agent's wake. Never: calls a model or wakes a paused task.

import { excerpt } from '../../shared/text/chat-names.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { deadlineAnswer } from '../../shared/blocks/catalog.ts';
import { nextRepeat, repeatText } from '../../shared/model/repeat.ts';
import { ringAt } from '../../shared/model/day-settings.ts';
import { isFinished, isPaused, ownerOf, type Task } from '../../shared/model/tasks.ts';
import type { NotificationInput, RuntimeServices } from '../contracts.ts';
import { fromCompany } from '../devices/sync/own-room.ts';
import { employeeMeetingTurn, homeElsewhere, TURN_MS, turnOf } from '../devices/sync/home.ts';
import { dayZone, daySettings } from '../day/clock.ts';
import { DueNotices, DUE_SHOW_MS, SOON_TAG, type DueItem } from '../notify/due.ts';
import type { ClockSource, RuntimeClock } from '../wakes/clock.ts';
import { clockText, dayKey, dayName, dueText } from '../context/time.ts';
import { NoticedMarks, noticeKey } from '../calendar/noticed.ts';
import { CalendarRepo } from '../calendar/repo.ts';
import { KvRepo } from '../store/kv.ts';
import { meetingRow, timedMeeting, timedMeetings } from '../calendar/meetings.ts';
import type { CalendarEvent } from '../../shared/model/calendar.ts';
import { externalMemberLabel, isPluginAuthor } from '../../shared/model/external-contacts.ts';
import { saidTitle, wordsOf } from '../../shared/text/plugin-label.ts';
import { addFacts } from './changes.ts';
import { ringsStill, tell, type OneNotice } from './tell.ts';
import { noticeTitle } from './names.ts';
import type { TaskServiceImpl } from './service.ts';

/** How long a ring that came due while this PC was away waits for the sync. */
export const SETTLE_MS = 60_000;
/** A time that is reached but could not be handled is tried again after this. */
const RETRY_MS = 60_000;
/** A time handled this much after it, because the PC was away, ran late (and says so). */
export const LATE_MS = 5 * 60_000;
/** How long before its start a person's appointment is noticed. */
export const SOON_MS = 10 * 60_000;

export type DueDeps = Pick<RuntimeServices, 'tasks' | 'wakes' | 'clock' | 'db' | 'bus' | 'org' | 'settings'>
  & Partial<Pick<RuntimeServices, 'log' | 'notifications' | 'people' | 'devices' | 'paths' | 'ownership'>>;

// A mark travels between PCs, but only the PC that sent a reminder replaces it when its time changes.
const OPEN_MEETINGS = 'open-meeting-notices';
type Coming = { event: CalendarEvent; from: number; pcOnly: boolean };
type OpenMeeting = { id: string; who: string; start: number; pcOnly?: boolean };

export class TaskTimes implements ClockSource {
  private readonly s: DueDeps;
  private readonly notices = new DueNotices();
  private backAt: number | undefined;
  private awayWhy = 'Autark was not running';
  /** 'team' rows placed from here, at the revision they had: one whose placing failed waits for a change or the next start. */
  private readonly tried = new Map<string, number>();

  private readonly open = new Map<string, OpenMeeting>();

  constructor(deps: DueDeps) {
    this.s = deps;
    for (const { key, value } of new KvRepo(deps.db).list<OpenMeeting>(OPEN_MEETINGS)) this.open.set(key, value);
  }

  /** Joins the clock: a task written with a time arms it, one already due is handled at once. */
  join(clock: RuntimeClock): void {
    this.backAt = this.s.clock.now(); // what came due while the app was closed waits for the sync
    clock.add(this);
    this.s.bus.on('task.upserted', (task) => {
      if (task.assigneeKind === 'team' && !isFinished(task.status)) { queueMicrotask(() => clock.tick()); return; }
      if (task.at === undefined) return;
      if (task.at > this.s.clock.now()) clock.arm(); else queueMicrotask(() => clock.tick());
    });
    for (const moved of ['agent.upserted', 'device.upserted'] as const) this.s.bus.on(moved, () => clock.arm()); // its times come and go with an agent
    this.s.bus.on('numbers.changed', () => queueMicrotask(() => clock.arm())); // a PC's user in the lists: its row is settled by another listener (devices/sync/service.ts)
    this.s.bus.on('calendar.upserted', (event) => {
      if (event.kind !== 'event') return;
      if (event.startAt - SOON_MS > this.s.clock.now()) clock.arm(); else queueMicrotask(() => clock.tick());
    });
    // whom a meeting reminds can change while its calendar row stays (a company meeting's): the chat says so itself
    const replacing = (id: string) => [...this.open.values()].some((notice) => notice.id === id);
    this.s.bus.on('conversation.removed', ({ id }) => { if (replacing(id)) queueMicrotask(() => clock.tick()); });
    this.s.bus.on('conversation.upserted', (chat) => {
      if (replacing(chat.id)) { queueMicrotask(() => clock.tick()); return; }
      const start = chat.settings.when?.start;
      if (start === undefined || start <= this.s.clock.now()) return;
      if (start - SOON_MS > this.s.clock.now()) clock.arm(); else queueMicrotask(() => clock.tick());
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
    // 23.12.2026: an agent's time counts where the agent runs: a phone in the company would else wake from its sleep for each one
    for (const { kind, ownerId, at } of this.t.repo.nextTimesAfter(now)) if (kind !== 'agent' || this.runsHere(ownerId)) moments.push(at);
    const reached = (from: number) => moments.push(from > now ? from : now + RETRY_MS);
    for (const { at, from } of this.unhandled(now)) reached(at > now ? at : from); // at its time the order of the PCs is read anew
    for (const { event, from } of this.coming(now)) reached(event.startAt - SOON_MS > now ? event.startAt - SOON_MS : from);
    for (const { from } of this.unplaced()) reached(from);
    return moments.length ? Math.min(...moments) : undefined;
  }

  run(now: number): void {
    const rings: DueItem[] = [];
    const told: OneNotice['told'] = new Map();
    for (const { task, at, from } of this.unhandled(now)) {
      if (from > now) continue;
      try {
        if (task.assigneeKind === 'agent') this.wake(task, now);
        else this.ring(task, at, rings, told);
      } catch (error) {
        this.s.log?.warn('task time not handled – tried again', { taskId: task.id, error: String(error) });
      }
    }
    this.soon(now, rings);
    this.replaceMoved(now);
    for (const { who, notice } of this.notices.notices(rings, now)) tell(this.s, who, notice, 'always'); // one due notice per person
    for (const { task, from } of this.unplaced()) {
      if (from > now) continue;
      this.tried.set(task.id, task.rev);
      void this.s.ownership?.place?.(task.id); // it logs what fails
    }
  }

  /** 'team' rows still without an owner, and when this PC places one: the PC that made it goes first, so another one waits a turn more. */
  private unplaced(): Array<{ task: Task; from: number }> {
    if (!this.s.ownership?.place) return [];
    return this.t.repo.list({ status: ['open', 'waiting'], assigneeKind: 'team', includeSteps: true, limit: 500 }).flatMap((task) => {
      const turn = this.tried.get(task.id) === task.rev ? undefined : turnOf(this.s, task.id);
      return turn ? [{ task, from: Math.max(this.settled(), turn.others ? task.updatedAt + (turn.ahead + 1) * TURN_MS : 0) }] : [];
    });
  }

  /** The end of the wait for the sync after a start or a sleep. */
  private settled(): number { return this.backAt === undefined ? 0 : this.backAt + SETTLE_MS; }

  /** When this PC handles a piece that came due at `at`: after the sync if it was away then, and in its turn. Undefined: never. */
  private mine(key: string, at: number, changedAt = 0, order = turnOf): number | undefined {
    const turn = order(this.s, key);
    if (!turn) return undefined;
    const ready = this.backAt !== undefined && at < this.backAt ? Math.max(at, this.settled()) : at;
    return turn.ahead ? Math.max(ready, changedAt) + turn.ahead * TURN_MS : ready;
  }

  /** The persons' appointments and meetings still ahead and not yet noticed; declined ones never. */
  private coming(now: number): Coming[] {
    const marks = new NoticedMarks(this.s.db);
    const coming: Coming[] = [];
    const consider = (event: CalendarEvent, pcOnly: boolean) => {
      if (event.meeting?.response === 'declined' || marks.has(noticeKey(event))) return;
      const at = event.startAt - SOON_MS;
      const from = this.mine(noticeKey(event), at, event.updatedAt, pcOnly ? employeeMeetingTurn : turnOf);
      // Only company reminders have a last-minute fallback. For local copies it would
      // wake all the employee's PCs together, before their sync or their turn.
      if (from !== undefined) coming.push({ event, from: pcOnly ? from : Math.min(from, event.startAt - 60_000), pcOnly });
    };
    for (const event of new CalendarRepo(this.s.db).personalFrom(now)) consider(event, false);
    for (const meeting of timedMeetings(this.s.db, now)) {
      if (meeting.start <= now) continue;
      // The company handles every member's phone. A synced employee copy is for this desktop
      // alone: 'human' is the employee here, and their notice mark travels only to their own PCs.
      const pcOnly = fromCompany(this.s.db, meeting.id);
      for (const person of meeting.persons) if (!pcOnly || person === HUMAN_ID) consider(meetingRow(meeting, person), pcOnly);
    }
    return coming;
  }

  /** A move within the window already replaced the notice in soon(). Otherwise replace it with a short
   *  correction under the same tag. Never repeat a title after someone loses access. */
  private replaceMoved(now: number): void {
    for (const [key, { id, who, start, pcOnly }] of this.open) {
      if (start > now) {
        const meeting = timedMeeting(this.s.db, id);
        if (meeting?.start === start && meeting.persons.includes(who)) continue;
        const notice: NotificationInput = { kind: 'todo', tag: `${SOON_TAG}:${key}`, title: 'Meeting reminder withdrawn',
          body: 'The time or invitation changed.', route: '#/tasks', closeAfterMs: DUE_SHOW_MS };
        if (pcOnly) this.s.notifications?.notify(notice, { pcOnly: true });
        else tell(this.s, who, notice, 'always');
      }
      this.open.delete(key);
      new KvRepo(this.s.db).delete(OPEN_MEETINGS, key);
    }
  }

  private soon(now: number, rings: DueItem[]): void {
    const local: DueItem[] = [];
    for (const { event, from, pcOnly } of this.coming(now)) {
      if (from > now) continue;
      try {
        new NoticedMarks(this.s.db).mark(event, now); // stamped first, as a to-do is
        const key = event.meetingId ? `meeting/${encodeURIComponent(event.ownerId)}/${encodeURIComponent(event.meetingId)}` : noticeKey(event);
        if (event.meetingId) {
          const notice = { id: event.meetingId, who: event.ownerId, start: event.startAt, pcOnly };
          this.open.set(key, notice);
          new KvRepo(this.s.db).set(OPEN_MEETINGS, key, notice, now);
        }
        (pcOnly ? local : rings).push({ who: event.ownerId, lead: 'Soon', title: `${excerpt(event.title ?? 'Appointment', 80)} at ${clockText(event.startAt, dayZone(this.s))}`,
          body: excerpt(event.meeting?.location ?? event.notes ?? '', 160), startsAt: event.startAt, key, ...(event.meetingId ? { meetingId: event.meetingId } : {}) });
      } catch (error) {
        this.s.log?.warn('appointment not noticed – tried again', { eventId: event.id, error: String(error) });
      }
    }
    for (const { notice } of this.notices.notices(local, now)) this.s.notifications?.notify(notice, { pcOnly: true });
  }

  /** Tasks whose time is reached (or is today's work start) and not yet handled, with when this PC does it. */
  private unhandled(now: number): Array<{ task: Task; at: number; from: number }> {
    const zone = dayZone(this.s);
    const { workStart } = daySettings(this.s);
    const out: Array<{ task: Task; at: number; from: number }> = [];
    for (const task of this.t.repo.dueTimes(now)) {
      // a timer's or a deadline's 00:00 is a clock time, not a day without one
      const at = task.assigneeKind === 'human' && task.widget?.type !== 'timer' && !task.widget?.deadline ? ringAt(task, zone, workStart) : task.at;
      if (at === undefined || (task.ledger.ringedAt ?? 0) >= at || isPaused(task) || task.waitingOn?.on === 'task') continue; // a wait on other tasks holds its time until released
      const from = task.assigneeKind === 'agent' ? (this.runsHere(task.assigneeId) ? at : undefined) : this.mine(task.id, at, task.updatedAt);
      if (from !== undefined) out.push({ task, at, from });
    }
    return out;
  }

  private runsHere(agentId: string | null | undefined): boolean {
    const agent = agentId ? this.s.org.get(agentId) : undefined;
    return agent !== undefined && agent.archivedAt === undefined && !homeElsewhere(this.s, agent.id);
  }

  private ring(task: Task, at: number, rings: DueItem[], told: OneNotice['told']): void {
    // 16.12.2026: an ask whose deadline passed unanswered takes its recommended option (catalog.ts deadlineAnswer) – the line
    // in its room says so (tasks/human.ts answer) and its asker is woken as for any answer; the person can still change it.
    const auto = deadlineAnswer(task.widget);
    const deadline = Date.parse(String(task.widget?.deadline));
    if (auto && deadline <= this.s.clock.now()) { this.t.answer({ taskId: task.id, answer: auto, by: SYSTEM_ID }); return; }
    const late = this.late(at, this.s.clock.now());
    this.t.emit(this.t.mutate(task.id, (draft) => {
      draft.ledger = { ...draft.ledger, ringedAt: Math.max(draft.ledger.ringedAt ?? 0, at), hidden: undefined }; // its time shows it in the list again
      addFacts(draft, late);
      if (auto) draft.at = deadline; // "Later" reminded before the deadline: that is its time again
    }));
    const item = { who: ownerOf(task)!, title: noticeTitle(task), body: excerpt(task.notes, 160), taskId: task.id };
    if (task.widget?.type === 'timer') tell(this.s, item.who, { kind: 'todo', title: item.title, body: item.body, taskId: task.id }, task);
    else { const last = ringsStill(this.s, task, { who: item.who, told }); if (last !== undefined) rings.push({ ...item, last }); }
  }

  private wake(task: Task, now: number): void {
    const zone = dayZone(this.s);
    const repeat = task.ledger.repeat;
    const from = task.ledger.repeatFrom ?? task.at!;
    const next = repeat ? nextRepeat(repeat, from, Math.max(now, task.at!), zone) : undefined;
    const opens = task.status === 'waiting' && task.waitingOn?.on === 'outside';
    const again = repeat && next !== undefined
      ? [`It repeats ${repeatText(repeat)} (next: ${dueText(next, zone, now)}): I do this round and leave it open; tasks.save {repeat: ""} or dropping it ends it. Nothing new: I post nothing – its history keeps that I ran.`] : [];
    const late = this.late(task.at!, now);
    const saved = this.s.db.tx(() => {
      const row = this.t.mutate(task.id, (draft) => {
        draft.ledger = { ...draft.ledger, ringedAt: now, movedAt: now };
        addFacts(draft, late);
        if (next !== undefined) draft.at = next;
        if (repeat && !/^\d+[mh]$/.test(repeat)) draft.ledger.repeatFrom = from; // calendar repeats keep their anchor clock time across a clock change
        if (opens) { draft.status = 'open'; delete draft.waitingOn; }
      });
      tell(this.s, ownerOf(task)!, { reason: 'schedule', taskId: task.id, key: `at:${task.id}`, note: wakeNote(task, now, zone, [...late, ...again]) });
      return row;
    });
    this.t.emit(saved);
  }
}

/** How much of a task's notes its owner's own note carries; the whole notes stand in its task section. */
const NOTE_MAX = 400;

/**
 * The words an agent is woken with at its task's time, `tail` after them (ran late, the repeat). A time it set on its own
 * task reads as a note to itself, the way a person finds one – "Yesterday (Sun 20 Dec) at 18:00 I noted for myself:
 * "Check the Apple review" – <its notes>. Now it is Mon 21 Dec 09:00."; a time someone else set: "It is time for …".
 */
export function wakeNote(task: Task, now: number, zone: string, tail: readonly string[] = []): string {
  const set = timeSetOf(task);
  const title = saidTitle(task.createdBy, task.title, 80);
  if (set.by !== ownerOf(task)) return [`It is time for ${title} (${task.id}).`, ...tail].join(' ');
  const words = excerpt(wordsOf(task.createdBy, task.notes), NOTE_MAX);
  const notes = words && isPluginAuthor(task.createdBy) ? `the notes of ${externalMemberLabel(task.createdBy)}: ${words}` : words; // never as mine
  return [`${notedWhen(set.at, now, zone)} I noted for myself: ${sentence(notes ? `${title} – ${notes}` : title)}`, `Now it is ${dueText(now, zone, now)}.`, ...tail].join(' ');
}

/** Who set a task's time and when: its mark (ledger.timeSet); a row from before the mark, its newest logged edit of the time, else its maker. */
export function timeSetOf(task: Pick<Task, 'ledger' | 'createdBy' | 'createdAt'>): { by: string; at: number } {
  if (task.ledger.timeSet) return task.ledger.timeSet;
  const edit = (task.ledger.changes ?? []).findLast((entry) => entry.kind === 'update' && 'at' in entry.after);
  return edit ? { by: edit.by, at: edit.at } : { by: task.createdBy, at: task.createdAt };
}

/** "Today at 18:00", "Yesterday (Sun 20 Dec) at 18:00", else "On Sun 13 Dec at 18:00" – days counted in the person's zone. */
function notedWhen(at: number, now: number, zone: string): string {
  const day = dayKey(at, zone);
  const today = dayKey(now, zone);
  const clock = clockText(at, zone);
  if (day === today) return `Today at ${clock}`;
  const yesterday = new Date(Date.parse(`${today}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10); // calendar days, not 24 hours
  return day === yesterday ? `Yesterday (${dayName(at, zone, now)}) at ${clock}` : `On ${dayName(at, zone, now)} at ${clock}`;
}

/** The text with a full stop, unless it ends in one already. */
const sentence = (text: string): string => (/[.!?…:]["”)]?$/.test(text) ? text : `${text}.`);
