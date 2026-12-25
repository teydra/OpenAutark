// One piece of a file at any place in it (at most 1 MiB), for a view that reads a file where the person looks instead of
// whole (workspace/long-text): a stored file (files.piece) or a file at its path, here or on a linked PC (files.piecePath).
// A lost connection does not end it: the piece is asked for again after the one waiting rule's link pace, as
// piecesOverLink (files.ts) does for a file read from its start. A linked PC that is off says so at once.
// A stored file a phone keeps is read from the phone (pwa/kept-files.ts), and a text opened there is kept behind its first
// piece (25.12.2026, the owner: what was opened on the phone opens again without a connection).
// Owns: that one read, and that whole one behind it. Never: holds a view's pieces or reads on by itself (long-text/bytes.ts does both).

import '../../shared/api/methods-files.ts'; // files.piecePath's shape (module augmentation)
import { PACE, againIn } from '../../shared/flow/again.ts';
import { keptFile } from '../pwa/kept-files.ts';
import { onPhoneLink } from '../pwa/phone-link.ts';
import { base64Bytes } from './base64.ts';
import { GIVE_UP_MS, PREVIEW_MAX, readStored, type PieceDeps } from './files.ts';
import type { RpcError } from './rpc-error.ts';
import { rpc } from './rpc.ts';

/** Bytes of a file from one place on, and how large the whole file is. */
export type Piece = { bytes: Uint8Array; size: number };
type Clock = Pick<PieceDeps, 'wait' | 'now'>;
/** As much as one answer of files.piece holds. */
const PIECE_BYTES = 1024 * 1024;
const DEPS: PieceDeps & { rpc: typeof rpc } = { rpc, wait: (ms) => new Promise((done) => { setTimeout(done, ms); }), now: () => Date.now() };
/** Refusals that asking again would not change: the file is not there, no file, or not for this person. */
const SETTLED = ['not_found', 'forbidden', 'bad_request', 'conflict'];
const settled = (error: unknown): boolean => {
  const { code, data } = (error ?? {}) as Partial<RpcError>;
  return SETTLED.includes(String(code)) || data?.details?.reachable === false; // the runtime answered that the file's PC is offline
};

/** The answer of `ask`, over every lost connection. `wanted` false (the view closed) ends the tries, as GIVE_UP_MS without an answer does. */
async function piece(ask: () => Promise<{ data: string; size: number }>, wanted: () => boolean, deps: Clock): Promise<Piece> {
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
    return { bytes: base64Bytes(answer.data), size: answer.size };
  }
}

/** What the PC answers for `offset`, from the file itself: at most 1 MiB, and an empty piece at its end or past it. */
async function pieceOf(file: Blob, offset: number): Promise<Piece> {
  return { bytes: new Uint8Array(await file.slice(offset, offset + PIECE_BYTES).arrayBuffer()), size: file.size };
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
 * The pieces of a stored file whose `first` one is here, for the view that shows it. In a phone app the view's first ask also
 * loads the whole file behind it once, if it is one a page loads by itself (PREVIEW_MAX): so the phone keeps it, and what
 * stands is read on without a connection.
 */
export function piecesAfter(id: string, first: Piece): (offset: number, wanted: () => boolean) => Promise<Piece> {
  let whole: Blob | undefined;
  let asked = false;
  return async (offset, wanted) => {
    if (offset) return whole ? pieceOf(whole, offset) : pieceAt(id, offset, wanted);
    if (!asked && onPhoneLink() && first.size <= PREVIEW_MAX) {
      asked = true;
      readStored(id, PREVIEW_MAX).then((file) => { whole = file; }, () => undefined); // not kept then: it goes on in pieces
    }
    return first;
  };
}

/** The bytes at `offset` of the file at `path` (on the linked PC `device`, else this one) and its whole size now. */
export function piecePathAt(at: { path: string; device?: string }, offset: number, wanted: () => boolean, deps: { rpc: Pick<typeof rpc, 'call'> } & Clock = DEPS): Promise<Piece> {
  return piece(() => deps.rpc.call('files.piecePath', { path: at.path, offset, ...(at.device ? { device: at.device } : {}) }), wanted, deps);
}
