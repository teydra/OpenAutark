// A website can outlive the chat number that named its area. A restored tab has no such proof.
// Owns: a tab's original chat and author. Never: routes a pin or sends a line.

import { chatTarget } from '../lib/chat-target.ts';
import { localAuthor } from '../lib/draft-author.ts';

interface Area { space: string; author: string; chatRef: string }
const areas = new Map<string, Area>();

/** When a new website opens; navigating or revisiting the same tab cannot change its binding. */
export function bindArea(id: string, space: string): void {
  if (!space.startsWith('chat:') || areas.has(id)) return;
  const target = chatTarget(space.slice('chat:'.length));
  const author = localAuthor();
  if (target && author) areas.set(id, { space, author, chatRef: target.chatRef });
}

/** Tabs no longer in the browser can hold no pins. */
export function retainAreas(listed: Set<string>, opening: Set<string>): void {
  for (const id of areas.keys()) if (!listed.has(id) && !opening.has(id)) areas.delete(id);
}

export function sameArea(id: string, space: string, author: string, chatRef: string): boolean {
  if (!space.startsWith('chat:')) return true;
  const area = areas.get(id);
  return area?.space === space && area.author === author && area.chatRef === chatRef;
}
