// Each PC keeps the outcomes of the schedules it handled. These rows are not synced.
export const sql = `
CREATE TABLE schedule_runs (
  id INTEGER PRIMARY KEY,
  schedule_id TEXT NOT NULL REFERENCES schedules(id) ON UPDATE CASCADE ON DELETE CASCADE,
  planned_at INTEGER NOT NULL,
  handled_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('wake-queued', 'sent', 'missed', 'skipped', 'failed')),
  reason TEXT
) STRICT;
CREATE INDEX schedule_runs_recent ON schedule_runs(schedule_id, id DESC);
`;
