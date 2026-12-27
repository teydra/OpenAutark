// One blob to the PC in chunks (files.uploadChunk), and where a lost connection stopped it (25.12.2026: a large file began
// again at its first byte with every reconnect, so on a line that breaks now and then it never arrived). A caller that tries
// again names its upload (`resume`): the next try goes on with the chunk the PC waits for, for as long as the PC keeps the
// chunks (30 minutes after the last one, runtime/rpc/uploads.ts). When only the answer to the last chunk was lost, that chunk
// alone goes again. A PC that no longer knows the upload, or another PC, gets it from the start; so does a chat whose number
// changed meanwhile: the PC binds the bytes to the chat they began for and answers every other one 'unavailable'.
// Owns: the chunk loop and the unfinished uploads, in memory only: a reload starts from the beginning. Never: decides when a
// send is tried again (lib/outbox.ts), or who may get the bytes (the caller's beforeCall).

import type { ParamsOf, ResultOf } from '../../shared/api/methods.ts';
import type { FileRef } from '../../shared/model/system.ts';
import { newId } from '../../shared/ids.ts';
import type { ChatTarget } from './chat-target.ts';
import { RpcError } from './rpc-error.ts';
import { takesUploadSize } from './session.ts';

type UploadMethod = 'files.upload' | 'files.uploadChunk';
/** The RPC surface uploads need (rpc by default, a fake in tests). */
export interface UploadRpc {
  call<M extends UploadMethod>(method: M, params: ParamsOf<M>): Promise<ResultOf<M>>;
}

/** An upload that can never work as it is (too big, no audio in this app, it ended without a file): a send that waits on it gives its text back (ui/chat/pending-sends.ts refusal). */
export class UploadRefused extends Error {
  constructor(message: string) { super(message); this.name = 'UploadRefused'; }
}

/** Base64 of bytes, built in slices (one String.fromCharCode call per 32 KB). */
export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** An upload the PC has a part of (or all, when only the message behind it did not get through): `next` is the chunk to send, `to` the chat it is bound to. */
interface Half { uploadId: string; next: number; chunk: number; size: number; to: string; at: number; firstData: number }
/** Above this size, ask about room with an empty first chunk before reading or sending any bytes. */
const ASK_FIRST_BYTES = 25 * 1024 * 1024;
const halves = new Map<string, Half>();
/** As long as the PC keeps the chunks (runtime/rpc/uploads.ts UPLOAD_TTL_MS). */
const HALF_KEPT_MS = 30 * 60_000;
/** How often in a row the PC may name another chunk, or ask for the start, before this counts as an error. */
const TURNS = 3;

function halfOf(resume: string | undefined, size: number, to: string): Half | undefined {
  const now = Date.now();
  for (const [key, { at }] of halves) if (now - at > HALF_KEPT_MS) halves.delete(key);
  const half = resume === undefined ? undefined : halves.get(resume);
  return half?.size === size && half.to === to ? half : undefined;
}

/** The file left this device or its line: nothing goes on with it any more. */
export function forgetUpload(resume: string): void { halves.delete(resume); }

/** The unfinished uploads this page knows, for the unit tests. */
export const unfinishedUploads = (): number => halves.size;

export interface ChunkedSend {
  via: UploadRpc;
  /** Bytes per chunk (≤ 4 MB); an upload that goes on keeps the size it began with. */
  chunk: number;
  /** The chat these bytes are for, on every chunk. */
  chat?: ChatTarget;
  /** Runs right before every call, after the asynchronous read. */
  beforeCall?: () => void;
  /** Runs after every call, also a failed one: what it throws stands in place of the answer, and the next try goes on. */
  afterCall?: () => void;
  /** 0..1. */
  onProgress?: (ratio: number) => void;
  /** The upload's name for the next try: the same file for the same chat. */
  resume?: string;
}

/** Sends `blob` chunk by chunk (one in memory at a time) and answers the file the PC stored. */
export async function sendChunks(blob: Blob, name: string, { via, chunk, chat, beforeCall, afterCall, onProgress, resume }: ChunkedSend): Promise<FileRef> {
  const mime = blob.type || undefined;
  const to = JSON.stringify([chat?.conversationId, chat?.chatRef]);
  // Kept only behind a first chunk: before it nothing is saved, the first chunk goes again either way. And a PC from before 25.12.2026
  // that restarted after its answer to it was lost would put it into the file twice under the same upload id.
  const keep = (half: Half): Half => {
    if (resume !== undefined) { if (half.next > 0) halves.set(resume, half); else halves.delete(resume); }
    return half;
  };
  const start = (): Half => keep({
    uploadId: newId('up'), next: 0, chunk, size: blob.size, to, at: Date.now(),
    firstData: blob.size > ASK_FIRST_BYTES && takesUploadSize() ? 1 : 0,
  });
  const held = halfOf(resume, blob.size, to);
  let half = held ?? start();
  let goesOn = !!held;
  for (let turns = 0; ;) {
    const { uploadId, next: index, chunk: bytes, firstData } = half;
    const count = firstData + Math.max(1, Math.ceil(blob.size / bytes));
    const final = index === count - 1;
    const from = (index - firstData) * bytes;
    const part = from < 0 ? new Uint8Array() : new Uint8Array(await blob.slice(from, from + bytes).arrayBuffer());
    beforeCall?.(); // after each read: the next call must not send this chunk on a different person's link
    // With the first of several chunks the whole size: a PC without the room for it says so now, not after the bytes that did fit.
    const size = index === 0 && !final && takesUploadSize() ? { size: blob.size } : {};
    let result: ResultOf<'files.uploadChunk'>;
    try {
      try { result = await via.call('files.uploadChunk', { uploadId, index, dataBase64: toBase64(part), final, name, mime, ...size, ...chat }); }
      finally { afterCall?.(); }
    } catch (error) {
      if (!(error instanceof RpcError) || error.code === 'unavailable') throw error; // no answer that counts: the next try goes on here
      const expected = (error.data.details as { expected?: unknown } | undefined)?.expected;
      if (++turns <= TURNS) {
        // The chunk is there already (its answer was lost), or one before it is not.
        if (error.code === 'conflict' && Number.isInteger(expected) && expected !== index && (expected as number) >= 0 && (expected as number) < count) {
          half = keep({ ...half, next: expected as number });
          continue;
        }
        // The PC does not know this upload (restarted, too long ago, another PC), or it was begun as somebody else.
        if ((error.code === 'not_found' && expected === 0 && index > 0) || (error.code === 'forbidden' && goesOn)) {
          half = start();
          goesOn = false;
          continue;
        }
      }
      if (resume !== undefined) halves.delete(resume);
      throw error;
    }
    turns = 0;
    if (index >= firstData) onProgress?.((index + 1 - firstData) / (count - firstData));
    // The last chunk stays the one to send: a message that did not get through behind it asks for the same file once more.
    half = keep({ ...half, next: final ? index : index + 1, at: Date.now() });
    if (!final) continue;
    if (result.file) return result.file;
    if (resume !== undefined) halves.delete(resume);
    throw new UploadRefused('Upload did not finish.');
  }
}
