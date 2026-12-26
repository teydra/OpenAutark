// One piece of a file at any place in it (at most 1 MiB), for a view that reads a file where the person looks instead of
// whole (workspace/long-text): a stored file (files.piece) or a file at its path, here or on a linked PC (files.piecePath).
// A lost connection does not end it: the piece is asked for again after the one waiting rule's link pace, as
// piecesOverLink (files.ts) does for a file read from its start. A linked PC that is off says so at once.
// Owns: that one read. Never: keeps bytes or reads on by itself (long-text/bytes.ts does both).

import '../../shared/api/methods-files.ts'; // files.piecePath's shape (module augmentation)
import { PACE, againIn } from '../../shared/flow/again.ts';
import { base64Bytes } from './base64.ts';
import { GIVE_UP_MS, type PieceDeps } from './files.ts';
import type { RpcError } from './rpc-error.ts';
import { rpc } from './rpc.ts';

type Clock = Pick<PieceDeps, 'wait' | 'now'>;
const DEPS: PieceDeps & { rpc: typeof rpc } = { rpc, wait: (ms) => new Promise((done) => { setTimeout(done, ms); }), now: () => Date.now() };
/** Refusals that asking again would not change: the file is not there, no file, or not for this person. */
const SETTLED = ['not_found', 'forbidden', 'bad_request', 'conflict'];
const settled = (error: unknown): boolean => {
  const { code, data } = (error ?? {}) as Partial<RpcError>;
  return SETTLED.includes(String(code)) || data?.details?.reachable === false; // the runtime answered that the file's PC is offline
};

/** The answer of `ask`, over every lost connection. `wanted` false (the view closed) ends the tries, as GIVE_UP_MS without an answer does. */
async function piece(ask: () => Promise<{ data: string; size: number }>, wanted: () => boolean, deps: Clock): Promise<{ bytes: Uint8Array; size: number }> {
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

/** A stored file's bytes at `offset` and its whole size. */
export function pieceAt(id: string, offset: number, wanted: () => boolean = () => true, deps: PieceDeps = DEPS): Promise<{ bytes: Uint8Array; size: number }> {
  return piece(() => deps.rpc.call('files.piece', { id, offset }), wanted, deps);
}

/** The bytes at `offset` of the file at `path` (on the linked PC `device`, else this one) and its whole size now. */
export function piecePathAt(at: { path: string; device?: string }, offset: number, wanted: () => boolean, deps: { rpc: Pick<typeof rpc, 'call'> } & Clock = DEPS): Promise<{ bytes: Uint8Array; size: number }> {
  return piece(() => deps.rpc.call('files.piecePath', { path: at.path, offset, ...(at.device ? { device: at.device } : {}) }), wanted, deps);
}
