// Runs with migration 102 (08.12.2026, direct upgrades from schema 91, releases 0.3.3–0.3.5): their task rows still have
// the earlier states (working, needs_you, blocked, cancelled) and waits ({kind, id, reason}). 0.3.6, the release that
// brought schema 102, rewrote them at its first start; data that goes straight to this version needs the same here, before
// 110 reads the waits. A database at 102 or above was rewritten then and never takes this step.
// Owns: the four task states and the wait's shape for those rows. Never: deletes a row, or touches a task already in them.

import type { Db } from '../database.ts';

interface OldWait { on?: string; kind?: string; id?: string; ids?: string[]; reason?: string; since?: number; until?: number }
interface Row { id: string; status: string; waiting_on: string | null; assignee_kind: string; updated_at: number }

function waitOf(wait: OldWait, since: number): Record<string, unknown> {
  if (wait.on) return { ...wait };
  const base = { why: wait.reason || 'Waiting', since: wait.since ?? since, ...(wait.until !== undefined ? { until: wait.until } : {}) };
  if (wait.kind === 'human') return { on: 'who', who: wait.id || 'human', ...base };
  if (wait.kind === 'agent') return { on: 'who', ...(wait.id ? { who: wait.id } : {}), ...base };
  if (wait.kind === 'task') return { on: 'task', ids: [...new Set([...(wait.ids ?? []), ...(wait.id ? [wait.id] : [])])], ...base };
  return { on: 'outside', ...base };
}

function parse(text: string | null): OldWait | undefined {
  try { return text ? JSON.parse(text) as OldWait : undefined; } catch { return undefined; }
}

export function run(db: Db): void {
  const rows = db.all<Row>(`SELECT id, status, waiting_on, assignee_kind, updated_at FROM tasks
    WHERE status IN ('working', 'needs_you', 'blocked', 'cancelled') OR waiting_on IS NOT NULL`);
  for (const row of rows) {
    const old = parse(row.waiting_on);
    const wait = old ? waitOf(old, Number(row.updated_at)) : undefined;
    const paused = row.status === 'open' && old?.reason === 'Paused by you';
    // The person's own task that "needs you" is simply open; an agent's one waits on the person.
    const asks = row.status === 'needs_you' && row.assignee_kind !== 'human';
    const waits = paused || asks || row.status === 'waiting' || row.status === 'blocked';
    const status = waits ? 'waiting' : row.status === 'done' ? 'done' : row.status === 'cancelled' || row.status === 'dropped' ? 'dropped' : 'open';
    let next: Record<string, unknown> | undefined;
    if (waits) {
      next = wait ?? { on: 'outside', why: asks ? 'Needs you' : 'Waiting', since: Number(row.updated_at) };
      if ((asks && next.on !== 'who') || paused) next = { ...next, on: 'who', who: next.who ?? 'human' };
    }
    db.run('UPDATE tasks SET status = ?, waiting_on = ? WHERE id = ?', [status, next ? JSON.stringify(next) : null, row.id]);
  }
}
