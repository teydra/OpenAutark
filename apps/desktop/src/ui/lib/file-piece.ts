// One piece of a file at any place in it (at most 1 MiB), for a view that reads a file where the person looks instead of
// whole (workspace/long-text): a stored file (files.piece) or a file at its path, here or on a linked PC (files.piecePath).
// A lost connection does not end it: the piece is asked for again after the one waiting rule's link pace, as
// piecesOverLink (files.ts) does for a file read from its start. A linked PC that is off says so at once.
// A stored file a phone keeps is read from the phone (pwa/kept-files.ts), and a text opened there is kept behind its first
// piece (25.12.2026, the owner: what was opened on the phone opens again without a connection). The view and the load behind
// it share one set of pieces: no byte comes twice, and nothing is asked for once the view is closed.
// Owns: that one read, and on a phone the pieces of one open text up to PREVIEW_MAX. Never: holds pieces of anything else (long-text/bytes.ts does).

import '../../shared/api/methods-files.ts'; // files.piecePath's shape (module augmentation)
import { PACE, againIn } from '../../shared/flow/again.ts';
import { holdsFile, keepFile, keptFile, wouldKeep } from '../pwa/kept-files.ts';
import { onPhoneLink } from '../pwa/phone-link.ts';
import { base64Bytes } from './base64.ts';
import { PIECES } from './file-link.ts';
import { GIVE_UP_MS, PREVIEW_MAX, type PieceDeps } from './files.ts';
import type { RpcError } from './rpc-error.ts';
import { rpc } from './rpc.ts';

/** Bytes of a file from one place on, and how large the whole file is; `mime` of a stored one. */
export type Piece = { bytes: Uint8Array; size: number; mime?: string };
type Clock = Pick<PieceDeps, 'wait' | 'now'>;
/** As much as one answer of files.piece holds. */
const PIECE_BYTES = 1024 * 1024;
const DEPS: PieceDeps & { rpc: typeof rpc } = { rpc, wait: (ms) => new Promise((done) => { setTimeout(done, ms); }), now: () => Date.now() };
/** Refusals that asking again would not change: the file is not there, no file, or not for this person. */
const SETTLED = ['not_found', 'forbidden', 'bad_request', 'conflict'];
const refused = (error: unknown): boolean => SETTLED.includes(String((error as Partial<RpcError> | undefined)?.code));
/** What a view says at once: a refusal, or the runtime's answer that the file's PC is offline. */
const settled = (error: unknown): boolean => refused(error) || (error as Partial<RpcError> | undefined)?.data?.details?.reachable === false;

/** The answer of `ask`, over every lost connection. `wanted` false (the view closed) ends the tries, as GIVE_UP_MS without an answer does. */
async function piece(ask: () => Promise<{ data: string; size: number; mime?: string }>, wanted: () => boolean, deps: Clock): Promise<Piece> {
  const since = deps.now();
  for (let tries = 1; ; tries++) {
    let answer: Awaited<ReturnType<typeof ask>>;
    try {
      answer = await ask();
    } catch (error) {
      if (settled(error) || deps.now() - since >= GIVE_UP_MS) throw error;
      await deps.wait(againIn(tries, PACE.link));
      if (!wanted()) throw error;
      continue;
    }
    return { bytes: base64Bytes(answer.data), size: answer.size, ...(answer.mime ? { mime: answer.mime } : {}) };
  }
}

/** What the PC answers for `offset`, from the file itself: at most 1 MiB, and an empty piece at its end or past it. */
async function pieceOf(file: Blob, offset: number): Promise<Piece> {
  return { bytes: new Uint8Array(await file.slice(offset, offset + PIECE_BYTES).arrayBuffer()), size: file.size, mime: file.type };
}

/**
 * A stored file's bytes at `offset` and its whole size: in a phone app from the phone when it holds the file, else from the
 * PC. While the phone's storage is slow both are asked and the first one counts, as in readStored (files.ts).
 */
export async function pieceAt(id: string, offset: number, wanted: () => boolean = () => true, deps: PieceDeps = DEPS): Promise<Piece> {
  let slow = false;
  let came: (file: Blob) => void = () => undefined;
  const late = new Promise<Blob>((resolve) => { came = resolve; });
  const held = await keptFile(id, (file) => { slow = true; came(file); });
  if (held) return pieceOf(held, offset);
  const first = await Promise.race([late, piece(() => deps.rpc.call('files.piece', { id, offset }), () => !slow && wanted(), deps)]);
  return first instanceof Blob ? pieceOf(first, offset) : first;
}

/**
 * The pieces of a stored file whose `first` one is here, for the view that shows it, as long as `open` says it stands. In a
 * phone app a file a page loads by itself (PREVIEW_MAX) has one set of pieces for that view: each is asked for once, by the
 * view or by the load behind it, which fetches what is missing one after the other. Once all are here the phone keeps the
 * file. Nothing is loaded behind a file the phone holds already or would not keep.
 */
export function piecesAfter(id: string, first: Piece, open: () => boolean = () => true, deps: PieceDeps = PIECES): (offset: number, wanted: () => boolean) => Promise<Piece> {
  const { size } = first;
  if (!onPhoneLink() || size > PREVIEW_MAX) return async (offset, wanted) => (offset ? pieceAt(id, offset, wanted) : first);
  const pieces = new Map<number, Promise<Blob>>();
  let mime = first.mime ?? '';
  let behind = false;
  /** A whole piece: an answer that holds less of it is filled up. */
  const load = async (nr: number): Promise<Blob> => {
    const start = nr * PIECE_BYTES;
    const whole = Math.min(PIECE_BYTES, size - start);
    let held = new Blob(nr ? [] : [new Uint8Array(first.bytes)]);
    while (held.size < whole) {
      if (!open()) throw new Error('The view is closed.');
      const next = await pieceAt(id, start + held.size, open, deps);
      if (!next.bytes.length) throw Object.assign(new Error('The file ended early.'), { code: 'conflict' });
      mime ||= next.mime ?? '';
      held = new Blob([held, new Uint8Array(next.bytes)]).slice(0, whole);
    }
    return held;
  };
  const pieceNr = (nr: number): Promise<Blob> => {
    let one = pieces.get(nr);
    if (!one) {
      one = load(nr);
      pieces.set(nr, one);
      one.catch(() => { pieces.delete(nr); }); // the next ask tries again
    }
    return one;
  };
  const loadBehind = async (): Promise<void> => {
    if (!(await wouldKeep(size, mime)) || holdsFile(id)) return;
    const all: Blob[] = [];
    while (all.length * PIECE_BYTES < size) {
      if (!open()) return;
      try {
        all.push(await pieceNr(all.length));
      } catch (error) {
        if (refused(error)) return;
        if (open()) await deps.wait(PACE.link.max); // no connection, or the file's PC is off: it goes on when that is back
      }
    }
    await keepFile(id, new Blob(all, { type: mime }));
  };
  return async (offset) => {
    if (!behind) { behind = true; void loadBehind(); }
    if (!offset) return first;
    if (offset >= size) return { bytes: new Uint8Array(0), size };
    const held = await pieceNr(Math.floor(offset / PIECE_BYTES));
    return { bytes: new Uint8Array(await held.slice(offset % PIECE_BYTES).arrayBuffer()), size };
  };
}

/** The bytes at `offset` of the file at `path` (on the linked PC `device`, else this one) and its whole size now. */
export function piecePathAt(at: { path: string; device?: string }, offset: number, wanted: () => boolean, deps: { rpc: Pick<typeof rpc, 'call'> } & Clock = DEPS): Promise<Piece> {
  return piece(() => deps.rpc.call('files.piecePath', { path: at.path, offset, ...(at.device ? { device: at.device } : {}) }), wanted, deps);
}
