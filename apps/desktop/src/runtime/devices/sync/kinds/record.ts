// The agents' records (context_items, §5.5) as a kind of the version-vector sync (identity-sync §3.5, P6c): every record
// entry is a unit of its own – keyed by agent, thread and item id, with its own stamp – carrying the row (every column but
// `pc` and `changed`) and, for a kept or condensed row whose ref names a run item, its originals (that run item, the
// tool call of the same run and a minimal runs row – ledger-wire.ts). A device that runs the agent (its lease, the agents
// row's device) writes its record; every CEO user's PC holds it, and a member's device the record of an agent the company
// moved there (access.ts). A local change is seen by the record's change counter (`changed`, raised by the table's
// triggers on every insert and update): what passed the last look is a change, looked at every LOOK_MS; the counter looked
// at last is kept, so a restart looks on from there, and what was here before the sync is stamped once, in bulk slices of
// rows read in the table's order (`existing`, up to the counter the look starts from). Its content hash is the entry's row
// alone (`compared`): what two devices compare by digest (digest.ts) is the entry, not where its originals are. Two devices' work
// merges by id: an arriving entry under an id that holds another entry here (two devices ran the agent while they could
// not reach each other) moves this device's entry aside – the next free id and order of its thread – where it travels as a
// change of its own, and an entry at the same place in the thread moves to the end; nothing is dropped, and the agent
// hears once that its record holds both. When rows of an agent that runs here arrive, its native sessions go after the
// turn running now (sessions.ts dropSessionsAfterTurn), so its next turn rebuilds them from the record.
// Owns: the record units and that merge. Never: logs item text, decides who runs an agent (the lease, takeover.ts).

import type { RuntimeServices } from '../../../contracts.ts';
import type { Db } from '../../../db/database.ts';
import { dropSessionsAfterTurn } from '../../../agents/sessions.ts';
import { blobIdsOf } from '../../../context/ledger/originals.ts';
import { DevicesRepo } from '../../repo.ts';
import { needBlob } from '../blobs.ts';
import { homeElsewhere } from '../home.ts';
import { COLUMNS, originalsIn, originalsOf, putOriginals, rerouted, sameItem, SELECT, validRow, wireOf, type LocalRow, type WireRow } from '../ledger-wire.ts';
import { KvRepo } from '../../../store/kv.ts';
import type { Changed, Ctx, Existing, Kind, State } from './kind.ts';

/** How often the record's change counter is looked at. */
export const LOOK_MS = 1000;
/** kv: the change counter up to which every entry is stamped or looked at – kept once the first stamping is complete. */
const MARK_NS = 'sync.record';
const MARK_KEY = 'mark';
/** Entries per slice of the first stamping. */
const SLICE = 2000;

/** The line an agent reads at its next turn (agents/move.ts noteMove, passed by service.ts; tests record it). */
export type Note = (s: RuntimeServices, agentId: string, text: string) => void;

const quoted = (column: string) => (column === 'order' ? '"order"' : column);
const keyOf = (row: Pick<WireRow, 'agent_id' | 'conversation_id' | 'item_id'>) => `${row.agent_id}/${row.conversation_id}/${row.item_id}`;
const partsOf = (key: string): [string, string, string] | undefined => {
  const parts = key.split('/');
  return parts.length === 3 ? parts as [string, string, string] : undefined;
};
const rowAt = (db: Db, key: string) => {
  const parts = partsOf(key);
  return parts ? db.get<LocalRow>(`SELECT ${SELECT} FROM context_items WHERE agent_id = ? AND conversation_id = ? AND item_id = ?`, parts) : undefined;
};
const errorText = (error: unknown) => String((error as Error)?.message ?? error);

/** Per database: looks at the change counter now (flushRecord). */
const lookers = new WeakMap<object, () => void>();

/** Looks at the record's change counter now: a change made this moment goes with the next push (agents/move.ts, a leave). */
export function lookAtRecord(db: Db): void { lookers.get(db)?.(); }

/** The next free item id of `prefix` and the next order in a thread. */
function nextPlace(db: Db, agentId: string, thread: string, prefix: string): { id: string; order: number } {
  const n = db.get<{ n: number | null }>(`SELECT MAX(CAST(substr(item_id, 2) AS INTEGER)) AS n FROM context_items WHERE agent_id = ? AND conversation_id = ? AND substr(item_id, 1, 1) = ?`, [agentId, thread, prefix])?.n ?? 0;
  const order = db.get<{ n: number | null }>('SELECT MAX("order") AS n FROM context_items WHERE agent_id = ? AND conversation_id = ?', [agentId, thread])?.n ?? 0;
  return { id: `${prefix}${Number(n) + 1}`, order: Number(order) + 1 };
}

/**
 * Writes `row` from device `pc`, merging by id (call inside a transaction): another entry under its id moves aside (the next
 * free id and order), another entry at its order moves to the end – their keys return (they travel as changes here).
 */
function merge(db: Db, row: WireRow, pc: string): string[] {
  const moved: string[] = [];
  const local = rowAt(db, keyOf(row));
  if (local && !sameItem(local, row)) {
    const next = nextPlace(db, String(local.agent_id), String(local.conversation_id), String(local.item_id)[0]);
    db.run('UPDATE context_items SET item_id = ?, "order" = ? WHERE agent_id = ? AND conversation_id = ? AND item_id = ?', [next.id, next.order, local.agent_id, local.conversation_id, local.item_id]);
    moved.push(keyOf({ ...local, item_id: next.id }));
  }
  for (const other of db.all<LocalRow>(`SELECT ${SELECT} FROM context_items WHERE agent_id = ? AND conversation_id = ? AND "order" = ? AND item_id <> ?`, [row.agent_id, row.conversation_id, row.order, row.item_id])) {
    const order = nextPlace(db, String(other.agent_id), String(other.conversation_id), String(other.item_id)[0]).order;
    db.run('UPDATE context_items SET "order" = ? WHERE agent_id = ? AND conversation_id = ? AND item_id = ?', [order, other.agent_id, other.conversation_id, other.item_id]);
    moved.push(keyOf(other));
  }
  const columns = [...COLUMNS.map(quoted), 'pc'];
  const updates = [...COLUMNS.slice(3).map(quoted), 'pc'].map((column) => `${column} = excluded.${column}`).join(', ');
  db.run(`INSERT INTO context_items (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')}) ON CONFLICT(agent_id, conversation_id, item_id) DO UPDATE SET ${updates}`,
    [...COLUMNS.map((column) => row[column]), pc]);
  return moved;
}

export function recordKind(s: RuntimeServices, note?: Note): Kind {
  const db = s.db;
  let changed: Changed | undefined;
  let mark = 0;
  /** What arrived for agents that run here and what moved aside (per agent: the device it came from), handled after the batch. */
  const arrived = new Map<string, string | undefined>();
  let soon = false;
  const later = () => {
    if (soon) return;
    soon = true;
    queueMicrotask(() => {
      soon = false;
      for (const [agentId, from] of arrived) {
        try {
          if (!s.org.get(agentId) || homeElsewhere(s, agentId)) continue;
          dropSessionsAfterTurn(s, agentId); // my record changed under my native sessions: rebuilt after the turn running now
          if (from && note) note(s, agentId, `While ${new DevicesRepo(db).get(from)?.name ?? from} and this device could not reach each other, both ran me; my record now holds the work of both.`);
        } catch (error) { s.log.warn('record arrival not handled', { agentId, error: errorText(error) }); }
      }
      arrived.clear();
    });
  };
  const kv = new KvRepo(db);
  const kept = () => kv.get<number>(MARK_NS, MARK_KEY);
  /** The highest change counter the first stamping covers: fixed by whichever comes first, the stamping or the look. */
  let top: number | undefined;
  const firstTop = () => (top ??= Number(db.get<{ n: number | null }>('SELECT MAX(changed) AS n FROM context_items')?.n ?? 0));
  /** The entries never stamped up to `upTo`, in slices of their rows (read in the table's order); then the mark is kept. */
  function* slices(upTo: number): Generator<Existing[]> {
    for (let after = -1; ;) {
      const rows = db.all<LocalRow & { r: number }>(
        `SELECT rowid AS r, ${SELECT} FROM context_items c WHERE rowid > ? AND changed <= ?
           AND NOT EXISTS (SELECT 1 FROM sync_units u WHERE u.kind = 'record' AND u.key = c.agent_id || '/' || c.conversation_id || '/' || c.item_id)
         ORDER BY rowid LIMIT ?`, [after, upTo, SLICE]);
      if (!rows.length) break;
      after = Number(rows[rows.length - 1].r);
      yield rows.map((local) => ({ key: keyOf(local), state: { row: wireOf(local) } as unknown as State })); // the row is what is compared
    }
    kv.set(MARK_NS, MARK_KEY, Math.max(upTo, mark), s.clock.now()); // every entry up to it stamped, every later change looked at
  }
  const look = () => {
    if (!changed) return;
    try {
      const rows = db.all<{ agent_id: string; conversation_id: string; item_id: string; changed: number }>('SELECT agent_id, conversation_id, item_id, changed FROM context_items WHERE changed > ? ORDER BY changed LIMIT 2000', [mark]);
      for (const row of rows) { mark = Math.max(mark, Number(row.changed)); changed('record', keyOf(row)); }
      if (rows.length && kept() !== undefined) kv.set(MARK_NS, MARK_KEY, mark, s.clock.now()); // a restart looks on from here
      if (rows.length === 2000) queueMicrotask(look); // more: the next slice at once
    } catch (error) { s.log.warn('record changes not looked at', { error: errorText(error) }); }
  };

  return {
    name: 'record',
    read: (key) => {
      const local = rowAt(db, key);
      if (!local) return undefined;
      const row = Object.fromEntries(COLUMNS.map((column) => [column, local[column]])) as WireRow;
      const originals = originalsOf(db, [row]);
      return { row, ...(originals.items.length || originals.runs.length ? { originals } : {}) } as unknown as State;
    },
    // What counts is the entry itself: its originals ride along (a missing one is fetched when needed, ledger-fetch.ts), and a
    // copy's run status ('unknown' while it runs on its PC) or a run item that took a new id is no change – nor a digest's difference.
    compared: (state) => state.row,
    has: (key) => Boolean(rowAt(db, key)),
    // Only the entries not stamped yet (a record holds hundreds of thousands): the sync stamps them at 0.
    keys: () => db.all<{ key: string }>(
      `SELECT c.agent_id || '/' || c.conversation_id || '/' || c.item_id AS key FROM context_items c
        WHERE NOT EXISTS (SELECT 1 FROM sync_units u WHERE u.kind = 'record' AND u.key = c.agent_id || '/' || c.conversation_id || '/' || c.item_id)`).map((row) => row.key),
    // The first stamping in bulk; once it is complete (the mark is kept) every change is the look's.
    existing: () => (kept() !== undefined ? [] : slices(firstTop())),
    write: (key, state, ctx: Ctx) => {
      const row = state.row as WireRow;
      if (!validRow(row) || keyOf(row) !== key) throw new Error('not a record entry');
      const originals = originalsIn((state.originals ?? {}) as { runs?: unknown; items?: unknown });
      const rerouting = putOriginals(db, originals, ctx.from.id);
      const moved = merge(db, rerouted(row, rerouting), ctx.from.id);
      const agentId = String(row.agent_id);
      if (moved.length || !arrived.has(agentId)) arrived.set(agentId, moved.length ? ctx.from.id : arrived.get(agentId));
      later();
      for (const other of moved) queueMicrotask(() => changed?.('record', other)); // moved aside here: they travel as this device's change
      for (const item of originals.items) {
        let data: Record<string, unknown> = {};
        try { data = JSON.parse(item.data) as Record<string, unknown>; } catch { continue; }
        if (s.files && s.paths) for (const blob of blobIdsOf(data)) void needBlob(s, blob).catch(() => undefined);
      }
    },
    drop: (key) => {
      const parts = partsOf(key);
      if (parts) db.run('DELETE FROM context_items WHERE agent_id = ? AND conversation_id = ? AND item_id = ?', parts);
    },
    emit: () => {},
    listen: (on: Changed) => {
      changed = on;
      mark = kept() ?? firstTop(); // a restart looks on from its last look; the first start from where its stamping ends
      const timer = setInterval(look, LOOK_MS);
      (timer as { unref?: () => void }).unref?.();
      lookers.set(db, look);
      return () => { clearInterval(timer); changed = undefined; if (lookers.get(db) === look) lookers.delete(db); };
    },
  };
}
