// Repository for `schedules`.
// Owns: row ↔ model mapping and the compare-and-swap "take this occurrence" statement that
// prevents double fires (also across processes sharing the DB). B-044: who paused a schedule
// (Schedule.pausedBy) is kept in the payload column's JSON under `pausedBy` – no column of its own. Due rows and the next due
// time are read for all schedules, only the person's posts or every other (`Which` – the scheduler's settle hold).
// Never: computes times or fires anything.

import { HUMAN_ID } from '../../shared/ids.ts';
import { bool, int, json, toJson, type Db } from '../db/database.ts';
import { nul, opt, optNumber } from '../store/rows.ts';
import type { Schedule, ScheduleRun } from '../../shared/model/tasks.ts';
import { parseScope } from '../../shared/model/scope.ts';
import { currentPrincipal } from '../scope.ts';

type Row = Record<string, unknown>;

/** Which due schedules: all, only the person's posts, or every other (the scheduler holds the person's posts after a start). */
export type Which = 'all' | 'posts' | 'others';
const HISTORY_LIMIT = 30;
const POST = `owner_id = '${HUMAN_ID}' AND kind = 'message'`;
const WHICH: Record<Which, string> = { all: '', posts: ` AND ${POST}`, others: ` AND NOT (${POST})` };

/** The payload column: the payload plus who paused the schedule and who it acts for. */
const payloadColumn = (s: Schedule) => toJson({ ...s.payload, ...(s.pausedBy ? { pausedBy: s.pausedBy } : {}), ...(s.principal ? { principal: s.principal } : {}) });

export function toSchedule(row: Row): Schedule {
  const { pausedBy, principal, ...payload } = json<Schedule['payload'] & { pausedBy?: unknown; principal?: unknown }>(row.payload, {}) ?? {};
  const schedule: Schedule = {
    id: String(row.id), ownerId: String(row.owner_id), kind: String(row.kind) as Schedule['kind'], title: String(row.title),
    spec: json<Schedule['spec']>(row.spec, {}), payload,
    runs: Number(row.runs), active: bool(row.active), createdAt: Number(row.created_at),
  };
  if (typeof pausedBy === 'string' && pausedBy) schedule.pausedBy = pausedBy;
  const scope = parseScope(principal);
  if (scope) schedule.principal = scope;
  const conversationId = opt<string>(row.conversation_id);
  const taskId = opt<string>(row.task_id);
  const nextAt = optNumber(row.next_at);
  const lastAt = optNumber(row.last_at);
  if (conversationId) schedule.conversationId = conversationId;
  if (taskId) schedule.taskId = taskId;
  if (nextAt !== undefined) schedule.nextAt = nextAt;
  if (lastAt !== undefined) schedule.lastAt = lastAt;
  return schedule;
}

export class ScheduleRepo {
  private readonly db: Db;
  constructor(db: Db) { this.db = db; }

  get(id: string): Schedule | undefined {
    const row = this.db.get<Row>('SELECT * FROM schedules WHERE id = ?', [id]);
    return row ? toSchedule(row) : undefined;
  }

  /** A schedule acts for whoever made it (Rebuild A step 0): the principal of the code that stores it. */
  insert(made: Schedule): void {
    const s: Schedule = { ...made, principal: made.principal ?? currentPrincipal() };
    this.db.run(
      `INSERT INTO schedules (id, owner_id, conversation_id, task_id, kind, title, spec, payload, next_at, last_at, runs, active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [s.id, s.ownerId, nul(s.conversationId), nul(s.taskId), s.kind, s.title, toJson(s.spec), payloadColumn(s), nul(s.nextAt),
        nul(s.lastAt), s.runs, int(s.active), s.createdAt],
    );
  }

  save(s: Schedule): void {
    this.db.run(
      'UPDATE schedules SET conversation_id = ?, title = ?, spec = ?, payload = ?, next_at = ?, last_at = ?, runs = ?, active = ? WHERE id = ?',
      [nul(s.conversationId), s.title, toJson(s.spec), payloadColumn(s), nul(s.nextAt), nul(s.lastAt), s.runs, int(s.active), s.id],
    );
  }

  /**
   * Takes the occurrence `expectedNext` of a schedule: moves next_at forward and records the
   * run in ONE conditional UPDATE. Only one caller can win for a given occurrence.
   */
  take(id: string, expectedNext: number, update: { nextAt?: number; lastAt: number; addRuns: number; active: boolean; lease: string }): boolean {
    return this.db.run(
      `UPDATE schedules SET next_at = ?, last_at = ?, runs = runs + ?, active = ?, lease = ?
       WHERE id = ? AND active = 1 AND next_at = ?`,
      [nul(update.nextAt), update.lastAt, update.addRuns, int(update.active), update.lease, id, expectedNext],
    ).changes > 0;
  }

  recentRuns(id: string): ScheduleRun[] {
    return this.db.all<{ planned_at: number; handled_at: number; status: ScheduleRun['status']; reason: string | null }>(
      'SELECT planned_at, handled_at, status, reason FROM schedule_runs WHERE schedule_id = ? ORDER BY id DESC LIMIT ?',
      [id, HISTORY_LIMIT],
    ).map(({ planned_at, handled_at, status, reason }) => ({
      plannedAt: planned_at, handledAt: handled_at, status, ...(reason ? { reason } : {}),
    }));
  }

  recordRuns(id: string, runs: ScheduleRun[]): void {
    if (!runs.length) return;
    this.db.tx(() => {
      for (const run of runs.slice(-HISTORY_LIMIT)) this.db.run(
        'INSERT INTO schedule_runs (schedule_id, planned_at, handled_at, status, reason) VALUES (?, ?, ?, ?, ?)',
        [id, run.plannedAt, run.handledAt, run.status, nul(run.reason)],
      );
      this.db.run(
        'DELETE FROM schedule_runs WHERE schedule_id = ? AND id IN (SELECT id FROM schedule_runs WHERE schedule_id = ? ORDER BY id DESC LIMIT -1 OFFSET ?)',
        [id, id, HISTORY_LIMIT],
      );
    });
  }

  delete(id: string): boolean {
    return this.db.run('DELETE FROM schedules WHERE id = ?', [id]).changes > 0;
  }

  list(filter: { conversationId?: string; ownerId?: string; taskId?: string } = {}): Schedule[] {
    const where: string[] = [];
    const params: string[] = [];
    if (filter.conversationId) { where.push('conversation_id = ?'); params.push(filter.conversationId); }
    if (filter.ownerId) { where.push('owner_id = ?'); params.push(filter.ownerId); }
    if (filter.taskId) { where.push('task_id = ?'); params.push(filter.taskId); }
    return this.db.all<Row>(
      `SELECT * FROM schedules ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY active DESC, COALESCE(next_at, 9e15), created_at`,
      params,
    ).map(toSchedule);
  }

  due(now: number, limit = 100, which: Which = 'all'): Schedule[] {
    return this.db.all<Row>(
      `SELECT * FROM schedules WHERE active = 1 AND next_at IS NOT NULL AND next_at <= ?${WHICH[which]} ORDER BY next_at LIMIT ?`,
      [now, limit],
    ).map(toSchedule);
  }

  nextAt(which: Which = 'all'): number | undefined {
    const row = this.db.get<{ t: number | null }>(`SELECT MIN(next_at) AS t FROM schedules WHERE active = 1 AND next_at IS NOT NULL${WHICH[which]}`);
    return row?.t === null || row?.t === undefined ? undefined : Number(row.t);
  }

  /** 3.4.53: the watches that still run (reminders with spec.watch – they keep no next_at). */
  watches(): Schedule[] {
    return this.db.all<Row>(`SELECT * FROM schedules WHERE active = 1 AND kind = 'reminder' AND json_extract(spec, '$.watch') IS NOT NULL ORDER BY created_at`).map(toSchedule);
  }

  /** 3.4.53: counts one fire of a watch that had `runs` runs – one conditional UPDATE, so a fire is counted once; `active` false ends it. */
  countWatch(id: string, runs: number, at: number, active: boolean): boolean {
    return this.db.run('UPDATE schedules SET runs = runs + 1, last_at = ?, active = ? WHERE id = ? AND active = 1 AND runs = ?', [at, int(active), id, runs]).changes > 0;
  }

  activeCount(ownerId: string): number {
    return Number(this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM schedules WHERE owner_id = ? AND active = 1', [ownerId])?.n ?? 0);
  }
}
