// The one file engine (rebuild identity-sync P7, 30.11.2026; plan §3.6): every file that moves between linked devices
// moves here, in pieces of at most PIECE (B-077: one piece is one frame on the link, so neither a message nor a keepalive
// ping waits long behind it), checked by its sha256, grown in one temp file and put in place by the one writer (writer.ts).
// An asker says how large the next piece may be (Pace: a slow way gets small ones), that it unpacks one, and what it has
// of the file already; a side from before that ignores it and sends whole pieces from the start.
// - pull: the bytes of a file by its sha256 from the first holder that has them – each holder is one way of tryWays
//   (runtime/flow/ways.ts): one that fails, cannot be reached, announces another size or sends other bytes is passed
//   and its temp file removed. `place` (the caller's, under its root's conflict rule) then puts the checked file in
//   place – or drops it, or throws to keep the file here; whatever is left of the temp file goes. With `part` a pull that
//   broke off goes on where it stopped.
// - pullBytes: the same into memory, for a sealed root (browser:<agent>) whose bytes never touch a disk unsealed.
// - pullPiece: one piece of a file that is fetched bit by bit (sync/lane.ts).
// - readPiece / pieceOf: one piece for another device – of a file never through a link (lstat), never past its end.
// - pushPieces / appendPiece: a pushed file (devices.send_file) – the sender's pieces one after the other, the receiver's
//   each following the last one; after a dropped link the sender goes on from the bytes the receiver holds (recover).
// Owns: pieces, pulls and pushes. Never: decides which paths may be read or written, which device holds what or what
// wins (the roots and their callers do), or logs content.

import { createHash } from 'node:crypto';
import { appendFile, lstat, open, rm, stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import { deflateRaw, inflateRaw } from 'node:zlib';
import { WorkforceError } from '../../../shared/errors.ts';
import { tryWays } from '../../flow/ways.ts';
import { hashFile } from './scan.ts';

/** B-077: 1 MiB (was 4) – the most one piece of any file that moves between devices has. */
export const PIECE = 1024 * 1024;
/** The least an asker makes do with, and what it asks for first. */
const LEAST = 16 * 1024;
const FIRST = 64 * 1024;
/** A piece that took less is followed by one twice as large, one that took longer by half of it. */
const QUICK_MS = 500;
const SLOW_MS = 1500;
const [pack, unpack] = [promisify(deflateRaw), promisify(inflateRaw)];

/**
 * One piece as it travels: base64 bytes (`z`: packed) and the whole file's size. `from`: it starts there, because what the
 * asker has (PieceAsk.grown) is how this file begins.
 */
export interface Piece { data: string; size: number; z?: 1; from?: number }

/** What an asker says besides the offset: the most bytes it wants, that it unpacks, and what it has when it asks for the start. */
export interface PieceAsk { most?: number; z?: 1; grown?: { size: number; sha: string } }

/** A device that may have a file: `get` asks it for the piece at `offset`. */
export interface Holder { readonly name: string; get(offset: number, ask: PieceAsk): Promise<unknown> }

export type PullJob = PullFrom & (
  /** A free temp name to grow the file in (writer.ts tempBeside, or a root's own temp folder). */
  | { temp(): string; readonly part?: undefined }
  /** Or the one temp file of this content: what a pull that broke off left there counts, and stays. */
  | { readonly part: string });

interface PullFrom {
  readonly sha: string;
  /** The file's size when known: a holder that announces another one is passed at its first piece. */
  readonly size?: number;
  /** Who may have it, the first asked first. */
  readonly holders: readonly Holder[];
  /** Puts the checked temp file in place; false: dropped (this version is in place already). Throwing keeps the file here. */
  place(temp: string): Promise<boolean | void> | boolean | void;
}

/** The size of the next piece on one way, by how long the last ones took. */
export class Pace {
  most = FIRST;
  private readonly top: number;
  constructor(top = PIECE) { this.top = top; }
  took(ms: number): void {
    if (ms < QUICK_MS) this.most = Math.min(this.top, this.most * 2);
    else if (ms > SLOW_MS) this.most = Math.max(LEAST, this.most / 2);
  }
}

/** What another device's request says about the piece it wants, as far as it makes sense. */
export function pieceAsk(params: Record<string, unknown>): PieceAsk {
  const { most, z } = params;
  const grown = (params.offset === 0 ? params.grown : undefined) as PieceAsk['grown'] | null;
  return {
    ...(Number.isSafeInteger(most) ? { most: Math.max(LEAST, Math.min(PIECE, most as number)) } : {}),
    ...(z === 1 ? { z } : {}),
    ...(grown && Number.isSafeInteger(grown.size) && grown.size > 0 && typeof grown.sha === 'string' ? { grown: { size: grown.size, sha: grown.sha } } : {}),
  };
}

/** `bytes` as a piece, packed when the asker unpacks and that saves something. */
async function pieceWith(bytes: Buffer, size: number, ask: PieceAsk, from?: number): Promise<Piece> {
  const packed = ask.z && bytes.length ? await pack(bytes) : bytes;
  const smaller = packed.length < bytes.length * 0.95;
  return { data: (smaller ? packed : bytes).toString('base64'), size, ...(smaller ? { z: 1 } : {}), ...(from === undefined ? {} : { from }) };
}

/** The piece of `file` at `offset` (base64) with the file's size; undefined when it is no file (a link is none). */
export async function readPiece(file: string, offset: number, ask: PieceAsk = {}): Promise<Piece | undefined> {
  if (!(await lstat(file).catch(() => undefined))?.isFile()) return undefined;
  const handle = await open(file, 'r');
  try {
    const { size } = await handle.stat();
    const { grown } = ask;
    const from = grown && grown.size <= size && await hashFile(file, grown.size) === grown.sha ? grown.size : undefined;
    const at = from ?? offset;
    const buffer = Buffer.alloc(Math.max(0, Math.min(ask.most ?? PIECE, size - at)));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, at);
    return await pieceWith(buffer.subarray(0, bytesRead), size, ask, from);
  } finally {
    await handle.close();
  }
}

/** The piece of `bytes` (held in memory: a sealed root's state) at `offset`. */
export const pieceOf = (bytes: Buffer, offset: number, ask: PieceAsk = {}): Promise<Piece> => pieceWith(bytes.subarray(offset, offset + (ask.most ?? PIECE)), bytes.length, ask);

/**
 * One piece from a holder, unpacked: its bytes, where they start and how large the file is there. `offset`: the bytes that
 * are here. `grown`, asked with the start alone: what is here of an older version; `at` says whether the file goes on from it.
 */
export async function pullPiece(get: Holder['get'], offset: number, pace: Pace, grown?: PieceAsk['grown']): Promise<{ at: number; bytes: Buffer; size: number }> {
  const began = performance.now();
  const older = offset ? undefined : grown;
  const piece = await get(offset, { most: pace.most, z: 1, ...(older ? { grown: older } : {}) }).finally(() => pace.took(performance.now() - began)) as Partial<Piece> | undefined;
  if (typeof piece?.data !== 'string' || typeof piece.size !== 'number') throw new Error('not a file piece');
  const bytes = Buffer.from(piece.data, 'base64');
  return { at: older && piece.from === older.size ? older.size : offset, bytes: piece.z ? await unpack(bytes, { maxOutputLength: PIECE }) : bytes, size: piece.size };
}

/** Hands every piece `get` returns to `put` until the file is whole. `have`: the bytes here already; `size`: the one it must have; `max`: the most it may have. */
async function pullPieces(get: Holder['get'], put: (bytes: Buffer) => Promise<void>, { have = 0, size, max = Infinity }: { have?: number; size?: number; max?: number }): Promise<void> {
  const pace = new Pace();
  for (let offset = have; ;) {
    const piece = await pullPiece(get, offset, pace);
    if ((size !== undefined && piece.size !== size) || piece.size > max) throw new Error('another file is there');
    await put(piece.bytes);
    offset += piece.bytes.length;
    if (offset >= piece.size || !piece.bytes.length) return;
  }
}

/** Pulls the file from the first holder whose bytes hash to `sha` and lets `place` put it in place; false: place dropped it. Throws NoWay (each holder's miss) or what `place` threw. */
export async function pull(job: PullJob): Promise<boolean> {
  const { value: temp } = await tryWays(job.holders.map((holder) => ({
    name: holder.name,
    run: async () => {
      const temp = job.part === undefined ? job.temp() : job.part;
      let whole = false;
      try {
        const have = job.part ? (await stat(temp).catch(() => undefined))?.size : undefined;
        await pullPieces((offset, ask) => holder.get(offset, ask), (bytes) => appendFile(temp, bytes, { mode: 0o600 }), { have, size: job.size });
        whole = true;
        if (await hashFile(temp) !== job.sha) throw new Error('other bytes arrived');
        return temp;
      } catch (error) {
        if (whole || !job.part) await rm(temp, { force: true }).catch(() => undefined);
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
      await pullPieces((offset, ask) => holder.get(offset, ask), async (bytes) => { chunks.push(bytes); }, job);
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
  const pace = new Pace();
  for (let offset = 0; ;) {
    signal?.throwIfAborted();
    const bytes = await read(offset, Math.max(0, Math.min(pace.most, size - offset)));
    const last = offset + bytes.length >= size;
    const piece = { offset, data: bytes.toString('base64'), total: size, last };
    const began = performance.now();
    let answer: T;
    try {
      answer = await put(piece).finally(() => pace.took(performance.now() - began));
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
