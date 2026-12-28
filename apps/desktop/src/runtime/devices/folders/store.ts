// What this device knows of the synced folders: their members (a name, a path per device), the row of every member at every
// path (table folder_files), and for the members it runs itself the folder's marks and the placements begun. Members, their
// state and their rows travel (sync/kinds/folders.ts); the rest stays here. A phone's copy is run by the PC the phone hangs off,
// so of that one the marks and the read stamps travel too: the next PC goes on where this one left off (takeOver).
// A row and its line in the change list are written in one transaction, so no change is known here and never sent.
// Owns: these records. Never: decides, or touches a file.

import type { Db } from '../../db/database.ts';
import { KvRepo } from '../../store/kv.ts';
import type { Changed } from '../sync/kinds/kind.ts';
import type { Row, Rows, Vv } from './core.ts';

export const MEMBERS = 'folders';
export const FILES = 'folder_files';

/** One device's copy of a folder: where it lies; `through`: the PC that reaches it (a phone's). Every set-up makes a member with an id of its own, so what was known of an earlier one never counts again. */
export interface Member { name: string; device: string; path: string; through?: string }
/** How a member's own device sees it: why it rests (`hold`; `away`: its phone is not connected), how many files it still has to read while that takes a while, how many paths cannot travel from there, how many files have to come but cannot now (`stuck`, with the first one's reason), and of a phone's copy the marks of its root. */
export interface MemberState { hold?: string; away?: true; reading?: number; problems: number; stuck?: { files: number; why: string }; marks?: string[] }
/** A placement that has begun: the row it makes, what was there before and where that went. */
export interface Note extends Row { expect: string; aside: string }
/** The marks a member's root may carry (two only while a new one is written). */
export interface Link { marks: string[] }

/** What the engine needs of the records: the side of one member. */
export interface MemberStore {
  readonly me: string;
  tx<T>(fn: () => T): T;
  /** The rows of the present members at a path. */
  rows(rel: string): Rows;
  /** Their rows at just these paths, in one query. */
  batch(paths: readonly string[]): Iterable<Rows>;
  /** The paths where the present members do not all hold the same, with their rows; a stretch of the folder at a time (an empty one too): who walks them gives way in between. */
  open(): Iterable<ReadonlyMap<string, Rows>>;
  /** My rows: the content and the stamp it was last read with. */
  mine(at?: readonly string[]): Map<string, { sha: string; seen: string }>;
  put(rel: string, row: Row, seen: string): void;
  seen(rel: string, stamp: string): void;
  /** My paths that hold a content, as last read; those still to be read once more come last (who takes it checks the hash). */
  holding(sha: string): string[];
  link(): Link | undefined;
  setLink(link: Link): void;
  /** Forgets my rows: the folder is linked as for the first time. */
  relink(link: Link): void;
  notes(): Map<string, Note>;
  note(rel: string, note: Note | undefined): void;
  say(state: MemberState): void;
}

/** About how many rows one question about a folder reads: one about 75,000 files holds the whole app for seconds. */
const STRETCH = 500;
/** Some of a folder's paths in their order: those after `after`, up to `to` (none: to the last one). */
interface Stretch { after: string; to: string | undefined }
/** What a stretch holds: the rows of its open paths, and how many files each member has there. */
export interface Standing { open: Map<string, Map<string, Row>>; files: Map<string, number> }

interface Line { member: string; sha: string; size: number; at: number; vv: string }
const rowOf = (line: Line): Row => ({ sha: line.sha, size: Number(line.size), at: Number(line.at), vv: JSON.parse(line.vv) as Vv });

export class FolderStore {
  /** Tells the sync of a change here (its kinds hand it in). Before that nothing can be written: it would never be sent. */
  changed: Changed = () => { throw new Error('No sync listens to the folder records yet.'); };
  private readonly db: Db;
  private readonly kv: KvRepo;
  private readonly now: () => number;

  constructor(db: Db, now: () => number) {
    this.db = db;
    this.kv = new KvRepo(db);
    this.now = now;
  }

  /** Every folder with its members. */
  folders(): Map<string, Map<string, Member>> {
    const out = new Map<string, Map<string, Member>>();
    for (const { key, value } of this.kv.list<Member>('folders.member')) {
      const [folder, member] = key.split('/');
      if (!out.has(folder)) out.set(folder, new Map());
      out.get(folder)!.set(member, value);
    }
    return out;
  }

  members(folder: string): Map<string, Member> {
    return new Map(this.kv.list<Member>('folders.member', `${folder}/`).map(({ key, value }) => [key.slice(folder.length + 1), value]));
  }

  member(folder: string, member: string): Member | undefined { return this.kv.get<Member>('folders.member', `${folder}/${member}`); }
  state(folder: string, member: string): MemberState | undefined { return this.kv.get<MemberState>('folders.state', `${folder}/${member}`); }
  setMember(folder: string, member: string, value: Member): void { this.kv.set('folders.member', `${folder}/${member}`, value, this.now()); }
  setState(folder: string, member: string, value: MemberState): void { this.kv.set('folders.state', `${folder}/${member}`, value, this.now()); }
  /** Whether this device has linked the member's folder before. */
  linked(folder: string, member: string): boolean { return this.kv.has('folders.link', `${folder}/${member}`); }
  /** Whether a member was here and left: it never comes back, so nothing that still arrives of it counts. */
  left(folder: string, member: string): boolean {
    return Boolean(this.db.get<{ gone: number }>('SELECT gone FROM feed WHERE kind = ? AND id = ?', [MEMBERS, `${folder}/${member}`])?.gone);
  }
  memberKeys(): string[] {
    return [...this.kv.list('folders.member').map(({ key }) => key), ...this.kv.list('folders.state').map(({ key }) => `${key}/state`)];
  }

  /**
   * The phone of this member hangs off `me` now: from here on this device runs it, from the marks the PC before left off at
   * (without any the folder is linked anew). What was begun here in an earlier time is over.
   */
  takeOver(folder: string, member: string, me: string): void {
    const key = `${folder}/${member}`;
    const marks = this.state(folder, member)?.marks;
    this.db.tx(() => {
      this.setMember(folder, member, { ...this.member(folder, member)!, through: me });
      this.changed(MEMBERS, key);
      if (marks) this.kv.set('folders.link', key, { marks }, this.now()); else this.kv.delete('folders.link', key);
      for (const note of this.kv.list('folders.note', `${key}/`)) this.kv.delete('folders.note', note.key);
    });
  }

  /** A member left: all that is known of it goes, its files stay where they are. */
  dropMember(folder: string, member: string): void {
    const key = `${folder}/${member}`;
    this.db.tx(() => {
      for (const ns of ['folders.member', 'folders.state', 'folders.link']) this.kv.delete(ns, key);
      for (const note of this.kv.list('folders.note', `${key}/`)) this.kv.delete('folders.note', note.key);
      this.db.run('DELETE FROM folder_files WHERE folder = ? AND member = ?', [folder, member]);
      // Every device forgets for itself, so nothing is sent. The newest line stays: a change takes the number after it.
      this.db.run(`DELETE FROM feed WHERE ((kind = ? AND id > ? AND id < ?) OR (kind = ? AND id = ?)) AND seq < (SELECT MAX(seq) FROM feed)`,
        [FILES, `${key}/`, `${key}0`, MEMBERS, `${key}/state`]);
    });
  }

  row(folder: string, member: string, rel: string): Row | undefined {
    const line = this.db.get<Line>('SELECT * FROM folder_files WHERE folder = ? AND rel = ? AND member = ?', [folder, rel, member]);
    return line && rowOf(line);
  }

  /** A row as it travels: a phone's with the stamp it was last read with, so another PC need not read the file again. */
  sent(folder: string, member: string, rel: string): (Row & { seen?: string }) | undefined {
    const line = this.db.get<Line & { seen: string }>('SELECT * FROM folder_files WHERE folder = ? AND rel = ? AND member = ?', [folder, rel, member]);
    return line && { ...rowOf(line), ...(line.seen && this.member(folder, member)?.through ? { seen: line.seen } : {}) };
  }

  setRow(folder: string, member: string, rel: string, row: Row, seen = ''): void {
    this.db.run(
      `INSERT INTO folder_files (folder, member, rel, sha, size, at, vv, seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (folder, rel, member) DO UPDATE SET sha = excluded.sha, size = excluded.size, at = excluded.at, vv = excluded.vv, seen = excluded.seen`,
      [folder, member, rel, row.sha, Math.round(row.size), Math.round(row.at), JSON.stringify(row.vv), seen],
    );
  }

  dropRow(folder: string, member: string, rel: string): void {
    this.db.run('DELETE FROM folder_files WHERE folder = ? AND rel = ? AND member = ?', [folder, rel, member]);
  }

  rowKeys(): string[] {
    return this.db.all<{ id: string }>("SELECT folder || '/' || member || '/' || rel AS id FROM folder_files").map(({ id }) => id);
  }

  /** Check a bounded number of rows, not a bounded number of gaps: usually none are missing.
   *  Resume in primary-key order without keeping a SQLite reader open between pages. */
  *missingPages(): Generator<string[]> {
    const limit = 256;
    let after = ['', '', ''];
    for (;;) {
      const rows = this.db.all<{ folder: string; rel: string; member: string; missing: number }>(
        `SELECT folder, rel, member, NOT EXISTS (SELECT 1 FROM feed
            WHERE kind = '${FILES}' AND id = f.folder || '/' || f.member || '/' || f.rel) AS missing
         FROM folder_files f WHERE (folder, rel, member) > (?, ?, ?) ORDER BY folder, rel, member LIMIT ?`, [...after, limit]);
      yield rows.filter(row => row.missing).map(row => `${row.folder}/${row.member}/${row.rel}`);
      if (rows.length < limit) return;
      const last = rows[rows.length - 1]!;
      after = [last.folder, last.rel, last.member];
    }
  }

  /** The rows of a path, of the present members only. */
  rows(folder: string, rel: string): Rows {
    const members = this.members(folder);
    const lines = this.db.all<Line>('SELECT * FROM folder_files WHERE folder = ? AND rel = ? ORDER BY member', [folder, rel]);
    return new Map(lines.filter((line) => members.has(line.member)).map((line) => [line.member, rowOf(line)]));
  }

  private *stretches(folder: string): Generator<Stretch> {
    for (let after = ''; ;) {
      const to = this.db.get<{ rel: string }>('SELECT rel FROM folder_files WHERE folder = ? AND rel > ? ORDER BY rel LIMIT 1 OFFSET ?', [folder, after, STRETCH])?.rel;
      yield { after, to };
      if (to === undefined) return;
      after = to;
    }
  }

  private inStretch<T>(what: string, folder: string, { after, to }: Stretch, rest: string, params: Array<string | number> = []): T[] {
    const end = to === undefined ? [] : [to];
    return this.db.all<T>(`SELECT ${what} FROM folder_files WHERE folder = ? AND rel > ?${end.length ? ' AND rel <= ?' : ''} ${rest}`, [folder, after, ...end, ...params]);
  }

  /** The paths of a stretch where these members do not all hold the same – with another content, or with none where one has a file –, with their rows. */
  private openIn(folder: string, stretch: Stretch, members: readonly string[]): Standing['open'] {
    const open: Standing['open'] = new Map(this.inStretch<{ rel: string }>('rel', folder, stretch, `AND member IN (${members.map(() => '?').join(', ')})
      GROUP BY rel HAVING COUNT(DISTINCT sha) > 1 OR (COUNT(*) < ? AND MAX(sha) <> '') ORDER BY rel`, [...members, members.length]).map(({ rel }) => [rel, new Map()]));
    if (open.size) { // read in one go: asking for each path takes ten times as long, and there may be thousands
      for (const line of this.inStretch<Line & { rel: string }>('*', folder, stretch, 'ORDER BY rel, member')) if (members.includes(line.member)) open.get(line.rel)?.set(line.member, rowOf(line));
    }
    return open;
  }

  /** The open paths of a folder with the rows of its members, a stretch at a time. */
  *open(folder: string): Generator<Standing['open']> {
    const members = [...this.members(folder).keys()];
    for (const stretch of this.stretches(folder)) yield this.openIn(folder, stretch, members);
  }

  /** How a folder stands with these members, a stretch at a time. */
  *standing(folder: string, members: readonly string[]): Generator<Standing> {
    for (const stretch of this.stretches(folder)) {
      const open = this.openIn(folder, stretch, members);
      const files = this.inStretch<{ member: string; n: number }>('member, COUNT(*) AS n', folder, stretch, "AND sha <> '' GROUP BY member");
      yield { open, files: new Map(files.map(({ member, n }) => [member, Number(n)])) };
    }
  }

  of(folder: string, me: string): MemberStore {
    const key = `${folder}/${me}`;
    const said = (rel: string, gone = false) => this.changed(FILES, `${key}/${rel}`, gone);
    /** A member that left writes nothing any more, also when a placement was still under way. */
    const write = <T>(fn: () => T): T => this.db.tx(() => {
      if (!this.member(folder, me)) throw new Error('This folder is no longer synced here.');
      return fn();
    });
    return {
      me,
      tx: (fn) => this.db.tx(fn),
      rows: (rel) => this.rows(folder, rel),
      batch: (paths) => {
        const members = this.members(folder);
        const grouped = new Map<string, Map<string, Row>>();
        const lines = this.db.all<Line & { rel: string }>('SELECT f.* FROM json_each(?) p CROSS JOIN folder_files f WHERE f.folder = ? AND f.rel = p.value',
          [JSON.stringify(paths), folder]);
        for (const line of lines) if (members.has(line.member)) {
          const rows = grouped.get(line.rel) ?? new Map<string, Row>();
          rows.set(line.member, rowOf(line));
          grouped.set(line.rel, rows);
        }
        return grouped.values();
      },
      open: () => this.open(folder),
      mine: (at) => {
        type Own = { rel: string; sha: string; seen: string };
        const select = 'SELECT rel, sha, seen FROM json_each(?) p CROSS JOIN folder_files WHERE folder = ? AND member = ?';
        // Two seeks per name on (folder, rel, member): itself and everything beginning with that name and a slash.
        const paths = JSON.stringify(at);
        const rows = at ? this.db.all<Own>(`${select} AND rel = p.value UNION ALL ${select} AND rel > p.value || '/' AND rel < p.value || '0'`,
          [paths, folder, me, paths, folder, me]) : this.db.all<Own>('SELECT rel, sha, seen FROM folder_files WHERE folder = ? AND member = ?', [folder, me]);
        return new Map(rows.map(({ rel, sha, seen }) => [rel, { sha, seen }]));
      },
      put: (rel, row, seen) => write(() => { this.setRow(folder, me, rel, row, seen); said(rel); }),
      seen: (rel, stamp) => { this.db.run('UPDATE folder_files SET seen = ? WHERE folder = ? AND rel = ? AND member = ?', [stamp, folder, rel, me]); },
      holding: (sha) => this.db.all<{ rel: string }>("SELECT rel FROM folder_files WHERE folder = ? AND member = ? AND sha = ? ORDER BY seen = ''", [folder, me, sha]).map(({ rel }) => rel),
      link: () => this.kv.get<Link>('folders.link', key),
      setLink: (link) => write(() => this.kv.set('folders.link', key, link, this.now())),
      relink: (link) => write(() => {
        const mine = this.db.all<{ rel: string }>('SELECT rel FROM folder_files WHERE folder = ? AND member = ?', [folder, me]);
        this.db.run('DELETE FROM folder_files WHERE folder = ? AND member = ?', [folder, me]);
        for (const { rel } of mine) said(rel, true);
        for (const note of this.kv.list('folders.note', `${key}/`)) this.kv.delete('folders.note', note.key);
        this.kv.set('folders.link', key, link, this.now());
      }),
      notes: () => new Map(this.kv.list<Note>('folders.note', `${key}/`).map((note) => [note.key.slice(key.length + 1), note.value])),
      note: (rel, note) => { if (note) write(() => this.kv.set('folders.note', `${key}/${rel}`, note, this.now())); else this.kv.delete('folders.note', `${key}/${rel}`); },
      say: (how) => write(() => {
        const marks = this.member(folder, me)?.through && this.kv.get<Link>('folders.link', key)?.marks;
        const state = marks ? { ...how, marks } : how;
        if (JSON.stringify(this.state(folder, me)) === JSON.stringify(state)) return;
        this.setState(folder, me, state);
        this.changed(MEMBERS, `${key}/state`);
      }),
    };
  }
}
