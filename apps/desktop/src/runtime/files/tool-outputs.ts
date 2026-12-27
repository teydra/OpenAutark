// Which stored files are tool outputs: the full text of an answer too long for the journal, kept so that the agent can read on.
// Files are stored by their content, so the same bytes can be an output and somebody's file at once. What tells them apart is
// how they were stored, noted in tool_outputs (migration 160):
// - only Blobs.putOutput can give a new file a mark, when it wrote both its bytes and its card;
// - a plain put of the same bytes takes the mark off for good (at 0): someone made that file on purpose. So does another card
//   for them from a linked PC, where somebody stored them too (cardCame).
// All files from before the marks stay: neither the journal nor an answer's name tells whether somebody kept those bytes later.
// The journal tells only which rows name an already marked file (outputBlob, blobIds). The reading starts after the last row
// the migration found, in small steps over many rounds, and from then on reads only new rows.
// Its place is a rowid with the id of the row there: rows are only added at the end, and when that row is gone or is another
// one (a copy of the database was put back) the reading starts again. A completed pass covers only the rows up to that place:
// outputsKnown checks the live end, journalFence lets traces go up to the place even when more rows have come meanwhile.
// Owns: the marks. Never: removes a file (files/output-cleanup.ts).

import type { RunItem } from '../../shared/model/runs.ts';
import type { Db } from '../db/database.ts';
import { KvRepo } from '../store/kv.ts';
import { stepSize } from './named.ts';

const ENDING = '-output.txt';
const NS = 'tool_outputs';
const WALK = 'walk';

interface Walk { row: number; id: string; whole: boolean }

/** The name a tool's stored answer gets; the app names no other file so. */
export function outputName(tool: string): string {
  return `${tool.replace(/[^a-z0-9_.-]/gi, '_')}${ENDING}`;
}

/** How long an output stays after it was last written (files/output-cleanup.ts). */
export const KEEP_MS = 3 * 24 * 60 * 60 * 1000;

/** Whether the file is only a tool's answer, as far as the marks know. */
export function isOutput(db: Db, fileId: string): boolean {
  return (db.get<{ low: number | null }>('SELECT min(at) AS low FROM tool_outputs WHERE file_id = ?', [fileId])?.low ?? 0) > 0;
}

/**
 * Before giving out a path or a card, keep the bytes for whoever may use it later, even on a PC that is offline now.
 * NamedFiles counts the id in kv (including writes during a round). It stays an output, out of the ordinary sync feed.
 * If the write fails the caller must not hand it out.
 */
export function keepSharedOutput(db: Db, id: string, at: number): void {
  if (isOutput(db, id)) new KvRepo(db).insert('files.shared-output', id, id, at);
}

/** Marks a stored file as an output (of the journal row `itemId`, when it is known); one somebody kept stays theirs. */
export function markOutput(db: Db, fileId: string, itemId: string, at: number): void {
  db.run(
    `INSERT INTO tool_outputs (file_id, item_id, at) SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM tool_outputs WHERE file_id = ? AND at = 0)
     ON CONFLICT(file_id, item_id) DO UPDATE SET at = excluded.at, again = 0`,
    [fileId, itemId, Math.max(1, at), fileId],
  );
}

/** Somebody stored these bytes on purpose: no output any more, whatever names them. */
export function keepForGood(db: Db, fileId: string): void {
  db.tx(() => {
    db.run('DELETE FROM tool_outputs WHERE file_id = ?', [fileId]);
    db.run("INSERT INTO tool_outputs (file_id, item_id, at) VALUES (?, '', 0)", [fileId]);
  });
}

/**
 * A linked PC's card for bytes that are here. The same card coming back says nothing new. Any other was made where the bytes were
 * stored as well, and nothing on it says whether that was a tool too: what is an output here then stays for good.
 * Called before the card is written, and also when the one here is newer.
 */
export function cardCame(db: Db, card: Record<string, unknown>): void {
  const id = String(card.id);
  if (!isOutput(db, id)) return;
  const here = db.get<{ name: string }>('SELECT id, name, mime, size, created_at, width, height, duration_ms FROM files WHERE id = ?', [id]);
  if (!here || Object.entries(here).every(([key, value]) => card[key] === value)) return;
  keepForGood(db, id);
}

const EMPTY = { row: 0, id: '' };

/** NOT INDEXED leaves the walk by row number: with old statistics SQLite read and sorted a whole index for this one row. */
function tail(db: Db, through?: number): typeof EMPTY {
  return db.get<typeof EMPTY>(
    `SELECT rowid AS row, id FROM run_items NOT INDEXED ${through === undefined ? '' : 'WHERE rowid <= ?'} ORDER BY rowid DESC LIMIT 1`,
    through === undefined ? [] : [through]) ?? EMPTY;
}

/** True only while the last completed reading still reaches the end, even for an empty journal or a reused rowid. */
export function outputsKnown(db: Db): boolean {
  const walk = new KvRepo(db).get<Walk>(NS, WALK);
  if (!walk?.whole) return false;
  const last = tail(db);
  return walk.row === last.row && walk.id === last.id;
}

/**
 * Each hour starts with a new run: waiting for no new rows could starve traces whenever the output step takes the whole round.
 * In the delete transaction, check the last completed reading and let only those rows go. When the delete takes the reader's
 * own row, move back to the last surviving one within that reading, never over a new row. SQLite may reuse the number next.
 */
export function journalFence(db: Db): false | { through: number; removed(at: number): number } {
  const kv = new KvRepo(db);
  const walk = kv.get<Walk>(NS, WALK);
  if (!walk?.whole) return false;
  const last = tail(db, walk.row);
  if (last.row !== walk.row || last.id !== walk.id) return false;
  return {
    through: walk.row,
    removed(at) {
      const left = tail(db, walk.row);
      if (left.row !== walk.row) kv.set(NS, WALK, { ...left, whole: true }, at);
      return left.row;
    },
  };
}

/** The steps of a turn for a person: an answer whose full text is no longer here says so (data.outputGone), so nobody waits for it. */
export function sayGone(db: Db, items: RunItem[]): RunItem[] {
  const named = new Map(items.filter((item) => item.kind === 'tool_result').map((item) => [item, filesOf({ out: item.data.outputBlob, ids: item.data.blobIds })]));
  const asked = [...new Set([...named.values()].flatMap((ids) => [...ids]))];
  if (!asked.length) return items;
  const here = new Set(db.all<{ id: string }>('SELECT id FROM files WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(asked)]).map((row) => row.id));
  return items.map((item) => ([...named.get(item) ?? []].some((id) => !here.has(id)) ? { ...item, data: { ...item.data, outputGone: true } } : item));
}

function place(db: Db, last?: Walk): Walk {
  const start: Walk = { ...EMPTY, whole: false };
  if (!last?.id) return last?.row === 0 && last.id === '' ? last : start;
  if (db.get<{ id: string }>('SELECT id FROM run_items WHERE rowid = ?', [last.row])?.id === last.id) return last;
  const moved = db.get<{ r: number }>('SELECT rowid AS r FROM run_items WHERE id = ?', [last.id])?.r;
  return moved === undefined ? start : { ...last, row: moved, whole: false };
}

interface Row { r: number; id: string; at: number; out: unknown; ids: unknown }

/** Reads the journal on from where it stopped. True when its end was reached before `until`. */
export async function readJournal(db: Db, clock: { now(): number }, until: number, pause: () => Promise<void>, going?: () => boolean): Promise<boolean> {
  const kv = new KvRepo(db);
  const previous = kv.get<Walk>(NS, WALK);
  const begin = place(db, previous);
  if (!begin.whole && previous?.whole) kv.set(NS, WALK, begin, clock.now()); // it starts again: nobody relies on the marks meanwhile
  for (let size = 50; clock.now() < until && going?.() !== false;) {
    const started = performance.now();
    const read = db.tx(() => {
      // During the pause the last row read may have gone and its number been given to a new one, which has to be read too.
      const walk = place(db, kv.get<Walk>(NS, WALK));
      const rows = db.all<Row>(
        `SELECT rowid AS r, id, created_at AS at,
           CASE WHEN kind = 'tool_result' AND json_valid(data) THEN json_extract(data, '$.outputBlob') END AS out,
           CASE WHEN kind = 'tool_result' AND json_valid(data) THEN json_extract(data, '$.blobIds') END AS ids
         FROM run_items WHERE rowid > ? ORDER BY rowid LIMIT ?`, [walk.row, size]);
      for (const row of rows) for (const file of filesOf(row)) note(db, file, row);
      const last = rows.at(-1);
      const whole = rows.length < size;
      if (last || whole !== walk.whole) {
        kv.set(NS, WALK, { row: last?.r ?? walk.row, id: last?.id ?? walk.id, whole }, clock.now());
      }
      return rows.length;
    });
    if (read < size) return true;
    size = stepSize(size, performance.now() - started, 500);
    await pause();
  }
  return false;
}

function filesOf(row: Pick<Row, 'out' | 'ids'>): Set<string> {
  const ids: unknown[] = [row.out];
  try {
    const list: unknown = typeof row.ids === 'string' ? JSON.parse(row.ids) : row.ids;
    if (Array.isArray(list)) ids.push(...list);
  } catch { /* no list: it names nothing */ }
  return new Set(ids.filter((id): id is string => typeof id === 'string' && id !== ''));
}

/** A journal row can add a use of an output, never make an output of a file. Called in the same transaction as the reading. */
function note(db: Db, fileId: string, row: Row): void {
  if (!isOutput(db, fileId)) return;
  db.run(
    `INSERT INTO tool_outputs (file_id, item_id, at) VALUES (?, ?, ?)
     ON CONFLICT(file_id, item_id) DO NOTHING`,
    [fileId, row.id, Math.max(1, row.at)],
  );
}
