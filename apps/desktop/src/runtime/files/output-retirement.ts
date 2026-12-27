// Takes one stored tool output off the disk for the clean-up (output-cleanup.ts), called by the store alone (store.ts: remove).
// Unlike a requested deletion, the clean-up can lose the file to a new owner while it waits for the disk. So nothing yields between
// the last ownership and path checks, taking the card and renaming its bytes within the same directory; unlinking the private name
// can take its time. That name is recorded first: even a crash during COMMIT leaves enough to restore or finish the move.
// From COMMIT on the file is gone: a copy that cannot be deleted yet (a virus scanner reads it) waits under its private name, holds
// up nothing and is tried again later.
// Owns: the moved copies and their rows. Never: decides that an output may go, or replaces a file it did not move.

import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, unlinkSync } from 'node:fs';
import { lstat, unlink } from 'node:fs/promises';
import path from 'node:path';
import type { Clock, Logger } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { FileRepo } from '../store/files.ts';
import { isOutput } from './tool-outputs.ts';

/** Only for automatic tool outputs. Both callbacks run in the transaction that removes the card. */
export interface OutputRemoval {
  unused(): boolean;
  forget(): void;
}

interface OutputRetirementDeps {
  db: Db;
  clock: Clock;
  log: Logger;
  repo: FileRepo;
  /** The blobs folder, and the place of one file in it (throws for what is no file id). */
  blobs: string;
  path(id: string): string;
  /** The same bytes are being stored right now. */
  writing(id: string): boolean;
  /** This file is being removed right now. */
  removing(id: string): boolean;
}

// Moved outputs, local and never a reference (named.ts). Key `<id>`: the move is under way, its bytes may have to come back.
// Key `<id>.<token>`: the card is gone for good and only the moved copy is left to delete – it never comes back by itself.
const RETIRING = 'files.retiring';
const MAX_RETIRING = 8; // moves under way at once; copies left to delete do not count, or a few held ones would end all clean-up
const RECOVER = 20; // rows looked at per try, the ones under way first
const RECOVER_MS = 10 * 60_000; // a copy another program held is tried again this much later, with the next output that goes

export class OutputRetirement {
  private readonly d: OutputRetirementDeps;
  private recovered = -Infinity; // when moved outputs were last looked after

  constructor(deps: OutputRetirementDeps) { this.d = deps; }

  /** False: somebody needs it, or stores it again, after all. Throws when the disk refuses; then everything is as it was. */
  async remove(id: string, output: OutputRemoval): Promise<boolean> {
    const { db, clock, log, repo } = this.d;
    const file = this.place(id);
    const before = await lstat(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return undefined;
    });
    if (this.d.writing(id)) return false;
    const token = randomUUID();
    const staged = file + '.' + token + '.retiring';
    const waste = id + '.' + token;
    const slot = db.run(
      `INSERT INTO kv (ns, key, value, updated_at) SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM kv WHERE ns = ? AND length(key) = 64) < ?
       ON CONFLICT DO NOTHING`,
      [RETIRING, id, JSON.stringify({ token }), clock.now(), RETIRING, MAX_RETIRING]);
    if (!slot.changes) return false;
    let moved = false;
    let removed: boolean;
    try {
      removed = db.tx(() => {
        if (!output.unused() || !isOutput(db, id) || db.get('SELECT 1 FROM media WHERE file_id = ?', [id])) return false;
        const now = lstatSync(this.place(id), { throwIfNoEntry: false });
        if (now?.ino !== before?.ino || now?.dev !== before?.dev || (now && !now.isFile())) throw new Error('Output changed on disk');
        if (lstatSync(staged, { throwIfNoEntry: false })) throw new Error('Retirement path occupied');
        if (!repo.remove(id)) return false;
        output.forget();
        const marked = db.run('UPDATE kv SET key = ? WHERE ns = ? AND key = ?', [waste, RETIRING, id]);
        if (!marked.changes) throw new Error('Missing retirement intent');
        if (now) { renameSync(file, staged); moved = true; }
        return true;
      });
    } catch (error) {
      // A failure to put it back must leave the intent and the bytes for the next start.
      if (moved) this.restore(id, staged);
      this.end(id);
      throw error;
    }
    if (!removed) { this.end(id); return false; }
    try {
      if (moved) await unlink(staged);
      this.end(waste);
    } catch (error) {
      log.info('old output is deleted later', { id, error: String(error) });
    }
    return true;
  }

  /** What a crash or another program's hold left unfinished, by its exact names – no scan, and one step: at the start and before a later output goes. */
  recover(): void {
    const { db, log, clock, repo } = this.d;
    if (Math.abs(clock.now() - this.recovered) < RECOVER_MS) return;
    this.recovered = clock.now();
    const rows = db.all<{ key: string; value: string }>(
      'SELECT key, value FROM kv WHERE ns = ? ORDER BY length(key), updated_at LIMIT ?', [RETIRING, RECOVER]);
    let left = 0, reason = '';
    for (const { key, value } of rows) {
      const id = key.slice(0, 64);
      if (this.d.removing(id)) continue; // under way right now
      try {
        const { token } = JSON.parse(value);
        if (typeof token !== 'string' || !/^[0-9a-f-]{36}$/.test(token)) throw new Error('Invalid retirement token');
        const staged = this.place(id) + '.' + token + '.retiring';
        const info = lstatSync(staged, { throwIfNoEntry: false });
        if (info) {
          if (!info.isFile()) throw new Error('Not a retired file');
          // Its card can be here again: then these are the bytes somebody wants, unless they were stored anew.
          if (key !== id && !repo.get(id)) unlinkSync(staged);
          else this.restore(id, staged);
        }
        this.end(key);
      } catch (error) {
        left++;
        reason = String(error);
        db.run('UPDATE kv SET updated_at = ? WHERE ns = ? AND key = ?', [clock.now(), RETIRING, key]); // the others have their turn first
      }
    }
    if (left) log.warn('moved outputs not finished', { files: left, error: reason });
  }

  /** No redirection of a shard (or of the blobs folder) into another directory. */
  private place(id: string): string {
    const file = this.d.path(id);
    for (const dir of [this.d.blobs, path.dirname(path.dirname(file)), path.dirname(file)]) {
      const info = lstatSync(dir, { throwIfNoEntry: false });
      if (info && !info.isDirectory()) throw new Error('Not a blob directory');
    }
    return file;
  }

  /** Back to its place. The same bytes stored again meanwhile make the moved copy spare; any other file there is never replaced. */
  private restore(id: string, staged: string): void {
    const file = this.place(id);
    const there = lstatSync(file, { throwIfNoEntry: false });
    if (!there) { renameSync(staged, file); return; }
    if (!there.isFile() || createHash('sha256').update(readFileSync(file)).digest('hex') !== id) throw new Error('Will not replace a new file during recovery');
    unlinkSync(staged);
  }

  private end(key: string): void {
    this.d.db.run('DELETE FROM kv WHERE ns = ? AND key = ?', [RETIRING, key]);
  }
}
