// Migration 118 (rebuild tasks P8, 30.11.2026 – state without quirks):
// - paused is a kind of wait: a row waiting on a person with the old magic words ("Paused by you") gets
//   `waitingOn.on 'paused'` (its `who` and `since` stay; `why` is the plain word "Paused"). A row an older PC still sends in
//   the old form is read as paused all the same (shared/model/tasks.ts isPaused);
// - the ring is stored once, on the row: the PC's own mark "rings sent up to" (kv tasks/ringsTo) becomes each person's
//   to-do's own `ledger.ringedAt` – every unfinished to-do of a person whose time lies at or before that mark counts as
//   rung up to it (MAX with a stamp it already has), and the mark goes. A to-do whose time came after the mark (the PC was
//   down for the update) stays unstamped and rings when the watcher runs – none is lost, none rings twice. A PC without
//   the mark (an employee's, one that never rang) takes now: what came before rang elsewhere or not at all, as before.
//   A day-only to-do of today stamped before its work start still rings then (its ring is that day's work start).
// The repeat of a person's to-do needs the person's zone to become a schedule: it is converted when it is read and stored
// so at its next write (runtime/tasks/timers.ts repeatOf), not here.
// Safe on every database at schema 117: plain UPDATEs on existing columns and one DELETE of the kv mark, each a no-op
// where nothing matches; rows whose JSON is not valid are left alone.
// Owns: those row updates. Never: deletes a task, rings anyone or rewrites a time.
export const sql = `UPDATE tasks SET waiting_on = json_set(waiting_on, '$.on', 'paused', '$.why', 'Paused')
  WHERE status = 'waiting' AND CASE WHEN json_valid(waiting_on)
    THEN json_extract(waiting_on, '$.on') = 'who' AND json_extract(waiting_on, '$.why') = 'Paused by you' ELSE 0 END;
UPDATE tasks SET ledger = json_set(ledger, '$.ringedAt', MAX(COALESCE(json_extract(ledger, '$.ringedAt'), 0),
    COALESCE((SELECT CAST(value AS INTEGER) FROM kv WHERE ns = 'tasks' AND key = 'ringsTo'), CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER))))
  WHERE assignee_kind = 'human' AND status IN ('open', 'waiting') AND "at" IS NOT NULL AND json_valid(ledger)
    AND "at" <= COALESCE((SELECT CAST(value AS INTEGER) FROM kv WHERE ns = 'tasks' AND key = 'ringsTo'), CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
DELETE FROM kv WHERE ns = 'tasks' AND key = 'ringsTo';`;
