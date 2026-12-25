// One piece of a stored file at any place in it (files.piece, at most 1 MiB), for a view that reads a file where the
// person looks instead of whole (workspace/long-text). A lost connection does not end it: the piece is asked for again
// after the one waiting rule's link pace, as piecesOverLink (files.ts) does for a file read from its start.
// Owns: that one read. Never: keeps bytes or reads on by itself (long-text/bytes.ts does both).

import { PACE, againIn } from '../../shared/flow/again.ts';
import { base64Bytes } from './base64.ts';
import { GIVE_UP_MS, type PieceDeps } from './files.ts';
import { rpc } from './rpc.ts';

const DEPS: PieceDeps = { rpc, wait: (ms) => new Promise((done) => { setTimeout(done, ms); }), now: () => Date.now() };
/** Refusals that asking again would not change: the file is not there, or not for this person. */
const SETTLED = ['not_found', 'forbidden', 'bad_request'];

/** The bytes at `offset` and the file's whole size. `wanted` false (the view closed) ends the tries, as GIVE_UP_MS without an answer does. */
export async function pieceAt(id: string, offset: number, wanted: () => boolean = () => true, deps: PieceDeps = DEPS): Promise<{ bytes: Uint8Array; size: number }> {
  const since = deps.now();
  for (let tries = 1; ; tries++) {
    let piece: Awaited<ReturnType<PieceDeps['rpc']['call']>>;
    try {
      piece = await deps.rpc.call('files.piece', { id, offset });
    } catch (error) {
      if (SETTLED.includes(String((error as { code?: unknown })?.code)) || deps.now() - since >= GIVE_UP_MS) throw error;
      await deps.wait(againIn(tries, PACE.link));
      if (!wanted()) throw error;
      continue;
    }
    return { bytes: base64Bytes(piece.data), size: piece.size };
  }
}
