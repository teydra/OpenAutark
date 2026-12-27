// media.view and media.listen on files from this PC. Both the spelling given and the real path count for a blob:
// it stays subject to the same chat rules as an id. A local render goes through a short-lived copy for the host.
// Owns: resolving paths and storing that copy. Never: reads a private chat's description or transcript for matching bytes.

import { stat } from 'node:fs/promises';
import { AUDIO_DECODE_LIMITS } from '../../../shared/api/host-bridge.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import type { MediaInfo } from '../../../shared/model/media.ts';
import { reclaimerOf } from '../../files/cleanup.ts';
import { storedId } from '../../media/outputs.ts';
import { MediaRepo } from '../../media/repo.ts';
import { fileMime } from '../../media/vision-image.ts';
import type { ToolContext, ToolOutput } from '../types.ts';
import { failure } from '../types.ts';
import { missText } from './file-miss.ts';
import { readPath } from './files.ts';
import { readableMedia } from './media-common.ts';
import { workChat } from './util.ts';

export const COPY_BYTES = AUDIO_DECODE_LIMITS.inputBytes;
export const COPY_HOLD_MS = 60 * 60_000;
type Source = { stored: string } | { real: string; mime: string } | { refused: ToolOutput };

export async function mediaPath(ctx: ToolContext, given: string): Promise<Source> {
  const paths = ctx.services.paths;
  try {
    const real = await readPath(ctx, given);
    const stored = storedId(paths, given) ?? storedId(paths, real);
    if (stored) return { stored };
    if (!(await stat(real).catch(() => undefined))?.isFile()) return { refused: failure(await missText(ctx, given, real)) };
    return { real, mime: await fileMime(real) };
  } catch (error) {
    return { refused: failure(error instanceof WorkforceError ? error.message : 'The file could not be read.') };
  }
}

/** Copy only after the caller has checked the type and the need for a decoder. Never queue older files for clean-up. */
export async function mediaCopy(ctx: ToolContext, file: string, mime: string, verb: 'view' | 'listen to'): Promise<{ info: MediaInfo } | { refused: ToolOutput }> {
  const s = ctx.services;
  const now = s.clock.now();
  const kind = mime.startsWith('video/') ? 'video' : 'audio';
  try {
    if ((await stat(file)).size > COPY_BYTES) return { refused: failure(`This ${kind} is over ${COPY_BYTES / 1024 / 1024} MB: use a smaller copy or a cut of it.`) };
    const stored = await s.files.putPath(file, mime, workChat(ctx));
    if (stored.createdAt >= now) reclaimerOf(s.files)?.reclaim([stored.id], { notBefore: now + COPY_HOLD_MS });
    new MediaRepo(s.db).insert({ fileId: stored.id, name: stored.name, mime: stored.mime, kind, now });
    const found = readableMedia(ctx, stored.id, verb);
    if ('refused' in found || found.info.kind === kind) return found;
    return { refused: failure('The stored copy has a different media type.') };
  } catch (error) {
    return { refused: failure(error instanceof WorkforceError ? error.message : 'The file could not be copied.') };
  }
}
