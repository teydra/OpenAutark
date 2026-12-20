// Owns: phone.push_media (6A1, Clara #50/#53 "open the two videos directly on the phone, I can't find them"): a photo,
// video or song from the workspace lands in the phone's Pictures, Movies or Music folder through the Autark app's shared
// files, where the app hands it to Android's media scan – the gallery shows it, the person taps it, it plays. A name
// that is taken gets "-2", "-3" …; nothing on the phone is replaced. Never: other file kinds (phone.files push for those),
// a path the agent made up on the phone, or a copy without the person's shared-files consent.
import { basename, extname } from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import type { PhoneFileArgs } from './files.ts';

const KINDS: Record<string, readonly string[]> = {
  Movies: ['.mp4', '.m4v', '.mov', '.webm', '.mkv', '.3gp'],
  Pictures: ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.heif', '.avif'],
  Music: ['.mp3', '.m4a', '.aac', '.wav', '.ogg', '.opus', '.flac'],
};
const TRIES = 9;

/** The phone folder a file of this kind goes to, or undefined when it is not a photo, video or song. */
export function mediaFolder(file: string): string | undefined {
  const ext = extname(file).toLowerCase();
  return Object.keys(KINDS).find((folder) => KINDS[folder]!.includes(ext));
}

/** A phone file name from the PC's: no path, no control or reserved characters, at most 120 characters, its extension kept. */
export function mediaName(file: string, attempt = 1): string {
  const ext = extname(file).toLowerCase();
  const stem = basename(file, extname(file)).replace(/[\p{C}<>:"/\\|?*]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'autark';
  return `${stem}${attempt > 1 ? `-${attempt}` : ''}${ext}`;
}

/** The phone said the destination is taken (FileTransfer: FileAlreadyExistsException → "A file already exists there"). */
const taken = (error: unknown) => error instanceof Error && /already exists there/i.test(error.message);

/** Pushes `local` to Pictures/, Movies/ or Music/ under a free name; `push` is phone.files' copy. */
export async function pushMedia(local: string, push: (args: PhoneFileArgs) => Promise<unknown>): Promise<{ path: string; folder: string; result: unknown }> {
  const folder = mediaFolder(local);
  if (!folder) throw new WorkforceError('bad_request', `${basename(local)} is not a photo, video or song (${Object.values(KINDS).flat().join(' ')}). Use phone.files push for other files.`);
  for (let attempt = 1; attempt <= TRIES; attempt++) {
    const path = `${folder}/${mediaName(local, attempt)}`;
    try { return { path, folder, result: await push({ action: 'push', path, local }) }; }
    catch (error) { if (!taken(error) || attempt === TRIES) throw error; }
  }
  throw new WorkforceError('conflict', 'Every name tried is taken on the phone.');
}
