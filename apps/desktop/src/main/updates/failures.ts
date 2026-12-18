// Texts of a failed update step (SM12): a failure names the updater call that failed (check or
// download) or the restart; a full disk and a failed manual-download open (manual-download.ts) have their own text.
// electron-updater reports one failure twice (an 'error' event and the rejected call); the service takes the rejection
// alone (update-service.ts failed()), with the text of that call, so a later failure never keeps an earlier one's text.
// Owns: these texts and which one a failure gets. Never: changes the update state.

import type { UpdateState } from '../../shared/model/system.ts';

export const MESSAGES = {
  check: 'Could not check for updates. Retrying automatically.',
  download: 'Download interrupted. It goes on by itself.',
  diskFull: 'The disk is full, so the update cannot be downloaded. Free some space, then click to try again.',
  restart: 'Could not restart to update. Click to try again.',
};

export type UpdaterCall = 'check' | 'download';

/** An error code that says there is no room for the download: a full disk, or the person's quota on it. */
export const diskFull = (code: unknown): boolean => code === 'ENOSPC' || code === 'EDQUOT';

/** The text of a failure while `running` is in flight (undefined: an unprompted report – keep a known error's text). */
export function failureText(running: UpdaterCall | undefined, state: Pick<UpdateState, 'status' | 'message'>): string {
  if (running === 'download' || state.status === 'downloading') return MESSAGES.download;
  if (running === 'check') return MESSAGES.check;
  return (state.status === 'error' ? state.message : undefined) ?? MESSAGES.check;
}
