// Which of the person's appointments were noticed before they start (tasks/due.ts): one mark per appointment and start, so a
// moved one is noticed again. It travels between the person's own PCs (sync kind 'calendar_noticed'): the PC that notices one
// marks it first, and the others then leave it. A connected calendar's entry has another row id on each PC, so the mark goes
// by the calendar's own id.
// Owns: the marks (kv 'calendar-noticed'). Never: decides when or where one is noticed.

import type { RuntimeServices } from '../contracts.ts';
import type { CalendarEvent } from '../../shared/model/calendar.ts';
import { KvRepo } from '../store/kv.ts';

const NS = 'calendar-noticed';
const listeners = new WeakMap<object, Set<(key: string) => void>>();

export const noticeKey = (event: CalendarEvent): string => [event.ownerId, event.externalId ?? event.id, event.startAt].map((part) => encodeURIComponent(part)).join('/');

/** A mark set here (the sync kind sends it); returns the off switch. */
export function onNoticed(db: object, listener: (key: string) => void): () => void {
  let set = listeners.get(db);
  if (!set) listeners.set(db, (set = new Set()));
  set.add(listener);
  return () => { set!.delete(listener); };
}

export class NoticedMarks {
  private readonly db: RuntimeServices['db'];
  private readonly kv: KvRepo;
  constructor(db: RuntimeServices['db']) { this.db = db; this.kv = new KvRepo(db); }

  has(key: string): boolean { return this.kv.has(NS, key); }
  keys(): string[] { return this.kv.list(NS, '').map(({ key }) => key); }
  at(key: string): number | undefined { return this.kv.get<number>(NS, key); }
  /** A mark that arrived. */
  take(key: string, at: number): void { this.kv.set(NS, key, at, at); }
  mark(event: CalendarEvent, now: number): void { this.markKey(noticeKey(event), now); }
  /** A mark for something else noticed once across the person's PCs (calls/start-notice.ts). */
  markKey(key: string, now: number): void {
    this.kv.set(NS, key, now, now);
    for (const listener of listeners.get(this.db) ?? []) listener(key);
  }
}
