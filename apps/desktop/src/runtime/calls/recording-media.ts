// A finished recording's place among the person's media (owner 20.12.2026, dictated: "Man soll am Handy auch aufnehmen
// können, wird dann vielleicht auch am PC gespeichert, wenn man auf einem Gerät praktisch die Aufnahme aktiviert und das ist
// dann praktisch immer so Tag Medien. Speichere das irgendein Ordner"). Whichever device started it – this PC's window or a
// phone of the person's that is in the call – the recording is made on this PC (recording.ts), and here it gets two more
// things: a copy of its sound and transcript in the workspace's media folder (<workspace>/media/recordings/, a plain folder
// the person opens in the Explorer and every agent reads), and the tags media · recording · meeting (· transcript) on its
// rows in the media library, so media.search finds it. The tags are facts about where the file came from, not words about
// what it holds: descriptions stay the ones people and agents write (media/library.ts).
// Neither step may cost the message: a copy or a tag that fails is logged and the recording still comes into its chat.
// Owns: the folder's name, the names in it, the tags and which files are a speaker's own track. Never: who may read the chat's attachments, the recording itself.

import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { copyFile, link, mkdir, rm, stat, writeFile } from 'node:fs/promises';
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

/** The SHA-256 of a file (read in parts: a sound can be 90 MB) or of bytes. */
async function digest(from: string | Uint8Array): Promise<string> {
  const hash = createHash('sha256');
  if (typeof from !== 'string') return hash.update(from).digest('hex');
  for await (const chunk of createReadStream(from)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/**
 * Puts `from` (a file's path, or the bytes) into `folder` as `file`, under the first free name; an earlier copy with the same
 * bytes under one of these names counts as this one, so a recording finished again after a restart is not there twice –
 * another recording of the same name and size is not taken for it. Returns the path it is at.
 */
export async function keepCopy(folder: string, file: string, from: string | Uint8Array): Promise<string> {
  await mkdir(folder, { recursive: true });
  const size = typeof from === 'string' ? (await stat(from)).size : from.byteLength;
  let mine: string | undefined; // read only when a file of that size is there
  for (let attempt = 1; attempt <= NAME_TRIES; attempt++) {
    const target = path.join(folder, nth(file, attempt));
    const there = await stat(target).catch(() => undefined);
    if (there) { if (there.isFile() && there.size === size && (mine ??= await digest(from)) === await digest(target)) return target; continue; }
    try {
      await place(target, from);
      return target;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  throw new Error(`no free name for ${file} in ${folder}`);
}

/**
 * Writes `target` whole or not at all: first into a part file beside it, then linked under its name, which fails with EEXIST
 * where a file came meanwhile – a crash in the middle leaves no half file under the real name. The part file's name is fixed,
 * so the next try writes over what a crash left; a disk without hard links gets a plain copy that takes no file's place.
 */
async function place(target: string, from: string | Uint8Array): Promise<void> {
  const part = path.join(path.dirname(target), `.${path.basename(target)}.part`);
  try {
    if (typeof from === 'string') await copyFile(from, part); else await writeFile(part, from);
    await link(part, target).catch(async (error: NodeJS.ErrnoException) => {
      if (error.code === 'EEXIST') throw error;
      await copyFile(part, target, constants.COPYFILE_EXCL);
    });
  } finally { await rm(part, { force: true }).catch(() => undefined); }
}

/** A file a posted recording brought into its chat: its stored id and its name there. */
export interface Kept { fileId: string; name: string }

/**
 * A posted recording among the person's media: the tags on its rows – once the message has linked them to the chat, so
 * they stay the chat's – and a copy of the very files of the message, under their names, in the workspace's media folder.
 * Neither may cost the message.
 */
export async function keepRecording(s: RuntimeServices, recording: string, made: { sound?: Kept; transcript?: Kept; tracks?: Kept[] }): Promise<void> {
  try {
    for (const file of [made.sound, ...made.tracks ?? []]) if (file) tagMedia(s, file.fileId, SOUND_TAGS);
    if (made.transcript) tagMedia(s, made.transcript.fileId, TRANSCRIPT_TAGS);
  } catch (error) { s.log.warn('call recording not tagged', { recording, error: String(error) }); }
  const folder = recordingsFolder(s.paths);
  const all = [made.sound, made.transcript, ...made.tracks ?? []].filter((file) => file !== undefined);
  if (!folder || !all.length) return;
  try {
    const kept: string[] = [];
    for (const file of all) kept.push(await keepCopy(folder, file.name, await s.files.local(file.fileId)));
    s.log.info('call recording kept in the media folder', { recording, files: kept.map((file) => path.basename(file)) });
  } catch (error) { s.log.warn('call recording not copied into the media folder', { recording, folder, error: String(error) }); }
}

/**
 * Whether `fileId` is one speaker's own file of a posted recording (14.1.39). Its words are in the recording's transcript
 * already, so it is never heard by itself when an agent reads the chat – read from the synced row's meta.
 */
export function speakerTrack(db: RuntimeServices['db'], fileId: string): boolean {
  try {
    return db.get(`SELECT 1 AS hit FROM messages WHERE instr(attachments, ?) > 0
      AND EXISTS (SELECT 1 FROM json_each(meta, '$.recording.tracks') WHERE value = ?) LIMIT 1`, [fileId, fileId]) !== undefined;
  } catch { return false; }
}

/** The tags on a stored file's row in the media library, the person's own as the recording is; a row that is not there is no error. */
export function tagMedia(s: LibraryServices, fileId: string, tags: readonly string[]): boolean {
  const library = new MediaLibrary(s);
  const current = library.get(fileId);
  if (!current) return false;
  library.describe(fileId, { tags: [...new Set([...(current.tags ?? []), ...tags])] }, HUMAN_ID);
  return true;
}
