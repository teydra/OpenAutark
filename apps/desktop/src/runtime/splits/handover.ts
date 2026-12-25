// Umzug 21.11.2026 + 11.12.2026 (feedback 0DEC6EB3): the parts of an agent that moves to another PC. Its split groups, parts and
// results lived only in this PC's tables (splits, split_groups, the parts' runs and their 'Answer' items – none of them a
// synced table), so the new PC could neither read the group ids nor show the results, and a part still waiting here would
// have started on the old PC after the move. Now:
// - stopForMove (agents/move.ts leaveHere, before the work stops): every group of the agent that has not ended is stopped with
//   MOVED_TEXT through the normal whole-group stop – a running part is cut, a waiting one never starts here, so no part runs on
//   two PCs; the group ends 'stopped' and wakes nobody (its origin hears at the new PC, below). A group with a part whose work is
//   being committed right then settles when that commit ended (runner.ts; leaveHere waits for it), so that result travels too.
// - splitsOf (the hand-over answer, agents/move.ts serveHandover): the agent's newest groups with their parts, the parts' runs
//   and the texts of their answers – the one canonical copy of a result (results.ts) – within BYTES. The place of a part that
//   stays goes beside them (stay-move.ts), and the groups that hold one go first: without its place the part answers nobody.
//   In ten days it has hundreds of turns; of such a group the newest runs go that fit, since its result is its last turn's.
// - takeSplits (agents/move.ts arriveHere): writes them here – a group this PC already holds stays when it is open or ended
//   no earlier – and tells the app. A place comes in with its part, in the same transaction, and one that is gone there goes here too;
//   a PC on an older release sends no places, then those here stay as they are. 23.1.75: a group the move stopped goes on here: its parts the move cut or kept waiting are put back
//   while their runs (they travel with them) are within reconcile.ts withinPutBacks – a part that flaps between PCs stays stopped with MOVED_TEXT
//   (reconcile.ts MOVED_AGAIN, the same put-back as after a restart – no attempt used, the part reads MOVED_NOTE and runs from its
//   brief again; what it already did before the cut is done twice if it is not repeatable, which its note says) and the group runs
//   again, so its results wake the agent here as any group's – also when no part is put back. A part still open in a snapshot of an older release comes in stopped.
//   The parts' steps (digests) and native sessions stay on the old PC: a result text and what each part was and became travel.
// Owns: these three steps. Never: starts or runs a part (the split service does), decides where an agent runs, logs result text.

import type { RuntimeServices } from '../contracts.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import { ANSWER_ITEM } from '../agents/publishing.ts';
import { upsert } from '../devices/sync/tables.ts';
import type { Db } from '../db/database.ts';
import { MOVED_AGAIN, withinPutBacks } from './reconcile.ts';
import { placeHere, placeOut, placesIn, type StayWire } from './stay-move.ts';
import { dropStay, stayOf, stays } from './stays.ts';

/** Why a part that had not ended stopped when its agent moved (Split.error). */
export const MOVED_TEXT = 'Stopped: the agent moved to another PC before this part ended.';
/** At most this many groups travel (the newest) and this many bytes of rows and texts. */
const GROUPS = 50;
const BYTES = 3 * 1024 * 1024;
const OPEN = ['pending', 'queued', 'running'] as const;
const isOpenGroup = (status: unknown) => status === 'pending' || status === 'running';
/** The allowlist in both directions. Local account, route, mailbox and initiator metadata must not travel. */
const RUN_COLUMNS = ['id', 'agent_id', 'conversation_id', 'task_id', 'trigger', 'engine', 'model', 'effort', 'status', 'started_at', 'ended_at', 'input_tokens',
  'output_tokens', 'cost_usd', 'error', 'summary', 'cost_basis', 'notional_usd', 'source', 'source_label', 'split_id', 'cached_tokens', 'model_calls', 'cache_write_tokens'];
const FINAL = new Set(['done', 'failed', 'interrupted', 'unknown']);

type Row = Record<string, unknown>;
/** What a hand-over answer carries of the agent's parts; `stays`: where those of them stay that do (older releases send none, not even an empty list). */
export interface SplitsWire { groups: Row[]; splits: Row[]; runs: Row[]; items: Row[]; stays?: StayWire[] }

const marks = (count: number) => Array.from({ length: count }, () => '?').join(', ');
const isRow = (value: unknown): value is Row => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = (row: Row, column: string): string | undefined => (typeof row[column] === 'string' && row[column] ? row[column] as string : undefined);
const sizeOf = (rows: unknown): number => Buffer.byteLength(JSON.stringify(rows)); // bytes, not characters: the answer frame counts bytes

/**
 * The newest of these runs that fit into `room` bytes together with their texts. The last run of every part goes first: it holds
 * the part's result, and the long life of one that stays must not push out what another of its group brought on the first day.
 */
function newestRuns(runs: Row[], items: Row[], room: number): Row[] {
  const newest = [...runs].sort((a, b) => Number(b.started_at ?? 0) - Number(a.started_at ?? 0));
  const last = new Map<unknown, Row>();
  for (const run of newest) if (!last.has(run.split_id)) last.set(run.split_id, run);
  const kept = new Set<Row>();
  const fits = (run: Row): boolean => {
    const size = sizeOf([run, items.filter((item) => item.run_id === run.id)]);
    if (size > room) return false;
    room -= size;
    kept.add(run);
    return true;
  };
  for (const run of last.values()) fits(run); // one too big alone leaves the others theirs
  for (const run of newest) {
    const result = last.get(run.split_id)!;
    if (run === result || !kept.has(result)) continue; // without the last one an older one would pass for the part's result
    if (!fits(run)) break;
  }
  return newest.filter((run) => kept.has(run)).reverse();
}

/** The agent leaves this PC: its groups that have not ended stop now, as the system (the group ends 'stopped', its wake is dropped). */
export function stopForMove(s: RuntimeServices, agentId: string): number {
  try {
    return s.splits?.stop({ agentId }, SYSTEM_ID, MOVED_TEXT) ?? 0;
  } catch (error) {
    s.log.warn('parts not stopped for the move', { agentId, error: String(error) });
    return 0;
  }
}

/** The agent's newest groups with their parts, those parts' runs and answer texts, for the PC it moved to; undefined when it has none. */
export function splitsOf(s: RuntimeServices, agentId: string): SplitsWire | undefined {
  try {
    const wire = { groups: [], splits: [], runs: [], items: [], stays: [] } as Required<SplitsWire>;
    const placed = new Map(stays(s.db, agentId).map((stay) => [stay.splitId, stay]));
    const holding = 'id IN (SELECT group_id FROM splits WHERE id IN (SELECT value FROM json_each(?)))';
    let size = 0;
    for (const group of s.db.all<Row>(`SELECT * FROM split_groups WHERE agent_id = ? ORDER BY ${holding} DESC, created_at DESC LIMIT ?`, [agentId, JSON.stringify([...placed.keys()]), GROUPS])) {
      const splits = s.db.all<Row>('SELECT * FROM splits WHERE group_id = ? ORDER BY idx', [group.id as string]);
      const ids = splits.map((split) => split.id as string);
      const places = ids.flatMap((id) => { const stay = placed.get(id); return stay ? [placeOut(s.db, stay)] : []; });
      let runs = ids.length ? s.db.all<Row>(`SELECT ${RUN_COLUMNS.join(', ')} FROM runs WHERE split_id IN (${marks(ids.length)})`, ids) : [];
      let items = runs.length ? s.db.all<Row>(
        `SELECT id, run_id, seq, kind, name, data, effect_status, created_at FROM run_items WHERE name = ? AND kind = 'note' AND run_id IN (${marks(runs.length)})`,
        [ANSWER_ITEM, ...runs.map((run) => run.id as string)]) : [];
      const room = BYTES / 2 / placed.size; // the same for each group with a place, and half of it all stays for the results of the others
      if (places.length && sizeOf([group, splits, runs, items, places]) > room) {
        runs = newestRuns(runs, items, room - sizeOf([group, splits, [], [], places]));
        items = items.filter((item) => runs.some((run) => run.id === item.run_id));
      }
      const bytes = sizeOf([group, splits, runs, items, places]);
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
      wire.stays.push(...places);
    }
    return wire.groups.length ? wire : undefined;
  } catch (error) {
    s.log.warn('parts not read for the move', { agentId, error: String(error) });
    return undefined;
  }
}

const held = (db: Db, table: string, id: unknown) => db.get<{ status: string; ended_at: number | null }>(`SELECT * FROM ${table} WHERE id = ?`, [id as string]);

/** Writes the parts a hand-over answer brought for `agentId` (from PC `from`); returns how many groups came. `late`: the agent has worked here meanwhile. Never throws. */
export function takeSplits(s: RuntimeServices, agentId: string, from: string, wire: unknown, late = false): number {
  try {
    if (!isRow(wire) || ![wire.groups, wire.splits, wire.runs, wire.items].every(Array.isArray)) return 0;
    const { groups, splits, runs, items } = wire as unknown as SplitsWire;
    const places = placesIn(wire.stays);
    const now = s.clock.now();
    const took = new Set<string>();
    let back = 0;
    s.db.tx(() => {
      for (const group of groups.filter((row) => isRow(row) && row.agent_id === agentId && text(row, 'id'))) {
        const mine = held(s.db, 'split_groups', group.id);
        if (mine && (isOpenGroup(mine.status) || Number(group.ended_at ?? 0) <= Number(mine.ended_at ?? 0))) continue; // it goes on here, or is as new
        const own = splits.filter((split) => isRow(split) && split.group_id === group.id && split.agent_id === agentId && text(split, 'id'));
        const cut = (split: Row) => split.status === 'stopped' && split.error === MOVED_TEXT;
        const resume = (group.status === 'stopped' || group.status === 'settled') && own.some(cut); // the move stopped it: it goes on here
        upsert(s.db, 'split_groups', resume ? { ...group, status: 'running', ended_at: null } : isOpenGroup(group.status) ? { ...group, status: 'stopped', ended_at: group.ended_at ?? now } : group);
        const ids = new Set(own.map((split) => split.id));
        for (const run of runs.filter((row) => isRow(row) && row.agent_id === agentId && ids.has(row.split_id) && text(row, 'id') && !held(s.db, 'runs', row.id))) {
          const portable = Object.fromEntries(RUN_COLUMNS.filter((column) => Object.hasOwn(run, column)).map((column) => [column, run[column]]));
          upsert(s.db, 'runs', { ...portable, status: FINAL.has(String(run.status)) ? run.status : 'unknown', device_id: from });
          for (const item of items.filter((row) => isRow(row) && row.run_id === run.id && text(row, 'id') && !held(s.db, 'run_items', row.id))) upsert(s.db, 'run_items', item);
        }
        for (const split of own) {
          const old = stayOf(s.db, split.id as string);
          const place = places?.get(split.id as string);
          if (place) placeHere(s, agentId, place, late); else if (places && old) dropStay(s.db, old); // it left that place where it was
          const unended = OPEN.includes(split.status as typeof OPEN[number]);
          // Put back like a restart, but only while the part's runs (they travel with it) are within the put-back bound: a part that
          // flaps between PCs stays stopped with MOVED_TEXT. A part that had started does not count that attempt; one that never started just waits.
          // Of one that stays (stays.ts) only the runs since it last rested count: in ten days it has many.
          const rested = stayOf(s.db, split.id as string)?.restedAt ?? -1;
          const runCount = s.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM runs WHERE split_id = ? AND COALESCE(started_at, 0) > ?', [split.id as string, rested])?.n ?? 0;
          const again = cut(split) && withinPutBacks(runCount) ? { ...split, status: 'pending', ended_at: null, gathered_at: null, error: Number(split.attempts) > 0 ? MOVED_AGAIN : null, attempts: Math.max(0, Number(split.attempts) - 1) } : undefined;
          upsert(s.db, 'splits', resume && again ? again : unended ? { ...split, status: 'stopped', ended_at: split.ended_at ?? now, error: MOVED_TEXT } : split);
        }
        if (resume) back++;
        took.add(group.id as string);
      }
    });
    s.splits?.arrived?.(took);
    if (back) s.splits?.reconcile(); // queues the ready parts of the groups that go on and starts them, settles those with none
    if (took.size) s.log.info('parts came with the agent', { agentId, from, groups: took.size, goingOn: back });
    return took.size;
  } catch (error) {
    s.log.warn('parts that came with the agent not kept', { agentId, from, error: String(error) });
    return 0;
  }
}
