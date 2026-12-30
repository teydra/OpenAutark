// Repository for `files` (metadata of content-addressed blobs; id = sha256 of the bytes).
// Owns: SQL and row↔FileRef mapping, the text cache column, deleting a row (MM6: only
// Blobs.remove calls it, once the blob is gone). Never: touches blob bytes or decides whether
// a file may go (files/cleanup.ts and files/references.ts do).

import type { Db, Row } from '../db/database.ts';
import type { FileRef } from '../../shared/model/system.ts';
import { readStored } from '../../shared/voice/heard.ts';
import { compact, nul, optNumber } from './rows.ts';

/** Length of the text head exposed on FileRef (the full cached text stays in the row). */
export const PREVIEW_HEAD = 400;

/** A recording's cached text is what was heard, its notes with it (shared/voice/heard.ts); any other file's is the text itself. */
export const isSound = (mime: string): boolean => /^(?:audio|video)\//i.test(mime);

function toFile(row: Row): FileRef {
  const stored = row.text_preview;
  const text = typeof stored === 'string' && isSound(String(row.mime)) ? readStored(stored).text : stored;
  return compact({
    id: String(row.id),
    name: String(row.name),
    mime: String(row.mime),
    size: Number(row.size),
    createdAt: Number(row.created_at),
    textPreview: typeof text === 'string' && text ? text.slice(0, PREVIEW_HEAD) : undefined,
    width: optNumber(row.width),
    height: optNumber(row.height),
    durationMs: optNumber(row.duration_ms),
  });
}

export class FileRepo {
  private readonly db: Db;
  constructor(db: Db) { this.db = db; }

  get(id: string): FileRef | undefined {
    const row = this.db.get('SELECT * FROM files WHERE id = ?', [id]);
    return row ? toFile(row) : undefined;
  }

  /** Inserts metadata once; an existing row (same content) is kept – only a plain ZIP takes the name and type of a later Office upload. */
  insert(file: FileRef): FileRef {
    this.db.run(
      `INSERT INTO files (id, name, mime, size, created_at, text_preview, width, height, duration_ms)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, mime = excluded.mime
       WHERE files.mime = 'application/zip' AND excluded.mime LIKE 'application/vnd.openxmlformats-officedocument.%'`,
      [file.id, file.name, file.mime, file.size, file.createdAt, nul(file.width), nul(file.height), nul(file.durationMs)],
    );
    return this.get(file.id)!;
  }

  /** The same bytes, stored first as a tool's output, are now a file somebody made: its name, type and time are that file's. */
  takeOver(id: string, name: string, mime: string, at: number): FileRef {
    this.db.run('UPDATE files SET name = ?, mime = ?, created_at = ? WHERE id = ?', [name, mime, at, id]);
    return this.get(id)!;
  }

  /**
   * Cached extracted text: undefined = not extracted yet, '' = extracted, nothing readable.
   */
  cachedText(id: string): string | undefined {
    const row = this.db.get<{ text_preview: string | null }>('SELECT text_preview FROM files WHERE id = ?', [id]);
    return row?.text_preview ?? undefined;
  }

  setText(id: string, text: string): void {
    this.db.run('UPDATE files SET text_preview = ? WHERE id = ?', [text, id]);
  }

  /** Forgets the cached text: the file reads as not extracted (not heard) yet. */
  clearText(id: string): void {
    this.db.run('UPDATE files SET text_preview = NULL WHERE id = ?', [id]);
  }

  addRefs(id: string, delta: number): void {
    this.db.run('UPDATE files SET refs = MAX(0, refs + ?) WHERE id = ?', [delta, id]);
  }

  /** Deletes the metadata row (its `media` row follows by the foreign key). True when it existed. */
  remove(id: string): boolean {
    return this.db.run('DELETE FROM files WHERE id = ?', [id]).changes > 0;
  }
}
