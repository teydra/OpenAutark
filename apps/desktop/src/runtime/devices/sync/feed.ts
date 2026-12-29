// The change list of this device: the one thing linked devices sync from. Table `feed` holds one line per synced thing
// (kind, id): `seq` – its place in this device's list (every change moves it to the end), `at` and `by` – when and on
// which device that change was made (the newest wins), `gone` – it was removed. Table rows are noted by TEMP triggers on
// this connection, so no write is missed, whoever makes it; everything that is no table row (secrets, settings, files …)
// is noted with `touch` when its content hash changed. Another device asks for "the lines after my position" (pull.ts).
// `l` is a logical time: a local change takes one more than the largest this device holds, so a device that comes back
// with an old copy does not roll back what the others changed meanwhile, whatever its clock says (feedback 3B932279).
// Owns: the table and its triggers. Never: sends, applies or decides access.

import { createHash, randomUUID } from 'node:crypto';
import { movedSources, stampMover } from '../../../shared/stamp.ts';
import type { Db } from '../../db/database.ts';
import { KvRepo } from '../../store/kv.ts';
import type { Kind } from './kinds/kind.ts';
import { waitsRenamed } from './read-marks.ts';
import { markEarlier } from './agent-setup.ts';
import { TABLES, type Table } from './tables.ts';

/** Only PCs that exchange lists again before taking renamed rows get this suffix (serve.ts). */
export const moveOf = (epoch: string): string | undefined => epoch.split('.moved.')[1];

export interface Entry { kind: string; id: string; seq: number; l: number; at: number; by: string; gone: boolean; h: string }
export interface Version { l: number; at: number; by: string; gone?: boolean; h?: string }

export interface FeedRow { kind: string; id: string; seq: number; l: number; at: number; by: string; gone: number; h: string }
type Row = FeedRow;
export const entry = (row: Row): Entry => ({ kind: row.kind, id: row.id, seq: Number(row.seq), l: Number(row.l), at: Number(row.at), by: row.by, gone: Boolean(row.gone), h: row.h });

/** A stable hash of a JSON value (object keys sorted) – what tells a real change from an event that changed nothing. */
export function hashOf(value: unknown): string {
  const stable = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(stable);
    if (!item || typeof item !== 'object') return item;
    return Object.fromEntries(Object.keys(item).sort().map((key) => [key, stable((item as Record<string, unknown>)[key])]));
  };
  return createHash('sha1').update(JSON.stringify(stable(value) ?? null)).digest('hex');
}

/** In a line's `h`, where a hash stands otherwise: its row was removed on this PC as old (`keptOld`). */
export const OLD = 'old';

// These two kinds describe folders between PCs, never a change on the phone (kinds/folders.ts).
const OUTSIDE_FOLDERS = "AND kind NOT IN ('folders', 'folder_files')";
// Device views and notifications use different Feed instances on the same connection.
const folderRuns = new WeakMap<Db, { after: number; through: number }>();
const NEXT = '(SELECT COALESCE(MAX(seq), 0) + 1 FROM feed)';
const CLOCK = '(SELECT COALESCE(MAX(l), 0) + 1 FROM feed)';
const SELF = "COALESCE((SELECT id FROM devices WHERE self = 1), '')";

/** The statement of a trigger body: the line of (kind, key) moves to the end of the list with this change. */
const note = (kind: string, key: string, gone: 0 | 1, where = 'true') =>
  `INSERT INTO feed (kind, id, seq, l, at, by, gone) SELECT '${kind}', ${key}, ${NEXT}, ${CLOCK}, feed_now(), ${SELF}, ${gone} WHERE ${where}
     ON CONFLICT (kind, id) DO UPDATE SET seq = excluded.seq, l = excluded.l, at = excluded.at, by = excluded.by, gone = excluded.gone;`;

/** The statement for a row that went on this PC only (Feed.hereOnly, Table.dropsHere). */
const hereOnly = (kind: string, key: string) => `UPDATE feed SET gone = 0, l = 0, at = 0, by = '' WHERE kind = ${kind} AND id = ${key};`;

export class Feed {
  private readonly db: Db;
  private readonly now: () => number;
  /** How often ids moved: an answer asked for before that names what has another id here by now (pull.ts). */
  moves = 0;

  constructor(db: Db, now: () => number) {
    this.db = db;
    this.now = now;
  }

  get(kind: string, id: string): Entry | undefined {
    const row = this.db.get<Row>('SELECT * FROM feed WHERE kind = ? AND id = ?', [kind, id]);
    return row ? entry(row) : undefined;
  }

  /** The position of the newest change. */
  latest(): number {
    return Number(this.db.get<{ seq: number | null }>('SELECT MAX(seq) AS seq FROM feed')?.seq ?? 0);
  }

  /** The kinds that have lines. */
  names(): string[] {
    return this.db.all<{ kind: string }>('SELECT DISTINCT kind FROM feed').map((row) => row.kind);
  }

  /** Evidence of a past scan on a PC from before progress was recorded. */
  fromStart(kind: string, by: string): boolean {
    return this.db.get('SELECT 1 FROM feed WHERE kind = ? AND (l = 0 OR by <> ?) LIMIT 1', [kind, by]) !== undefined;
  }

  /** The logical time of the next local change. */
  clock(): number {
    return Number(this.db.get<{ l: number | null }>('SELECT MAX(l) AS l FROM feed')?.l ?? 0) + 1;
  }

  /** The lines after position `seq`, oldest first; with `kinds`, only theirs. */
  after(seq: number, limit: number, kinds?: ReadonlySet<string>): Entry[] {
    const only = kinds ? `AND kind IN (${[...kinds].map(() => '?').join(', ')})` : '';
    return this.db.all<Row>(`SELECT * FROM feed WHERE seq > ? ${only} ORDER BY seq LIMIT ?`, [seq, ...(kinds ?? []), limit]).map(entry);
  }

  /** Every line of one kind. */
  of(kind: string): Entry[] {
    return this.db.all<Row>('SELECT * FROM feed WHERE kind = ? ORDER BY seq', [kind]).map(entry);
  }

  /** What of a kind has no line. One query for all of it: asked one by one, 137,000 synced files kept a start waiting 10 to 18 s. */
  unlisted(kind: Pick<Kind, 'name' | 'keys' | 'unlisted'>): string[] {
    if (kind.unlisted) return kind.unlisted();
    const held = new Set(this.db.all<{ id: string }>('SELECT id FROM feed WHERE kind = ?', [kind.name]).map(({ id }) => id));
    return kind.keys().filter((key) => !held.has(key));
  }

  // A phone can stay at the same place for hours while a folder is indexed. Check only the new part of a
  // known folder-only stretch. Every change goes to a new seq; nothing can be added in the middle.
  onlyFolders(after: number, through: number): boolean {
    const known = folderRuns.get(this.db);
    const extend = known && known.after <= after && after <= known.through && known.through <= through;
    const start = extend ? known.through : after;
    if (start >= through) return true;
    const other = this.db.get(`SELECT 1 FROM feed WHERE seq > ? AND seq <= ? ${OUTSIDE_FOLDERS} LIMIT 1`, [start, through]);
    if (other) return false;
    // A rolled-back folder write can give its sequence number to the next chat.
    if (!this.db.raw.isTransaction) folderRuns.set(this.db, { after: extend ? known.after : after, through });
    return true;
  }

  /** How many lines follow position `seq`. */
  count(seq: number, skipFolders = false): number {
    if (skipFolders && this.onlyFolders(seq, this.latest())) return 0;
    return Number(this.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM feed WHERE seq > ? ${skipFolders ? OUTSIDE_FOLDERS : ''}`, [seq])?.n ?? 0);
  }

  /** Whether more than `n` lines follow position `seq`. */
  more(seq: number, n: number): boolean {
    return this.db.get('SELECT 1 FROM feed WHERE seq > ? LIMIT 1 OFFSET ?', [seq, n]) !== undefined;
  }

  /** Writes the line of (kind, id) as given, at the end of the list. */
  put(kind: string, id: string, version: Version): void {
    this.db.run(
      `INSERT INTO feed (kind, id, seq, l, at, by, gone, h) VALUES (?, ?, ${NEXT}, ?, ?, ?, ?, ?)
       ON CONFLICT (kind, id) DO UPDATE SET seq = excluded.seq, l = excluded.l, at = excluded.at, by = excluded.by, gone = excluded.gone, h = excluded.h`,
      [kind, id, version.l, version.at, version.by, version.gone ? 1 : 0, version.h ?? ''],
    );
  }

  /** A local change of a thing that is no table row: noted when its hash or removal differs from its line (`own`: with a version of its own count, Kind.since). */
  touch(kind: string, id: string, change: { gone: boolean; h: string; by: string; wasHere?: boolean; confirm?: boolean }, own?: (old: Entry | undefined) => Pick<Version, 'l' | 'at' | 'by'>): boolean {
    const old = this.get(kind, id);
    if (old && change.confirm) {
      // A late watcher names a first save. Promote only this PC's own, still matching baseline.
      if (old.l !== 0 || old.by !== change.by || old.gone || old.h !== change.h) return false;
    } else if (old ? old.h === change.h && old.gone === change.gone : change.gone && !change.wasHere) return false;
    this.put(kind, id, { l: this.clock(), at: this.now(), ...change, ...own?.(old) });
    return true;
  }

  /** The line of (kind, id) says what is here now, under the version it has: nothing is sent by it. */
  settle(kind: string, id: string, h: string): void {
    this.db.run('UPDATE feed SET h = ? WHERE kind = ? AND id = ?', [h, kind, id]);
  }

  /** The row of `id` went on this PC only (a plan's twin, accounts/twins.ts): its line tells nobody of it, and any version from another PC wins. The line stays, so no number of this list is given twice. */
  hereOnly(kind: string, id: string): void {
    this.db.run(hereOnly('?', '?'), [kind, id]);
  }

  /** `remove` takes the rows of `ids` from this PC because they are old (chat/old-lines.ts), in the caller's transaction: their lines tell nobody and stay as the memory that they were here, so apply.ts takes none of them again. Each keeps the version it had: nothing was changed, and a Delete from a PC that still has the row has to win. */
  keptOld(kind: string, ids: readonly string[], remove: () => void): void {
    const these = `kind = ? AND id IN (${ids.map(() => '?').join(', ')})`;
    const had = this.db.all<Row>(`SELECT * FROM feed WHERE ${these}`, [kind, ...ids]);
    remove();
    this.db.run(`UPDATE feed SET gone = 0, h = ? WHERE ${these}`, [OLD, kind, ...ids]);
    for (const { id, l, at, by } of had) this.db.run('UPDATE feed SET l = ?, at = ?, by = ? WHERE kind = ? AND id = ?', [l, at, by, kind, id]);
  }

  /**
   * The row of `id` went here and no other device needs to hear of it: its line goes too. Only the newest number has to stay
   * in the list, because a device may hold it as its position; such a line stays as `hereOnly` leaves it. Call it in the
   * transaction that removes the row, before anything else is noted.
   */
  forget(kind: string, id: string): void {
    const line = this.get(kind, id);
    if (!line) return;
    // Where the removal moved the line to a new end, the number before it was the newest: some other line must hold that one.
    const held = line.gone
      ? this.db.get('SELECT 1 FROM feed WHERE seq = ?', [line.seq - 1])
      : this.db.get('SELECT 1 FROM feed WHERE seq > ? LIMIT 1', [line.seq]);
    if (held) this.db.run('DELETE FROM feed WHERE kind = ? AND id = ?', [kind, id]);
    else this.hereOnly(kind, id);
  }

  /** What hung on `id` here went with it, and `id` is back: the lines of `kinds` stay, but whatever another PC has for them now wins, also under the version they had. */
  giveWay(kinds: readonly string[], id: string): void {
    for (const kind of kinds) this.db.run("UPDATE feed SET gone = 0, l = -1, at = 0, by = '', h = '' WHERE kind = ? AND id = ?", [kind, id]);
  }

  /** Sends lines again (same version): the ids of `kinds` that are `id` or start with `id:`; without one, all. */
  bump(kinds: readonly string[], id = ''): void {
    this.db.run(
      `UPDATE feed SET seq = n.s FROM (
         SELECT kind, id, (SELECT MAX(seq) FROM feed) + ROW_NUMBER() OVER (ORDER BY seq) AS s FROM feed
          WHERE kind IN (${kinds.map(() => '?').join(', ')}) AND (? = '' OR id = ? OR substr(id, 1, ?) = ?)
       ) n WHERE feed.kind = n.kind AND feed.id = n.id`,
      [...kinds, id, id, id.length + 1, `${id}:`],
    );
  }

  /**
   * Another PC's version `l` of the plan `id` (or of a chat's read marks), which stays as it is here: nothing is sent, but the next change made here goes above it.
   * Kept as a line of its own below place 0, before every position, so no other device is ever told of it. Also when this list is
   * further already: a change of that plan from another PC of this person may still be behind `l` (apply.ts).
   */
  past(id: string, l: number): void {
    if (l <= this.passed(id)) return;
    this.db.run("INSERT INTO feed (kind, id, seq, l, at) VALUES ('clock', ?, (SELECT MIN(COALESCE(MIN(seq), 0), 0) - 1 FROM feed), ?, 0) ON CONFLICT (kind, id) DO UPDATE SET l = excluded.l", [id, l]);
  }

  /** The largest version of `id` that `past` was told of, 0 without one. */
  passed(id: string): number {
    return this.get('clock', id)?.l ?? 0;
  }

  /**
   * Sends the lines of a chat's messages again (same version), in their order. Also for a chat that gets a later time (tables.ts):
   * it stands where a round through the chats (chats-first.ts) may have passed already, and the ordinary run leaves its lines
   * to that round; at the end of the list they are sent whatever the round has seen.
   */
  bumpChat(chat: string): void {
    this.db.run(
      `UPDATE feed SET seq = n.s FROM (
         SELECT f.id, (SELECT MAX(seq) FROM feed) + ROW_NUMBER() OVER (ORDER BY f.seq) AS s
           FROM messages m JOIN feed f ON f.kind = 'messages' AND f.id = m.id WHERE m.conversation_id = ?
       ) n WHERE feed.kind = 'messages' AND feed.id = n.id`,
      [chat],
    );
  }

  /** The id of this list: a device that holds a position in another one starts from zero. */
  epoch(): string {
    const kv = new KvRepo(this.db);
    let epoch = kv.get<string>('sync.feed', 'epoch');
    if (!epoch) kv.set('sync.feed', 'epoch', (epoch = randomUUID()), this.now());
    return epoch;
  }

  /**
   * What a PC's list id ends in once lines took new ids here (serve.ts). A line that PC waits to ask for again is named by
   * its old id (position.ts), and a renamed line keeps its place: only a read from the start still brings it. Not for a
   * phone, which keeps its rows by id and would show a renamed one twice.
   */
  movedMark(): string {
    const mark = new KvRepo(this.db).get<string>('sync.feed', 'moved');
    return mark ? `.moved.${mark}` : '';
  }

  /**
   * Ids that moved to new numbers (runtime/numbers onMoved). Their lines have the new id already, at their place: the rewrite
   * goes through this table too (restamp.ts). A read mark that waits for its message waits on (read-marks.ts). A chat made at
   * the very time of another one can stand on the other side of it by now, where a round through the chats (chats-first.ts)
   * has passed already: its lines go out at the end of the list (bumpChat).
   */
  renamed(ids: ReadonlyArray<readonly [string, string]>): void {
    this.moves++; // also when nothing here stands under an old id yet: an answer on its way can still name one
    if (!ids.length) return;
    new KvRepo(this.db).set('sync.feed', 'moved', randomUUID(), this.now()); // also distinct after restoring a backup
    waitsRenamed(this.db, stampMover(movedSources(ids))); // by the numbers: the line a mark waits for is no row here, so `ids` does not name it
    const arrived = new Set(ids.map(([, to]) => to));
    const twins = this.db.all<{ id: string }>('SELECT id FROM conversations WHERE created_at IN (SELECT created_at FROM conversations GROUP BY created_at HAVING COUNT(*) > 1)');
    for (const { id } of twins) if (arrived.has(id)) this.bumpChat(id);
  }

  /** Lines for rows written before (the first start, a repair by hand): the time the row itself says, so the newer side wins. */
  private addRows(table: Table, ids: string, params: string[]): void {
    const key = table.key ?? 'id';
    const all = this.db.all<{ name: string }>(`PRAGMA table_info(${table.name})`).map((column) => column.name);
    const at = all.includes('updated_at') ? 'COALESCE(t.updated_at, 0)' : all.includes('created_at') ? 'COALESCE(t.created_at, 0)' : '0';
    this.db.run(
      `INSERT INTO feed (kind, id, seq, l, at, by, gone)
       SELECT ?, t.${key}, (SELECT COALESCE(MAX(seq), 0) FROM feed) + ROW_NUMBER() OVER (ORDER BY ${all.includes('created_at') ? 't.created_at, ' : ''}t.${key}), ${at}, ${at}, '', 0
         FROM ${table.name} t WHERE t.${key} IN (${ids})`,
      [table.name, ...params],
    );
  }

  /** The rows of the large tables that watch() left for later: each step looks at one page, adds the lines that are missing and says how many. */
  *missingRows(): Generator<number> {
    const limit = 256;
    for (const table of TABLES) {
      if (!table.large) continue;
      const key = table.key ?? 'id';
      for (let after = ''; ;) {
        const rows = this.db.all<{ id: string; missing: number }>(
          `SELECT k.${key} AS id, NOT EXISTS (SELECT 1 FROM feed f WHERE f.kind = ? AND f.id = k.${key}) AS missing
             FROM ${table.name} k WHERE k.${key} > ? ORDER BY k.${key} LIMIT ?`, [table.name, after, limit]);
        const missing = rows.filter((row) => row.missing).map((row) => row.id);
        if (missing.length) this.addRows(table, 'SELECT value FROM json_each(?)', [JSON.stringify(missing)]);
        yield missing.length;
        if (rows.length < limit) break;
        after = rows[rows.length - 1]!.id;
      }
    }
  }

  /**
   * Notes every change of the shared tables from now on (TEMP triggers: this connection only) and adds the rows that have
   * no line yet, with the time the row says. Returns the off switch.
   */
  watch(): () => void {
    this.db.raw.function('feed_now', () => this.now());
    const names: string[] = [];
    const trigger = (name: string, when: string, body: string) => {
      this.db.exec(`DROP TRIGGER IF EXISTS temp.${name}; CREATE TEMP TRIGGER ${name} ${when} BEGIN ${body} END;`);
      names.push(name);
    };
    const changed = (columns: readonly string[]) => columns.map((column) => `OLD."${column}" IS NOT NEW."${column}"`).join(' OR ');
    // A removal carries no row. Keep the identity in its feed line (note preserves h), also for
    // cascades: by the time a child goes, the parent row has already gone but its line is still here.
    // A task and its room can arrive or leave in either order. Only the gap needs a separate mark.
    trigger('feed_room_waits', 'BEFORE DELETE ON main.tasks',
      `INSERT OR REPLACE INTO kv (ns, key, value, updated_at)
       SELECT 'sync.room', chat_ref, OLD.created_at, feed_now() FROM conversations WHERE id = OLD.id;`);
    trigger('feed_task_here', 'AFTER INSERT ON main.tasks',
      "DELETE FROM kv WHERE ns = 'sync.room' AND key = (SELECT chat_ref FROM conversations WHERE id = NEW.id);");
    trigger('feed_room_changed', 'AFTER UPDATE OF chat_ref ON main.conversations WHEN OLD.chat_ref <> NEW.chat_ref',
      "DELETE FROM kv WHERE ns = 'sync.room' AND key = OLD.chat_ref;");
    // A standalone child removal needs the same proof as a cascade, even if the other PC
    // has since adopted a different opening of this task.
    const identity = (row: 'OLD' | 'c') => `'chat:' || ${row}.created_at || ':' || ${row}.chat_ref || COALESCE(
      (SELECT ':' || created_at FROM tasks WHERE id = ${row}.id),
      (SELECT ':' || value FROM kv WHERE ns = 'sync.room' AND key = ${row}.chat_ref), '')`;
    trigger('feed_chat_removal', 'BEFORE DELETE ON main.conversations',
      `UPDATE feed SET h = ${identity('OLD')} WHERE kind = 'conversations' AND id = OLD.id;
       DELETE FROM kv WHERE ns = 'sync.room' AND key = OLD.chat_ref;`);
    for (const table of TABLES) {
      const key = table.key ?? 'id';
      const all = this.db.all<{ name: string }>(`PRAGMA table_info(${table.name})`).map((column) => column.name);
      const skipped = new Set([key, ...(table.skip ?? []), ...(table.soft ?? [])]);
      const columns = all.filter((column) => !skipped.has(column));
      trigger(`feed_ins_${table.name}`, `AFTER INSERT ON main.${table.name}`, note(table.name, `NEW.${key}`, 0));
      if (columns.length) trigger(`feed_upd_${table.name}`, `AFTER UPDATE OF ${columns.map((column) => `"${column}"`).join(', ')} ON main.${table.name} WHEN ${changed(columns)}`, note(table.name, `NEW.${key}`, 0));
      const removed = table.dropsHere ? hereOnly(`'${table.name}'`, `OLD.${key}`) : note(table.name, `OLD.${key}`, 1);
      // A task can be deleted without ever opening its room. Its own beginning survives in the removal.
      const taskMark = table.name === 'tasks' ? `UPDATE feed SET h = 'task:' || OLD.created_at WHERE kind = 'tasks' AND id = OLD.id;` : '';
      const chatMark = table.name === 'messages' || table.name === 'chat_notes'
        ? `UPDATE feed SET h = COALESCE(
             (SELECT ${identity('c')} FROM conversations c WHERE c.id = OLD.conversation_id),
             (SELECT h FROM feed WHERE kind = 'conversations' AND id = OLD.conversation_id AND h GLOB 'chat:*'), '')
           WHERE kind = '${table.name}' AND id = OLD.${key};` : '';
      trigger(`feed_del_${table.name}`, `AFTER DELETE ON main.${table.name}`, removed + taskMark + chatMark);
      // The ids are compared first, from the index alone: reading 226,000 files with their previews kept every start 5 s.
      // Even that index takes 4 s from a cold disk, so a large table waits for missingRows. Not at its very first start:
      // there the files come before the messages that show them.
      if (table.large && this.db.get('SELECT 1 FROM feed WHERE kind = ? LIMIT 1', [table.name])) continue;
      this.addRows(table, `SELECT k.${key} FROM ${table.name} k WHERE NOT EXISTS (SELECT 1 FROM feed f WHERE f.kind = ? AND f.id = k.${key})`, [table.name]);
    }
    markEarlier(this.db, this.now);
    // A chat travels with its members, the owner's read marks as their own line.
    const chat = (row: string) => `EXISTS (SELECT 1 FROM conversations WHERE id = ${row}.conversation_id)`;
    trigger('feed_ins_members', 'AFTER INSERT ON main.members', note('conversations', 'NEW.conversation_id', 0, chat('NEW')));
    trigger('feed_upd_members', `AFTER UPDATE OF kind, role, joined_at, left_at ON main.members WHEN ${changed(['kind', 'role', 'joined_at', 'left_at'])}`, note('conversations', 'NEW.conversation_id', 0, chat('NEW')));
    trigger('feed_del_members', 'AFTER DELETE ON main.members', note('conversations', 'OLD.conversation_id', 0, chat('OLD')));
    trigger('feed_read_members', "AFTER UPDATE OF read_seq ON main.members WHEN OLD.read_seq IS NOT NEW.read_seq AND NEW.kind <> 'agent'", note('reads', 'NEW.conversation_id', 0, chat('NEW')));
    return () => { for (const name of names) this.db.exec(`DROP TRIGGER IF EXISTS temp.${name}`); };
  }
}
