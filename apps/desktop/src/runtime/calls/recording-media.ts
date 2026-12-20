// A finished recording's place among the person's media (owner 20.12.2026, dictated: "Man soll am Handy auch aufnehmen
// können, wird dann vielleicht auch am PC gespeichert, wenn man auf einem Gerät praktisch die Aufnahme aktiviert und das ist
// dann praktisch immer so Tag Medien. Speichere das irgendein Ordner"). Whichever device started it – this PC's window or a
// phone of the person's that is in the call – the recording is made on this PC (recording.ts), and here it gets two more
// things: a copy of its sound and transcript in the workspace's media folder (<workspace>/media/recordings/, a plain folder
// the person opens in the Explorer and every agent reads), and the tags media · recording · meeting (· transcript) on its
// rows in the media library, so media.search finds it. The tags are facts about where the file came from, not words about
// what it holds: descriptions stay the ones people and agents write (media/library.ts).
// Neither step may cost the message: a copy or a tag that fails is logged and the recording still comes into its chat.
// Owns: the folder's name, the names in it and the tags. Never: who may read the chat's attachments, the recording itself.

import { constants } from 'node:fs';
import { copyFile, mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { RuntimeServices } from '../contracts.ts';
import { MediaLibrary, type LibraryServices } from '../media/library.ts';

/** Under the workspace: media/recordings – the one folder every recording of a call lands in. */
export const RECORDINGS_FOLDER = path.join('media', 'recordings');
/** The tags of a recording's sound and of its transcript. */
export const SOUND_TAGS = ['media', 'recording', 'meeting'] as const;
export const TRANSCRIPT_TAGS = ['media', 'recording', 'meeting', 'transcript'] as const;
/** So many names tried for one file ("name", "name 2", …) before it is given up. */
const NAME_TRIES = 50;

/** The folder of the recordings on this PC, or undefined when this runtime has no workspace (tests, headless setups). */
export function recordingsFolder(paths: Partial<Pick<RuntimeServices['paths'], 'workspace'>> | undefined): string | undefined {
  const workspace = paths?.workspace?.trim();
  return workspace ? path.join(workspace, RECORDINGS_FOLDER) : undefined;
}

/** "name.ext", "name 2.ext", … */
function nth(file: string, attempt: number): string {
  if (attempt === 1) return file;
  const ext = path.extname(file);
  return `${file.slice(0, file.length - ext.length)} ${attempt}${ext}`;
}

/**
 * Puts `from` (a file's path, or the bytes) into `folder` as `file`, under the first free name; an earlier copy of the same
 * size under one of these names counts as this one, so a recording finished again after a restart is not there twice.
 * Returns the path it is at.
 */
export async function keepCopy(folder: string, file: string, from: string | Uint8Array): Promise<string> {
  await mkdir(folder, { recursive: true });
  const size = typeof from === 'string' ? (await stat(from)).size : from.byteLength;
  for (let attempt = 1; attempt <= NAME_TRIES; attempt++) {
    const target = path.join(folder, nth(file, attempt));
    const there = await stat(target).catch(() => undefined);
    if (there) { if (there.isFile() && there.size === size) return target; continue; }
    try {
      if (typeof from === 'string') await copyFile(from, target, constants.COPYFILE_EXCL);
      else await writeFile(target, from, { flag: 'wx' });
      return target;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  throw new Error(`no free name for ${file} in ${folder}`);
}

/** The tags on a stored file's row in the media library, the person's own as the recording is; a row that is not there is no error. */
export function tagMedia(s: LibraryServices, fileId: string, tags: readonly string[]): boolean {
  const library = new MediaLibrary(s);
  const current = library.get(fileId);
  if (!current) return false;
  library.describe(fileId, { tags: [...new Set([...(current.tags ?? []), ...tags])] }, HUMAN_ID);
  return true;
}
