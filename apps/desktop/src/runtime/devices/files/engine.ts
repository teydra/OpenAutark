// The one file engine (rebuild identity-sync P7, 30.11.2026; plan §3.6): every file that moves between linked devices
// moves here, in pieces of at most PIECE (B-077: one piece is one frame on the link, so the 15 s keepalive pings never
// wait long behind it on a slow path), checked by its sha256, grown in one temp file and put in place by the one writer
// (writer.ts).
// - pull: the bytes of a file by its sha256 from the first holder that has them – each holder is one way of tryWays
//   (runtime/flow/ways.ts): one that fails, cannot be reached, announces another size or sends other bytes is passed
//   and its temp file removed. `place` (the caller's, under its root's conflict rule) then puts the checked file in
//   place – or drops it, or throws to keep the file here; whatever is left of the temp file goes.
// - readPiece: one piece for another device – never through a link (lstat), never past the file.
// - pushPieces / appendPiece / Arrivals: a pushed file (devices.send_file, a browser state) – the sender's pieces one
//   after the other, the receiver's each following the last one (on disk, or in memory for a sealed root).
// Owns: pieces, pulls and pushes. Never: decides which paths may be read or written, which device holds what or what
// wins (the roots and their callers do), or logs content.

import { appendFile, lstat, open, rm, stat } from 'node:fs/promises';
import { WorkforceError } from '../../../shared/errors.ts';
import { tryWays } from '../../flow/ways.ts';
import { hashFile } from './scan.ts';

/** B-077: 1 MiB (was 4) – the one piece size of every file that moves between devices. */
export const PIECE = 1024 * 1024;

/** One piece as it travels: base64 bytes and the whole file's size. */
export interface Piece { data: string; size: number }

/** A device that may have a file: `get` asks it for the piece at `offset`. */
export interface Holder { readonly name: string; get(offset: number): Promise<unknown> }

export interface PullJob {
  readonly sha: string;
  /** The file's size when known: a holder that announces another one is passed at its first piece. */
  readonly size?: number;
  /** Who may have it, the first asked first. */
  readonly holders: readonly Holder[];
  /** A free temp name to grow the file in (writer.ts tempBeside, or a root's own temp folder). */
  temp(): string;
  /** Puts the checked temp file in place; false: dropped (this version is in place already). Throwing keeps the file here. */
  place(temp: string): Promise<boolean | void> | boolean | void;
}

/** The piece of `file` at `offset` (base64) with the file's size; undefined when it is no file (a link is none). */
export async function readPiece(file: string, offset: number): Promise<Piece | undefined> {
  if (!(await lstat(file).catch(() => undefined))?.isFile()) return undefined;
  const handle = await open(file, 'r');
  try {
    const { size } = await handle.stat();
    const buffer = Buffer.alloc(Math.max(0, Math.min(PIECE, size - offset)));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
    return { data: buffer.subarray(0, bytesRead).toString('base64'), size };
  } finally {
    await handle.close();
  }
}

/** Appends every piece `get` returns to `temp` (mode 0600) until the file is whole. */
async function pullPieces(temp: string, get: (offset: number) => Promise<unknown>, size: number | undefined): Promise<void> {
  for (let offset = 0; ;) {
    const piece = await get(offset) as Partial<Piece> | undefined;
    if (typeof piece?.data !== 'string' || typeof piece.size !== 'number') throw new Error('not a file piece');
    if (size !== undefined && piece.size !== size) throw new Error('another file is there');
    const bytes = Buffer.from(piece.data, 'base64');
    await appendFile(temp, bytes, { mode: 0o600 });
    offset += bytes.length;
    if (offset >= piece.size || !bytes.length) return;
  }
}

/** Pulls the file from the first holder whose bytes hash to `sha` and lets `place` put it in place; false: place dropped it. Throws NoWay (each holder's miss) or what `place` threw. */
export async function pull(job: PullJob): Promise<boolean> {
  const { value: temp } = await tryWays(job.holders.map((holder) => ({
    name: holder.name,
    run: async () => {
      const temp = job.temp();
      try {
        await pullPieces(temp, (offset) => holder.get(offset), job.size);
        if (await hashFile(temp) !== job.sha) throw new Error('other bytes arrived');
        return temp;
      } catch (error) {
        await rm(temp, { force: true }).catch(() => undefined);
        throw error;
      }
    },
  })));
  try {
    return (await job.place(temp)) !== false;
  } finally {
    await rm(temp, { force: true }).catch(() => undefined);
  }
}

/** One pushed piece: its place, its bytes (base64), the whole size and whether it is the last. */
export interface Pushed { offset: number; data: string; total: number; last: boolean }

/**
 * Sends `size` bytes in pieces of at most PIECE, one after the other (always at least one): `read` gives the bytes at an
 * offset, `put` sends a piece. Stops when `signal` aborts; a source that got shorter on the way ends it.
 */
export async function pushPieces<T>(size: number, read: (offset: number, length: number) => Promise<Buffer>, put: (piece: Pushed) => Promise<T>, signal?: AbortSignal): Promise<{ answer: T; bytes: number }> {
  for (let offset = 0; ;) {
    signal?.throwIfAborted();
    const bytes = await read(offset, Math.max(0, Math.min(PIECE, size - offset)));
    const last = offset + bytes.length >= size;
    const answer = await put({ offset, data: bytes.toString('base64'), total: size, last });
    offset += bytes.length;
    if (last) return { answer, bytes: offset };
    if (!bytes.length) throw new WorkforceError('conflict', 'The file got shorter while it was being sent.');
  }
}

/** Appends one pushed piece to `part`; it must follow the last one (`offset`: the bytes there so far). */
export async function appendPiece(part: string, offset: number, bytes: Buffer): Promise<void> {
  const have = (await stat(part).catch(() => undefined))?.size ?? 0;
  if (have !== offset) throw new WorkforceError('conflict', `This file piece does not follow the last one (${have} bytes so far).`);
  await appendFile(part, bytes);
}

/** Pushed files arriving in memory (a sealed root's bytes never touch the disk unsealed), at most `max` at once – the oldest unfinished one goes. */
export class Arrivals<M> {
  private readonly open = new Map<string, { meta: M; total: number; size: number; chunks: Buffer[] }>();
  private readonly max: number;
  private readonly what: string;

  /** `what` names a piece in a refusal ("browser state"). */
  constructor(max: number, what: string) {
    this.max = max;
    this.what = what;
  }

  /** One piece of the file `key` (`meta` is kept from its first); the whole bytes with its last, else undefined. */
  add(key: string, offset: number, total: number, data: string, meta: M): { bytes: Buffer; meta: M } | undefined {
    if (offset === 0) {
      while (this.open.size >= this.max) this.open.delete(this.open.keys().next().value!);
      this.open.set(key, { meta, total, size: 0, chunks: [] });
    }
    const entry = this.open.get(key);
    if (!entry || entry.size !== offset) { this.open.delete(key); throw new WorkforceError('bad_request', `A ${this.what} piece out of order.`); }
    const chunk = Buffer.from(data, 'base64');
    entry.chunks.push(chunk);
    entry.size += chunk.length;
    if (entry.size < entry.total) return undefined;
    this.open.delete(key);
    if (entry.size > entry.total) throw new WorkforceError('bad_request', `That is no ${this.what}.`);
    return { bytes: Buffer.concat(entry.chunks), meta: entry.meta };
  }
}
