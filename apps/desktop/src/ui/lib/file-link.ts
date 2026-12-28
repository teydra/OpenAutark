// A stored file over a phone's link to a PC: it comes in pieces of at most 1 MiB, a lost connection only makes it wait, and a file
// over the size limit is refused in words.
// Owns: the pieces (files.piece), how long a read without a new byte goes on, and the words for a file that is too large.
// Never: decides which file is read or where it stays (files.ts, pwa/kept-files.ts), or holds more than one piece in the script's memory.

import type { ParamsOf, ResultOf } from '../../shared/api/methods.ts';
import { againIn, PACE } from '../../shared/flow/again.ts';
import { fileSize } from './format.ts';
import { rpc } from './rpc.ts';

/** Bytes as whole megabytes, the number a size limit is named with. */
export function megabytes(bytes: number): number {
  return Math.round(bytes / (1024 * 1024));
}

/** "25.5 MB, over the 25 MB limit" – the words every refusal for size uses. */
export function overLimit(size: number, max: number): string {
  return `${fileSize(size)}, over the ${megabytes(max)} MB limit`;
}

/** A read refused for the file's size: asking again changes nothing. */
export class FileTooLarge extends Error {
  constructor(size: number, max: number) {
    super(`This file is ${overLimit(size, max)}.`);
    this.name = 'FileTooLarge';
  }
}

/** A read over the link with no new byte for this long ends (the connection to the company's devices is lost). */
export const GIVE_UP_MS = 120_000;
type PieceRpc = { call(method: 'files.piece', params: ParamsOf<'files.piece'>): Promise<ResultOf<'files.piece'>> };
/** What a read over the link waits with (tests give their own clock). `enough`: the file came another way, no further piece is asked for. */
export interface PieceDeps { rpc: PieceRpc; wait(ms: number): Promise<void>; now(): number; enough?: () => boolean }
/** The wait between two tries. The connection's return ends it: a file someone waits for does not come up to 30 s after it (24.12.2026). */
const pause = (ms: number) => new Promise<void>((done) => {
  const go = () => { clearTimeout(timer); off(); done(); };
  const off = rpc.onOpen(go);
  const timer = setTimeout(go, ms);
});
export const PIECES: PieceDeps = { rpc, wait: pause, now: () => Date.now() };
/** A refusal that asking again would not change (the file is not there, or not for this person). */
export const settled = (error: unknown): boolean => ['not_found', 'forbidden', 'bad_request'].includes(String((error as { code?: unknown })?.code));

/** A fixed limit, or the check for every reader of one shared download. Throws before the bytes are decoded. */
type ReadLimit = number | ((size: number) => void);

/**
 * identity-sync P8: on a phone's link a stored file comes in pieces of at most 1 MiB (one frame each, files.piece), up to
 * `max` bytes, each handed to `take` as it arrives (false: no more wanted). A lost connection does not lose it (main
 * 1.12.2026, an 8 MiB attachment that never arrived): a piece that fails is asked for again at its offset after the one
 * waiting rule's link pace, what arrived stays, and only no new byte for GIVE_UP_MS – or a refusal – ends it. `progress`
 * hears the share that arrived.
 */
export async function piecesOverLink(fileId: string, max: ReadLimit, take: (bytes: Uint8Array<ArrayBuffer>, file: { mime: string; size: number }) => boolean | void,
  progress?: (ratio: number) => void, deps: PieceDeps = PIECES): Promise<void> {
  let tries = 0;
  let moved = deps.now();
  for (let offset = 0; ;) {
    if (deps.enough?.()) throw new Error('The file came another way.');
    let piece: ResultOf<'files.piece'>;
    try {
      piece = await deps.rpc.call('files.piece', { id: fileId, offset });
    } catch (error) {
      if (settled(error) || deps.now() - moved >= GIVE_UP_MS) throw error;
      await deps.wait(againIn(++tries, PACE.link));
      continue;
    }
    if (typeof max === 'function') max(piece.size);
    else if (piece.size > max) throw new FileTooLarge(piece.size, max);
    const binary = atob(piece.data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    offset += bytes.length;
    if (!bytes.length && offset < piece.size) throw new Error('The file ended early.');
    tries = 0; moved = deps.now();
    if (take(bytes, piece) === false) return;
    progress?.(piece.size ? Math.min(1, offset / piece.size) : 1);
    if (offset >= piece.size) return;
  }
}

/** The whole file over the link as one Blob (each piece becomes a Blob at once, so the script's own memory holds one piece). */
export async function readOverLink(fileId: string, max: ReadLimit, progress?: (ratio: number) => void, deps: PieceDeps = PIECES): Promise<Blob> {
  const parts: Blob[] = [];
  let mime = '';
  await piecesOverLink(fileId, max, (bytes, file) => { parts.push(new Blob([bytes])); mime = file.mime; }, progress, deps);
  return new Blob(parts, { type: mime });
}

type Reader = { max: number; progress(ratio: number): void; over(): boolean; resolve(blob: Blob): void; reject(error: unknown): void };
interface Download { size?: number; readers: Set<Reader>; finish(blob: Blob): void }

/**
 * One whole-file read per file on this page. The remaining allowance for fetching ahead, a preview and a save can
 * all have different limits. The first piece tells us the size: refuse only the readers it rules out, before decoding.
 * A local copy that arrives first still costs nothing. A stop leaves any other readers going.
 */
export function sharedReads(keep: (id: string, blob: Blob) => Promise<void>) {
  const running = new Map<string, Download>();

  function start(id: string, first: Reader): Download {
    const readers = new Set([first]);
    const read: Download = { readers, finish(blob) {
      if (running.get(id) !== read) return;
      running.delete(id);
      for (const one of readers) one.resolve(blob);
      readers.clear();
      void keep(id, blob);
    } };
    running.set(id, read);
    const enough = () => {
      if (running.get(id) !== read) return true;
      for (const one of readers) if (!one.over()) return false;
      running.delete(id); // the next request starts a new read
      return true;
    };
    const check = (size: number) => {
      read.size = size;
      for (const one of readers) if (size > one.max) {
        readers.delete(one);
        one.reject(new FileTooLarge(size, one.max));
      }
      if (enough()) throw new Error('No reader is waiting for this file.');
    };
    const progress = (ratio: number) => { for (const one of readers) if (!one.over()) one.progress(ratio); };
    void readOverLink(id, check, progress, { ...PIECES, enough }).then(read.finish, (error: unknown) => {
      if (running.get(id) === read) running.delete(id);
      for (const one of readers) one.reject(error);
      readers.clear();
    });
    return read;
  }

  return (id: string, max: number, progress: (ratio: number) => void, over: () => boolean, local: Promise<Blob>) =>
    new Promise<Blob>((resolve, reject) => {
      const reader = { max, progress, over, resolve, reject };
      const read = running.get(id);
      if (read?.size !== undefined && read.size > max) { reject(new FileTooLarge(read.size, max)); return; }
      if (read) read.readers.add(reader);
      const joined = read ?? start(id, reader);
      void local.then(joined.finish);
    });
}
