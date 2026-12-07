// The company picture the router reads (task router, 07.12.2026): a short digest per area and agent of who works on what
// now and what is new, written every few hours by a cheap model from what changed in chats, task rooms and calls
// (router/digest.ts). The router puts it under "## The company now" in its context; '' means there is none (yet, or none
// the digest looked at for two days) and the router decides from the live state.
// Owns: reading the current picture. Never: writes it (the digest job does) or sends it outside this PC.

import type { RuntimeServices } from '../contracts.ts';
import { loadPicture } from './picture-file.ts';

export type PictureDeps = Partial<Pick<RuntimeServices, 'paths' | 'db' | 'log' | 'clock'>>;

/** A picture the digest has not looked at for this long says too little about now. */
const STALE_MS = 48 * 3_600_000;

/** The current company picture, '' when there is none. Never throws. */
export async function readCompanyPicture(s?: PictureDeps): Promise<string> {
  try {
    const picture = s?.paths?.data ? loadPicture(s.paths.data) : undefined;
    return picture && (s?.clock?.now() ?? Date.now()) - picture.at <= STALE_MS ? picture.text : '';
  } catch { return ''; }
}
