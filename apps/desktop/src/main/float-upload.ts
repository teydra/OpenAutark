// Send one item from the floating button.
// Owns: size threshold, chunking and the deadline shared by all chunks. Never: posts the draft.
import { newId } from '../shared/ids.ts';
import type { FloatDeps } from './float-bar-types.ts';

const UPLOAD_MS = 60_000; // one file, all of its pieces
const PIECE = 4 * 1024 * 1024; // files.uploadChunk takes no more at once; files.upload ends at 25 MB

export async function upload(rpc: FloatDeps['rpc'], name: string, mime: string, data: Uint8Array): Promise<string> {
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (bytes.length <= PIECE) return (await rpc.call('files.upload', { name, mime, dataBase64: bytes.toString('base64') }, UPLOAD_MS)).id;
  const uploadId = newId('up'), end = Date.now() + UPLOAD_MS;
  for (let index = 0; ; index++) {
    const final = (index + 1) * PIECE >= bytes.length;
    const dataBase64 = bytes.subarray(index * PIECE, (index + 1) * PIECE).toString('base64');
    const { file } = await rpc.call('files.uploadChunk', { uploadId, index, dataBase64, final, name, mime }, Math.max(1, end - Date.now()));
    if (!final) continue;
    if (!file) throw new Error('the upload did not finish.');
    return file.id;
  }
}
