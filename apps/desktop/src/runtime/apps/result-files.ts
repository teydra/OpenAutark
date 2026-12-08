// Connectors: the files in an app's answer are kept. Audio, an embedded binary resource and a link to a file would
// otherwise be lost (the first two were thrown away; a link such as ElevenLabs' result link expires after hours).
// * Each goes into the one file store (media-common.ts storeForRun, as media.image's files do: linked to the run's chat,
//   private without one) and its part becomes a line with the fileId, the stored path and the ```ui block. A link keeps
//   its own line and gets that line after it.
// * A link is fetched only when it names a file (an audio, video, image, PDF or zip type, or such an extension), through
//   http/public-fetch.ts: public HTTPS only, no private address, no redirect to another site. One answer's downloads
//   share one time limit and the store's size cap.
// * At most FILES_MAX files per answer. A file holding a secret value that this call filled in is not stored.
// Owns: which parts become files and their lines. Never: fails the call (the app already did its work), opens or runs a
// stored file, or follows an app's text as an instruction.

import { MAX_PUT_BYTES } from '../files/store.ts';
import { fetchPublicBytes, type PublicFetch } from '../http/public-fetch.ts';
import { maskValues } from '../secrets/handles.ts';
import { mediaSnippet, SHOW_NOTE, storeForRun } from '../tools/builtin/media-common.ts';
import type { ToolContext } from '../tools/types.ts';
import type { McpCallResult, McpContent } from './types.ts';

export const FILES_MAX = 10;
const DOWNLOAD_MS = 45_000;
const PRIVATE_NOTE = 'This run has no chat of mine, so the file stays private: media.describe it before attaching the fileId.';

const EXTENSION: Record<string, string> = {
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/ogg': 'ogg', 'audio/opus': 'opus', 'audio/flac': 'flac',
  'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/webm': 'webm', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov',
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf', 'application/zip': 'zip',
};
const FILE_EXTENSIONS = new Set([...Object.values(EXTENSION), 'jpeg']);

/** The last path segment of a URI ('' when it has none). */
function baseName(uri: string): string {
  try {
    const last = new URL(uri).pathname.split('/').pop() ?? '';
    try { return decodeURIComponent(last); } catch { return last; }
  } catch { return ''; }
}

const extensionOf = (name: string) => /\.([a-z0-9]{1,5})$/i.exec(name)?.[1].toLowerCase() ?? '';

/** "report.pdf" from the URI, else "<app>-audio.mp3" from the kind and type. */
function nameFor(uri: string | undefined, app: string, kind: string, mime: string | undefined): string {
  const base = uri ? baseName(uri).slice(-80) : '';
  if (extensionOf(base)) return base;
  const ext = EXTENSION[mime?.toLowerCase() ?? ''];
  const stem = base || `${app.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'app'}-${kind}`;
  return ext ? `${stem}.${ext}` : stem;
}

/** True when a link names a file to keep, not a page. */
function namesFile(uri: string, mime: string | undefined): boolean {
  if (!/^https?:\/\//i.test(uri)) return false;
  const type = mime?.split(';')[0].trim().toLowerCase() ?? '';
  if (/^(audio|video|image)\//.test(type) || ['application/pdf', 'application/zip', 'application/octet-stream'].includes(type)) return true;
  return !type && FILE_EXTENSIONS.has(extensionOf(baseName(uri)));
}

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 200);

/** The lines an agent gets for a stored file, worded like media.image's answer. */
async function stored(ctx: ToolContext, bytes: Buffer, name: string, mime: string | undefined, plain: ReadonlyMap<string, string>, mayStore: () => boolean): Promise<string> {
  const raw = bytes.toString('utf8');
  if (plain.size && [raw, name, mime ?? ''].some((value) => maskValues(value, plain) !== value)) throw new Error('It contains a secret value of this call.');
  if (!mayStore()) throw new Error('Result policy changed.');
  const { row, chatId } = await storeForRun(ctx, bytes, name, mime);
  const showable = row.kind === 'audio' || row.kind === 'video' || row.kind === 'image';
  const note = !chatId ? PRIVATE_NOTE : showable ? SHOW_NOTE : 'Send the fileId as an attachment to share it.';
  const line = `File saved: fileId ${row.fileId} (${row.mime}, ${bytes.length} bytes), stored at ${ctx.services.files.path(row.fileId)}\n${note}`;
  return chatId && showable ? `${line}\n${mediaSnippet(row)}` : line;
}

/** `result` with its audio, binary and linked files stored and named in text parts (see the header). */
export async function keepFiles(result: McpCallResult, ctx: ToolContext, app: string, plain: ReadonlyMap<string, string>, fetch: PublicFetch = fetchPublicBytes, mayStore: () => boolean = () => true): Promise<McpCallResult> {
  if (!Array.isArray(result?.content)) return result;
  const content: McpContent[] = [];
  const text = (value: string) => { content.push({ type: 'text', text: value }); };
  let files = 0;
  let room = MAX_PUT_BYTES;
  let deadline: AbortSignal | undefined;

  const inline = async (data: string, kind: string, mime: string | undefined, uri?: string) => {
    if (++files > FILES_MAX) return text(`[${kind} not saved: one answer keeps at most ${FILES_MAX} files]`);
    try { text(await stored(ctx, Buffer.from(data, 'base64'), nameFor(uri, app, kind, mime), mime, plain, mayStore)); }
    catch (error) { text(`[${kind} not saved: ${reason(error)}]`); }
  };

  for (const item of result.content) {
    if (item?.type === 'audio' && typeof item.data === 'string') await inline(item.data, 'audio', item.mimeType);
    else if (item?.type === 'resource' && typeof item.resource?.text !== 'string' && typeof item.resource?.blob === 'string') {
      await inline(item.resource.blob, 'binary resource', item.resource.mimeType, item.resource.uri);
    } else {
      content.push(item);
      if (item?.type !== 'resource_link' || typeof item.uri !== 'string' || !namesFile(item.uri, item.mimeType) || ++files > FILES_MAX) continue;
      try {
        if (plain.size && maskValues(item.uri, plain) !== item.uri) throw new Error('It contains a secret value of this call.');
        if (!mayStore()) throw new Error('Result policy changed.');
        deadline ??= AbortSignal.any([ctx.signal, AbortSignal.timeout(DOWNLOAD_MS)]);
        ctx.status('saving a file from the app');
        const bytes = await fetch(new URL(item.uri), room, deadline);
        room -= bytes.length;
        text(await stored(ctx, bytes, nameFor(item.uri, app, 'file', item.mimeType), item.mimeType, plain, mayStore));
      } catch (error) {
        text(`[the linked file was not saved, so only its link is here and it may stop working: ${reason(error)}]`);
      }
    }
  }
  return { ...result, content };
}
