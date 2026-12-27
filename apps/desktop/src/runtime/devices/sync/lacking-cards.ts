// The cards (`files` rows) a pull still lacks: a row it took names a stored file this device knows nothing of. The other side
// sends the cards a row names ahead of it (serve.ts needs), but keeps the card of a tool's full answer to itself otherwise, so
// one that did not come along is asked for by its id (`retry`), as a line that could not be read is.
// Not every such word in a text is a file (a checksum looks the same): each is asked for once in a run, then let go.
// Owns: which cards to ask for and what did not fit. Never: asks another device or writes a file.

import type { Db } from '../../db/database.ts';
import { KvRepo } from '../../store/kv.ts';
import type { Wire } from './kinds/kind.ts';
import { POSITION_NS, type Position } from './position.ts';
import { filesNamed } from './serve.ts';

export class LackingCards {
  private readonly db: Db;
  private readonly kv: KvRepo;
  private readonly prefix: string;
  private readonly sought = new Set<string>();

  constructor(db: Db, peer: string, retry: Position['retry']) {
    this.db = db;
    this.kv = new KvRepo(db);
    this.prefix = `cards/${encodeURIComponent(peer)}/`;
    for (const [kind, id] of retry) if (kind === 'files') this.sought.add(id); // also on the first answer after a restart
  }

  /** In the position's transaction: spend the places left by failed and skipped lines on older cards first. One key per
   *  waiting id keeps a large backlog out of both the position and the request; moving a batch never rewrites the rest. */
  next(rows: readonly Wire[], again: Position['retry'], most: number, at: number, samePerson: boolean) {
    for (const [kind, id] of again) if (kind === 'files') {
      this.sought.add(id);
      this.kv.delete(POSITION_NS, this.prefix + id); // already in the next request
    }
    const room = most - again.length;
    const retry: Position['retry'] = [];
    const missing = (id: string) => !this.db.get('SELECT 1 FROM files WHERE id = ?', [id]);
    const waiting = room > 0 ? this.db.all<{ key: string }>(
      'SELECT key FROM kv WHERE ns = ? AND key >= ? AND key < ? ORDER BY key LIMIT ?',
      [POSITION_NS, this.prefix + '0', this.prefix + 'g', room], // hex ids
    ) : [];
    for (const { key } of waiting) {
      this.kv.delete(POSITION_NS, key);
      const id = key.slice(this.prefix.length);
      this.sought.add(id);
      if (missing(id)) retry.push(['files', id]); // the card may have arrived another way
    }
    let left = room - waiting.length;
    for (const row of rows) {
      if (!row?.s) continue;
      for (const id of filesNamed(row, samePerson)) {
        if (this.sought.has(id)) continue;
        this.sought.add(id);
        if (!missing(id)) continue;
        if (left > 0) { retry.push(['files', id]); left--; }
        else this.kv.insert(POSITION_NS, this.prefix + id, true, at);
      }
    }
    return { retry, drained: waiting.length > 0 };
  }
}
