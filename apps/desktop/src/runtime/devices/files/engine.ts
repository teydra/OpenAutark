// The one file engine (rebuild identity-sync P7, 30.11.2026; plan §3.6): every file that moves between linked devices
// moves here, in pieces of at most PIECE (B-077: one piece is one frame on the link, so the 15 s keepalive pings never
// wait long behind it on a slow path), checked by its sha256, grown in one temp file and put in place by the one writer
// (writer.ts).
// - pull: the bytes of a file by its sha256 from the first holder that has them – each holder is one way of tryWays
//   (runtime/flow/ways.ts): one that fails, cannot be reached, announces another size or sends other bytes is passed
//   and its temp file removed. `place` (the caller's, under its root's conflict rule) then puts the checked file in
//   place – or drops it, or throws to keep the file here; whatever is left of the temp file goes.
// - pullBytes: the same into memory, for a sealed root (browser:<agent>) whose bytes never touch a disk unsealed.
// - readPiece / pieceOf: one piece for another device – of a file never through a link (lstat), never past its end.
// - pushPieces / appendPiece: a pushed file (devices.send_file) – the sender's pieces one after the other, the receiver's
//   each following the last one; after a dropped link the sender goes on from the bytes the receiver holds (recover).
// Owns: pieces, pulls and pushes. Never: decides which paths may be read or written, which device holds what or what
// wins (the roots and their callers do), or logs content.

import { createHash } from 'node:crypto';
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

/** The piece of `bytes` (held in memory: a sealed root's state) at `offset`. */
export const pieceOf = (bytes: Buffer, offset: number): Piece => ({ data: bytes.subarray(offset, offset + PIECE).toString('base64'), size: bytes.length });

/** Hands every piece `get` returns to `put` until the file is whole (`size`: the one it must have; `max`: the most it may have). */
async function pullPieces(get: (offset: number) => Promise<unknown>, put: (bytes: Buffer) => Promise<void>, size: number | undefined, max = Infinity): Promise<void> {
  for (let offset = 0; ;) {
    const piece = await get(offset) as Partial<Piece> | undefined;
    if (typeof piece?.data !== 'string' || typeof piece.size !== 'number') throw new Error('not a file piece');
    if ((size !== undefined && piece.size !== size) || piece.size > max) throw new Error('another file is there');
    const bytes = Buffer.from(piece.data, 'base64');
    await put(bytes);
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
        await pullPieces((offset) => holder.get(offset), (bytes) => appendFile(temp, bytes, { mode: 0o600 }), job.size);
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

/** The bytes of a file of at most `max` bytes by its sha256, into memory, from the first holder whose bytes hash to it. Throws NoWay. */
export async function pullBytes(job: { readonly sha: string; readonly size?: number; readonly max: number; readonly holders: readonly Holder[] }): Promise<Buffer> {
  const { value } = await tryWays(job.holders.map((holder) => ({
    name: holder.name,
    run: async () => {
      const chunks: Buffer[] = [];
      await pullPieces((offset) => holder.get(offset), async (bytes) => { chunks.push(bytes); }, job.size, job.max);
      const bytes = Buffer.concat(chunks);
      if (createHash('sha256').update(bytes).digest('hex') !== job.sha) throw new Error('other bytes arrived');
      return bytes;
    },
  })));
  return value;
}

/** One pushed piece: its place, its bytes (base64), the whole size and whether it is the last. */
export interface Pushed { offset: number; data: string; total: number; last: boolean }

/**
 * After a piece that failed (`error`): where the receiver stands – `offset`, the bytes it holds, to go on from there, or
 * `answer` when the file is complete there already. Throwing ends the push.
 */
export type Recover<T> = (error: unknown, piece: Pushed) => Promise<{ offset: number } | { answer: T }>;

/**
 * Sends `size` bytes in pieces of at most PIECE, one after the other (always at least one): `read` gives the bytes at an
 * offset, `put` sends a piece. Stops when `signal` aborts; a source that got shorter on the way ends it. `recover`
 * (R46: a link that dropped): a failed piece asks it where the receiver stands and goes on from there.
 */
export async function pushPieces<T>(size: number, read: (offset: number, length: number) => Promise<Buffer>, put: (piece: Pushed) => Promise<T>, signal?: AbortSignal, recover?: Recover<T>): Promise<{ answer: T; bytes: number }> {
  for (let offset = 0; ;) {
    signal?.throwIfAborted();
    const bytes = await read(offset, Math.max(0, Math.min(PIECE, size - offset)));
    const last = offset + bytes.length >= size;
    const piece = { offset, data: bytes.toString('base64'), total: size, last };
    let answer: T;
    try {
      answer = await put(piece);
    } catch (error) {
      if (!recover) throw error;
      const stand = await recover(error, piece);
      if ('answer' in stand) return { answer: stand.answer, bytes: size };
      if (stand.offset < 0 || stand.offset > offset + bytes.length) throw error; // the receiver holds what was never sent
      offset = stand.offset;
      continue;
    }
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
