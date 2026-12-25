// This PC's own ids can change while a window is open: a PC that joins a company numbers what it made before anew
// (runtime/numbers, 'ids.moved'), and an old id such as 1.1.1 then names a chat of the other PC. Whatever a window keeps
// under an id has to follow at once, or the next line goes into somebody else's chat.
// lib/store-events.ts moves the store's own (the open page, the lists, the tasks) and then everyone who follows here.
// Owns: the way from an old id to the new one, and who follows. Never: keeps an id itself, or changes a word a person wrote.

import { batch } from '@preact/signals';
import { parseStamp } from '../../shared/stamp.ts';

/** The id a thing has now; any other string comes back as it is. */
export type IdMover = (id: string) => string;

const followers: Array<(to: IdMover) => void> = [];

/** How often the ids moved here: a list the PC read before a move names other chats now (store.ts loadAll). */
export let moves = 0;

/** A module that keeps ids of its own follows here. */
export const onIdsMoved = (follow: (to: IdMover) => void): void => { followers.push(follow); };

/** `value` with every string that is an id moved, keys too; what is no plain data stays the same object. */
export function movedIn<T>(value: T, to: IdMover): T {
  if (typeof value === 'string') return to(value) as T;
  if (Array.isArray(value)) return value.map((item) => movedIn(item, to)) as T;
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [to(key), movedIn(item, to)])) as T;
}

/** `sources`: the user and PC of an id, before and now ("1.1" → "1.6"); its count stays. `first` runs before those who follow. */
export function moveIds(sources: ReadonlyArray<readonly [from: string, to: string]>, first: (to: IdMover) => void): void {
  const by = new Map(sources);
  const to: IdMover = (id) => {
    const at = parseStamp(id);
    const source = at && by.get(`${at.user}.${at.device}`);
    return source ? `${source}.${at.counter}` : id;
  };
  moves += 1;
  batch(() => {
    first(to);
    for (const follow of followers) follow(to);
  });
}
