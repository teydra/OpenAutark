// The company picture the router reads (task router, 07.12.2026): a short digest per area and agent of who works on what
// now and what is new, written every few hours by a cheap model from what changed in chats, task rooms and calls. The router
// puts it under "## The company now" in its context; '' means there is none yet and the router decides from the live state.
// Owns: reading the current picture. Never: writes it (the digest job does) or sends it outside this PC.

import type { RuntimeServices } from '../contracts.ts';

export type PictureDeps = Partial<Pick<RuntimeServices, 'paths' | 'db' | 'log'>>;

/** The current company picture, '' when there is none. Never throws. */
export async function readCompanyPicture(_s?: PictureDeps): Promise<string> {
  return '';
}
