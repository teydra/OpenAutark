// The root `blobs` of the one file engine (devices/files/roots.ts): stored files (attachments, avatars:
// <blobs>/ab/cd/<sha256>) between the CEO's own PCs. Their `files` rows travel as rows (tables.ts), the bytes when they
// are first needed – a reader that finds a blob missing awaits needBlob(), and the engine pulls it by its sha (op 'blob'
// of 'sync.file', files.ts) into <blobs>/tmp (mode 0600; the next pull goes on with what one that broke off left; the blob clean-up takes the rest), checks the hash and
// the one writer puts it in place – content-addressed, so two holders never differ. B-080: every CEO PC is a holder, the
// online ones asked first – devices.call dials one without a live link (a flapping link's gap no longer ends the pull).
// One pull per blob at a time; false when no CEO PC had it. B-080 F4 (live: 9 of 10 recordings of 05.11. never got their
// length – their bytes came later, by a reader's pull, which never reached the media hook): bytes that landed here are
// reported to the file store's arrival listener (onArrival; compose/services.ts: the media library probes them then).
// Owns: these pulls and the pieces this PC serves. Never: serves a blob without its files row, asks a PC that is no
// 'ceo' link, passes a request on to a third PC, or logs content.

import { lstat, mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { RuntimeServices } from '../../contracts.ts';
import { ROOTS, pull, putInPlace, readPiece, type Piece, type PieceAsk } from '../files/index.ts';
import { errorText } from '../basics.ts';

const BLOBS = ROOTS.blobs;
/** Running pulls by blob path (one data folder per runtime, so one entry per blob). */
const pulling = new Map<string, Promise<boolean>>();

export type BlobServices = Pick<RuntimeServices, 'db' | 'files' | 'devices' | 'log' | 'paths'>;

/** Who hears that pulled bytes landed here, per file store (one runtime's store, never another's). */
const arrivals = new WeakMap<object, (id: string) => void>();

/** B-080 F4: `listener` hears each blob id whose bytes a pull put in place for `files` (the media library's probe). */
export function onArrival(files: RuntimeServices['files'], listener: (id: string) => void): void {
  arrivals.set(files, listener);
}

/** A piece of a blob this PC has (its files row and its bytes); undefined: not here. */
export async function blobPiece(s: Pick<RuntimeServices, 'files'>, id: string, offset: number, ask?: PieceAsk): Promise<Piece | undefined> {
  if (!BLOBS.carries(id) || !s.files.get(id)) return undefined;
  return readPiece(s.files.path(id), offset, ask);
}

/** Makes sure the bytes of stored file `id` are here: true when they are (now). */
export function needBlob(s: BlobServices, id: string): Promise<boolean> {
  if (!BLOBS.carries(id)) return Promise.resolve(false);
  const file = s.files.path(id);
  let running = pulling.get(file);
  if (!running) {
    running = take(s, id, file).finally(() => pulling.delete(file));
    pulling.set(file, running);
  }
  return running;
}

async function take(s: BlobServices, id: string, file: string): Promise<boolean> {
  if ((await lstat(file).catch(() => undefined))?.isFile()) return true;
  const peers = BLOBS.holders(s);
  if (!peers.length) return false;
  try {
    await mkdir(path.join(s.paths.blobs, 'tmp'), { recursive: true });
    return await pull({
      sha: id,
      holders: peers.map((peer) => ({ name: peer, get: (offset, ask) => s.devices.call(peer, 'sync.file', { op: 'blob', id, offset, ...ask }) })),
      part: path.join(s.paths.blobs, 'tmp', `${id}${BLOBS.part}`), // a link that drops: the next pull goes on from there
      place: async (temp) => {
        await mkdir(path.dirname(file), { recursive: true });
        await putInPlace(temp, file);
        try { arrivals.get(s.files)?.(id); } catch (error) { s.log.info('stored file arrival not heard', { id, error: errorText(error) }); }
      },
    });
  } catch (error) {
    s.log.info('stored file not pulled', { id, peers: peers.length, error: errorText(error) });
    return false;
  }
}
