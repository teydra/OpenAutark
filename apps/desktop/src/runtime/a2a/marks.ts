// What A2A keeps beside the task rows (split out of identity.ts for Felix #433, 05.12.2026): this PC's kv namespace, the
// parent a synced task named before it was here (its lineage is unclear until then) with the query that reads a task's
// lineage, and the former holder's flag on an agent's own synced row. Pure reads and small writes, no rule of who may hold
// what – identity.ts decides that and reads these; the sync's table rules (devices/sync/tables.ts) write them.
// Owns: the kv keys `lineage:<task>` and `held:<agent>`, the lineage query, the A2A key a task row carries (a request's origin, a
// part's ledger mark – Felix #460) and the key above a task, the `permissions.a2aHeld` flag. Never: fences, moves or hides anything.

import type { RuntimeServices } from '../contracts.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';

type Db = Pick<RuntimeServices, 'db'>['db'];

/** The kv namespace of A2A on this PC (the intake agent's id, the pending parents, the former holders). */
export const KV_NS = 'a2a';
/** How far up a chain the lineage is read; a deeper one (or a loop) counts as a part of a request (fail-closed). */
export const PART_DEPTH = 32;

/**
 * Felix #433 (05.12.2026, requirement 1 – unclear lineage): a task the sync wrote before its parent was here is stored
 * top-level (the parent column references a row; devices/sync/tables.ts), so its row alone reads like work of its own. The
 * parent it named is kept in this PC's kv (`lineage:<task>` → parent id) until the parent arrives (adopt.ts adopts it then,
 * through the write boundary), a version of the row names a parent that is here, or the task is removed. A version that names
 * NO parent clears nothing (Felix #435): a PC on older code stores such a task top-level too, and sends it back with an empty
 * parent column after any edit – that is no statement that the task has no parent. The marker only counts while the row is
 * top-level here (a row that has a parent here is judged by that parent). While a task or any task above it waits so, its
 * lineage is unclear: no colleague sees or is woken by it (identity.ts withheldFrom), and its owner is not settled yet – the
 * write boundary decides once the lineage is clear, so a colleague's ordinary subtask that merely came first is not taken away.
 */
/** The kv key prefix of the pending-parent note. The note is bookkeeping for any synced task, no A2A data (db/a2a-schema.ts). */
export const LINEAGE_PREFIX = 'lineage:';
const LINEAGE_KEY = (taskId: string) => `${LINEAGE_PREFIX}${taskId}`;

/** Notes that synced task `taskId` named `parentId`, which is not here yet. */
export function notePendingParent(db: Db, taskId: string, parentId: string, now: number): void {
  db.run('INSERT INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (ns, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at', [KV_NS, LINEAGE_KEY(taskId), parentId, now]);
}

/** The task's lineage is known again (its parent arrived, or a version of it names none). */
export function clearPendingParent(db: Db, taskId: string): void {
  db.run('DELETE FROM kv WHERE ns = ? AND key = ?', [KV_NS, LINEAGE_KEY(taskId)]);
}

/** The parent synced task `taskId` named and this PC has not got, else undefined. */
export function pendingParentOf(db: Db, taskId: string): string | undefined {
  return db.get<{ value: string }>('SELECT value FROM kv WHERE ns = ? AND key = ?', [KV_NS, LINEAGE_KEY(taskId)])?.value;
}

/** The tasks that wait for `parentId` to arrive. */
export function waitingFor(db: Db, parentId: string): string[] {
  return db.all<{ key: string }>(`SELECT key FROM kv WHERE ns = ? AND key LIKE '${LINEAGE_PREFIX}%' AND value = ? ORDER BY key`, [KV_NS, parentId]).map((row) => row.key.slice(LINEAGE_PREFIX.length));
}

/**
 * The chain from a task up: each row, a parent that is not here (id NULL), a row that waits for its synced parent (kv
 * `lineage:`), PART_DEPTH steps at most. The recursive table stands left of the LEFT JOIN, so a missing parent shows as a row.
 */
let upTree: string | undefined;
/**
 * Felix #464: a row in the chain counts as 'request' when it is a request itself (top-level, made by the system, origin a2a:<key>) OR
 * carries a part's mark in its own ledger (a2aPartMarkSql – the one rule, marks.ts below) – so a marked part is A2A lineage straight
 * from its own row, with no parent row here and no `lineage:` note. Built on first use: the rule's pieces are defined further down.
 */
const upTreeSql = (): string => upTree ??= `WITH RECURSIVE up(id, parent_id, created_by, source, ledger, depth) AS (
    SELECT id, parent_id, created_by, source, ledger, 0 FROM tasks WHERE id = ?
    UNION ALL SELECT t.id, t.parent_id, t.created_by, t.source, t.ledger, up.depth + 1 FROM up LEFT JOIN tasks t ON t.id = up.parent_id
      WHERE up.id IS NOT NULL AND up.parent_id IS NOT NULL AND up.depth < ${PART_DEPTH})
  SELECT COUNT(*) AS n,
         MAX(CASE WHEN id IS NOT NULL AND ((parent_id IS NULL AND created_by = ? AND source LIKE '${KEY_PREFIX}%') OR ${a2aPartMarkSql('')} IS NOT NULL) THEN 1 ELSE 0 END) AS request,
         MAX(CASE WHEN depth = ${PART_DEPTH} AND parent_id IS NOT NULL THEN 1 ELSE 0 END) AS deep,
         MAX(CASE WHEN id IS NULL THEN 1 ELSE 0 END) AS missing,
         MAX(CASE WHEN id IS NOT NULL AND parent_id IS NULL AND EXISTS (SELECT 1 FROM kv WHERE kv.ns = '${KV_NS}' AND kv.key = '${LINEAGE_PREFIX}' || up.id) THEN 1 ELSE 0 END) AS pending
  FROM up`;

/**
 * Where task `taskId` stands (itself and everything above it): 'request' – it is a foreign agent's request, carries a part's mark
 * in its own ledger (Felix #464) or lies below either (also a chain deeper than PART_DEPTH or a loop, and a store that cannot be read: fail-closed); 'unclear' – it is not
 * here, a parent in its chain is not here, or a row in it waits for its synced parent; 'clear' – none of these.
 */
export function lineageOf(s: Pick<RuntimeServices, 'db'>, taskId: string): 'request' | 'unclear' | 'clear' {
  try {
    const row = s.db.get<{ n: number; request: number | null; deep: number | null; missing: number | null; pending: number | null }>(upTreeSql(), [taskId, SYSTEM_ID]);
    if (row?.request || row?.deep) return 'request';
    if (!row?.n || row.missing || row.pending) return 'unclear';
    return 'clear';
  } catch { return 'request'; }
}

/**
 * Felix #456 / #460 (05.12.2026, the part's own proof, kept apart from its origin): a task below a row that carries A2A is a part
 * of a foreign agent's request, and its own row says so – `ledger.a2aOf`, the key of the request above (`a2a:<key>`) – in the same
 * write as the task. The ledger is the row's own JSON column (it travels with the row, no migration, no new table), and the
 * trigger of db/a2a-schema.ts sees it in the very statement that writes the row, so a part arriving on a PC before its request is
 * A2A data by itself. The task's ORIGIN (`source`, `source_label`: the chat it was started from, the mail) is never touched – a
 * request has its real origin `a2a:<key>` as before, a part keeps the one its writer set.
 */
export const PART_KEY = 'a2aOf' as const;
const KEY_PREFIX = 'a2a:';

/**
 * SQL (`r`: the alias prefix, '' / 'NEW.' / 't.'): the A2A key a task row carries – the request's own origin, or a part's mark in its
 * ledger – else NULL. THE one rule of what "carries A2A" means for a task row: the schema triggers and the open's trace search
 * (db/a2a-schema.ts SOURCES), the start's floor (a2a/floor.ts) and the key above (a2aKeyAbove) all read it. Only a text that begins
 * with `a2a:` counts; any other ledger (a number, a list, a look-alike inside a text) carries nothing. The cheap LIKE keeps the JSON
 * parse for the rows that name the key at all.
 */
export const a2aKeySql = (r: string): string => `(CASE WHEN ${r}source LIKE '${KEY_PREFIX}%' THEN ${r}source ELSE ${a2aPartMarkSql(r)} END)`;

/**
 * Felix #464: the ledger half of the rule on its own – the mark a PART carries (NULL for a row without one, a request's `source`
 * does not count here). a2aKeySql is built from it, and so is the lineage query (UP_TREE): a row that carries this mark is a part of
 * a foreign agent's request by its own row, whether its parent row is here or not.
 */
export const a2aPartMarkSql = (r: string): string => {
  const ledger = OBJECT_JSON(`${r}ledger`);
  const mark = `json_extract(${ledger}, '$.${PART_KEY}')`;
  return `(CASE WHEN ${r}ledger LIKE '%"${PART_KEY}"%' AND json_type(${ledger}, '$.${PART_KEY}') = 'text' AND substr(${mark}, 1, ${KEY_PREFIX.length}) = '${KEY_PREFIX}' THEN ${mark} END)`;
};

/** The part mark of a task in memory (its ledger's `a2aOf`); a request has none. */
export function partMarkOf(task: { ledger?: { a2aOf?: unknown } }): string | undefined {
  const mark = task.ledger?.[PART_KEY];
  return typeof mark === 'string' && mark.startsWith(KEY_PREFIX) ? mark : undefined;
}

/** The same rule for a task in memory: its request origin, else its part mark; undefined when it carries none. */
export function a2aKeyOf(task: { origin?: { source?: string }; ledger?: { a2aOf?: unknown } }): string | undefined {
  const source = task.origin?.source;
  return typeof source === 'string' && source.startsWith(KEY_PREFIX) ? source : partMarkOf(task);
}

/**
 * The A2A key of the nearest row from task `parentId` up that carries one (a request, or a part with its mark), PART_DEPTH steps
 * at most – else undefined. The write boundary (identity.ts settlePart) puts it in the ledger of every task below, in the row it writes.
 */
export function a2aKeyAbove(db: Db, parentId: string): string | undefined {
  const row = db.get<{ key: string }>(`WITH RECURSIVE up(id, parent_id, key, depth) AS (
      SELECT id, parent_id, ${a2aKeySql('')}, 0 FROM tasks WHERE id = ?
      UNION ALL SELECT t.id, t.parent_id, ${a2aKeySql('t.')}, up.depth + 1 FROM up JOIN tasks t ON t.id = up.parent_id WHERE up.depth < ${PART_DEPTH})
    SELECT key FROM up WHERE key IS NOT NULL ORDER BY depth LIMIT 1`, [parentId]);
  return row?.key;
}

/**
 * Felix #471 (05.12.2026): the earliest moment task `taskId` can have carried the stranger's words – the latest `created_at` in its chain (the task
 * and every row above it, PART_DEPTH steps at most): a request is made with its A2A origin (core.ts make), and a part cannot hold A2A data before
 * the rows above it exist, so a run older than this proves nothing about it. Read from the rows' own column – no new field, no new table. A lower
 * bound: a task moved below a request later (its mark is written by that move, whose time no column keeps) still reads from its own `created_at`
 * and the request's. undefined: the task is not here, or the store cannot be read (the caller decides, fail-closed).
 */
export function a2aOriginAt(db: Db, taskId: string): number | undefined {
  const row = db.get<{ at: number | null }>(`WITH RECURSIVE up(id, parent_id, created_at, depth) AS (
      SELECT id, parent_id, created_at, 0 FROM tasks WHERE id = ?
      UNION ALL SELECT t.id, t.parent_id, t.created_at, up.depth + 1 FROM up JOIN tasks t ON t.id = up.parent_id WHERE up.depth < ${PART_DEPTH})
    SELECT MAX(created_at) AS at FROM up`, [taskId]);
  return typeof row?.at === 'number' ? row.at : undefined;
}

/**
 * Felix #433 (05.12.2026, requirement 3 – former holders for good, synced, whatever happens to the request): the ledger
 * lives on the request's row and goes with it when the request is deleted, and the kv stays on one PC – so a PC linked
 * after a deletion had nothing that named them. The classification is now also on the holder's own row: `permissions`
 * (a JSON column every PC has – baseline schema, no migration, so an older app can still open the store –, read and written
 * by no other code: store/agents.ts leaves it alone, and it travels with the row to the company's PCs and to the PC an agent
 * moved to, devices/sync/employee.ts SETUP) carries `"a2aHeld": 1`. Set once and never taken off: no edit writes the column,
 * and the sync's agents write keeps it on an incoming row that comes without it (sent back as 'kept', tables.ts), also for an
 * agent this PC noted in its kv before the row arrived.
 */
export const HELD_FLAG = 'a2aHeld';
/** The column as a JSON object for SQL (anything else reads as '{}'). */
export const OBJECT_JSON = (column: string) => `CASE WHEN json_valid(${column}) AND json_type(${column}) = 'object' THEN ${column} ELSE '{}' END`;
/** This PC's kv key that names a former holder (never removed). */
export const heldKey = (agentId: string) => `held:${agentId}`;

/** Whether the `permissions` text of an agent's row carries the former holder's flag. */
export function permissionsHeld(text: unknown): boolean {
  if (typeof text !== 'string') return false;
  try { const value = JSON.parse(text) as Record<string, unknown> | null; return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && value![HELD_FLAG] === 1; } catch { return false; }
}

/** The `permissions` text with the flag set (anything that is no JSON object becomes one). */
export function withHeldFlag(text: unknown): string {
  let value: Record<string, unknown> = {};
  try { const parsed = typeof text === 'string' ? JSON.parse(text) as unknown : undefined; if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) value = parsed as Record<string, unknown>; } catch { /* none */ }
  return JSON.stringify({ ...value, [HELD_FLAG]: 1 });
}

/** Whether this PC's kv names `agentId` as a former holder. */
export function heldHere(db: Db, agentId: string): boolean {
  return Boolean(db.get('SELECT 1 FROM kv WHERE ns = ? AND key = ?', [KV_NS, heldKey(agentId)]));
}
