// A profile picture or logo that was removed or replaced leaves this device (kept-pictures.ts): what the profile, the people
// and the agents named before – the copy from the last start included – and the PC's live data no longer names is dropped.
// Owns: that comparison. Never: drops anything while the shown data is a copy or the connection is gone: a lost connection
// never looks like a removal.

import { effect } from '@preact/signals';
import type { Avatar } from '../../shared/model/org.ts';
import { peopleMap } from '../lib/people.ts';
import { rpc } from '../lib/rpc.ts';
import { allAgents, cachedAt, loaded, settings } from '../lib/store.ts';
import { dropGonePictures } from './kept-pictures.ts';

/** The file ids of every profile picture and the logo the page knows now. */
function namedPictures(): Set<string> {
  const ids = new Set<string>();
  const add = (avatar?: Avatar) => { if (avatar?.kind === 'image' && avatar.value) ids.add(avatar.value); };
  const profile = settings.value?.profile;
  if (profile?.avatarFileId) ids.add(profile.avatarFileId);
  if (profile?.logoFileId) ids.add(profile.logoFileId);
  for (const agent of allAgents.value) add(agent.avatar);
  for (const person of peopleMap.value.values()) add(person.avatar);
  return ids;
}

/** Runs for the page's life (main.tsx); the returned stop is for tests. */
export function watchGonePictures(drop: typeof dropGonePictures = dropGonePictures): () => void {
  let before = new Set<string>();
  return effect(() => {
    const now = namedPictures();
    const live = loaded.value && cachedAt.value === null && rpc.status.value === 'open' && settings.value !== null;
    if (!live) { before = new Set([...before, ...now]); return; }
    const gone = [...before].filter((id) => !now.has(id));
    before = now;
    if (gone.length) void drop(gone, now).catch(() => undefined);
  });
}
