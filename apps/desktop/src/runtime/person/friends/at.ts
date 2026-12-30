// What the pieces of friends share while this process speaks for My ID (29.12.2026, index.ts makes it, one per time the lock is held).
// Owns: that shape and which devices of a list are live. Never: a step of its own.

import { standingOf, type Entries } from '../../../shared/person/index.ts';
import type { FriendLines } from './lines.ts';
import type { Post } from './post.ts';
import type { FriendBook } from './store.ts';

export interface FriendsAt {
  /** This person: the root key of their My ID. */
  root: string;
  /** This device's key. */
  me: string;
  book: FriendBook;
  lines: FriendLines;
  post: Post;
  /** This person's whole list; undefined when it cannot be read just now. */
  own(): Entries | undefined;
  /** This device's signature, base64url. */
  sign(text: string): string;
  now(): number;
  /** Who is there, a name, an unread count, a request: the screen's `Friends` may be another now. */
  changed(): void;
  /** Lines in the chat with this friend changed. */
  wrote(friend: string): void;
}

/** The devices that are in this list now; none, once the My ID is finished. */
export function liveOf(list: Entries): string[] {
  const { in: keys, finished } = standingOf(list);
  return finished ? [] : [...keys];
}
