// Umzug 21.11.2026 + 11.12.2026 (feedback 0DEC6EB3): the parts of an agent that moves to another PC. Its split groups, parts and
// results lived only in this PC's tables (splits, split_groups, the parts' runs and their 'Answer' items – none of them a
// synced table), so the new PC could neither read the group ids nor show the results, and a part still waiting here would
// have started on the old PC after the move. Now:
// - stopForMove (agents/move.ts leaveHere, before the work stops): every part of the agent that has not ended is stopped with
//   MOVED_TEXT through the normal stop (a running one is cut, a waiting one never starts – no second run of its side effects on
//   any PC; the group settles with the parts that did end, so the origin hears of it as of any group).
// - splitsOf (the hand-over answer, agents/move.ts serveHandover): the agent's newest groups with their parts, the parts' runs
//   and the texts of their answers – the one canonical copy of a result (results.ts) – within BYTES.
// - takeSplits (agents/move.ts arriveHere): writes them here – a group this PC already holds stays unless the incoming one ended
//   later – and tells the app. A part that was still open in a snapshot (an older release answered it) comes in as stopped.
//   The parts' steps (digests) and native sessions stay on the old PC: a result text and what each part was and became travel.
// Owns: these three steps. Never: starts or runs a part, decides where an agent runs, logs result text.

import type { RuntimeServices } from '../contracts.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import { ANSWER_ITEM } from '../agents/publishing.ts';
import { upsert } from '../devices/sync/tables.ts';
import type { Db } from '../db/database.ts';

/** Why a part that had not ended stopped when its agent moved (Split.error). */
export const MOVED_TEXT = 'Stopped: the agent moved to another PC before this part ended. It did not run again; start it anew if it is still needed.';
/** At most this many groups travel (the newest) and this many bytes of rows and texts. */
const GROUPS = 50;
const BYTES = 3 * 1024 * 1024;
const OPEN = ['pending', 'queued', 'running'] as const;
/** Not `SELECT *`: account_id, device_id, route and mail_origin name this PC's own accounts, device and mailbox – they must not travel. */
const RUN_COLUMNS = ['id', 'agent_id', 'conversation_id', 'task_id', 'trigger', 'engine', 'model', 'effort', 'status', 'started_at', 'ended_at', 'input_tokens',
  'output_tokens', 'cost_usd', 'error', 'summary', 'cost_basis', 'notional_usd', 'source', 'source_label', 'split_id', 'cached_tokens', 'model_calls', 'cache_write_tokens'];
const FINAL = new Set(['done', 'failed', 'interrupted', 'unknown']);

type Row = Record<string, unknown>;
/** What a hand-over answer carries of the agent's parts. */
export interface SplitsWire { groups: Row[]; splits: Row[]; runs: Row[]; items: Row[] }

const marks = (count: number) => Array.from({ length: count }, () => '?').join(', ');
const isRow = (value: unknown): value is Row => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = (row: Row, column: string): string | undefined => (typeof row[column] === 'string' && row[column] ? row[column] as string : undefined);

/** The agent leaves this PC: every part of it that has not ended stops now, as the system – waiting ones first, so nothing starts in their place. */
export function stopForMove(s: RuntimeServices, agentId: string): number {
  try {
    if (!s.splits) return 0;
    const open = s.db.all<{ id: string; status: string }>(`SELECT id, status FROM splits WHERE agent_id = ? AND status IN (${marks(OPEN.length)})`, [agentId, ...OPEN]);
    let count = 0;
    for (const split of [...open].sort((a, b) => Number(a.status === 'running') - Number(b.status === 'running'))) count += s.splits.stop({ splitId: split.id }, SYSTEM_ID, MOVED_TEXT);
    return count;
  } catch (error) {
    s.log.warn('parts not stopped for the move', { agentId, error: String(error) });
    return 0;
  }
}

/** The agent's newest groups with their parts, those parts' runs and answer texts, for the PC it moved to; undefined when it has none. */
export function splitsOf(s: RuntimeServices, agentId: string): SplitsWire | undefined {
  try {
    const wire: SplitsWire = { groups: [], splits: [], runs: [], items: [] };
    let size = 0;
    for (const group of s.db.all<Row>('SELECT * FROM split_groups WHERE agent_id = ? ORDER BY created_at DESC LIMIT ?', [agentId, GROUPS])) {
      const splits = s.db.all<Row>('SELECT * FROM splits WHERE group_id = ? ORDER BY idx', [group.id as string]);
      const ids = splits.map((split) => split.id as string);
      const runs = ids.length ? s.db.all<Row>(`SELECT ${RUN_COLUMNS.join(', ')} FROM runs WHERE split_id IN (${marks(ids.length)})`, ids) : [];
      const items = runs.length ? s.db.all<Row>(
        `SELECT id, run_id, seq, kind, name, data, effect_status, created_at FROM run_items WHERE name = ? AND kind = 'note' AND run_id IN (${marks(runs.length)})`,
        [ANSWER_ITEM, ...runs.map((run) => run.id as string)]) : [];
      const bytes = Buffer.byteLength(JSON.stringify([group, splits, runs, items])); // bytes, not characters: the answer frame counts bytes
      if (bytes > BYTES) { // one group alone over the cap would fail the whole answer, record and notes included
        s.log.warn('split group too big to move; it stays on this PC', { agentId, groupId: group.id, bytes });
        continue;
      }
      if (size + bytes > BYTES) break;
      size += bytes;
      wire.groups.push({ ...group, parent_session: null }); // a native session of the old PC means nothing there
      wire.splits.push(...splits);
      wire.runs.push(...runs);
      wire.items.push(...items);
    }
    return wire.groups.length ? wire : undefined;
  } catch (error) {
    s.log.warn('parts not read for the move', { agentId, error: String(error) });
    return undefined;
  }
}

const held = (db: Db, table: string, id: unknown) => db.get<{ status: string; ended_at: number | null }>(`SELECT * FROM ${table} WHERE id = ?`, [id as string]);

/** Writes the parts a hand-over answer brought for `agentId` (from PC `from`); returns how many groups came. Never throws. */
export function takeSplits(s: RuntimeServices, agentId: string, from: string, wire: unknown): number {
  try {
    if (!isRow(wire) || ![wire.groups, wire.splits, wire.runs, wire.items].every(Array.isArray)) return 0;
    const { groups, splits, runs, items } = wire as unknown as SplitsWire;
    const now = s.clock.now();
    const took = new Set<string>();
    s.db.tx(() => {
      for (const group of groups.filter((row) => isRow(row) && row.agent_id === agentId && text(row, 'id'))) {
        const mine = held(s.db, 'split_groups', group.id);
        const open = group.status === 'pending' || group.status === 'running';
        if (mine && !(mine.status === 'pending' || mine.status === 'running') && Number(group.ended_at ?? 0) <= Number(mine.ended_at ?? 0)) continue; // what is here is as new
        const own = splits.filter((split) => isRow(split) && split.group_id === group.id && split.agent_id === agentId && text(split, 'id'));
        upsert(s.db, 'split_groups', open ? { ...group, status: 'stopped', ended_at: group.ended_at ?? now } : group);
        for (const split of own) {
          const unended = OPEN.includes(split.status as typeof OPEN[number]);
          upsert(s.db, 'splits', unended ? { ...split, status: 'stopped', ended_at: split.ended_at ?? now, error: MOVED_TEXT } : split);
        }
        const ids = new Set(own.map((split) => split.id));
        for (const run of runs.filter((row) => isRow(row) && row.agent_id === agentId && ids.has(row.split_id) && text(row, 'id') && !held(s.db, 'runs', row.id))) {
          upsert(s.db, 'runs', { ...run, status: FINAL.has(String(run.status)) ? run.status : 'unknown', device_id: from });
          for (const item of items.filter((row) => isRow(row) && row.run_id === run.id && text(row, 'id') && !held(s.db, 'run_items', row.id))) upsert(s.db, 'run_items', item);
        }
        took.add(group.id as string);
      }
    });
    for (const id of took) for (const view of s.splits?.list({ groupId: id }) ?? []) s.bus.emit('split.upserted', view);
    if (took.size) s.log.info('parts came with the agent', { agentId, from, groups: took.size });
    return took.size;
  } catch (error) {
    s.log.warn('parts that came with the agent not kept', { agentId, from, error: String(error) });
    return 0;
  }
}
