// Two people become friends (29.12.2026): what both sides do once the digits, a code or a tap proved who is there. The one who asks
// (adding.ts) and the one who is asked (asked.ts) end here in the same row.
// - Each side signs a note for the other one. Whoever is asked gets the other's note a moment later (`noted`).
// - Added again after a removal: `n` goes up, so the new row wins over the removed one on every device. Added while the friend is
//   there already: the same row with the new note and name.
// Owns: that row. Never: a proof (shared/link/typed), what goes out afterwards (owed.ts).

import type { FriendNote } from '../../../shared/link/find/messages.ts';
import { friendText } from '../../../shared/link/typed/proof.ts';
import type { FriendRow } from '../../../shared/model/friends.ts';
import { joined, standingOf, type Entries } from '../../../shared/person/index.ts';
import { plain } from '../notes.ts';
import { liveOf, type FriendsAt } from './at.ts';
import { hasRoom, listOf } from './store.ts';

export interface Came { id: string; key: string; name: unknown; list: unknown; theirs?: FriendNote }

/** The list of whoever proved to be there, if it holds, is somebody else's than this person's and has that device in it now. */
export function theirList(at: FriendsAt, { id, key, list: given }: Pick<Came, 'id' | 'key' | 'list'>): Entries | undefined {
  const own = at.own();
  if (!own || id === at.root || standingOf(own).ever.has(key)) return undefined;
  const list = listOf(given, id);
  return list && liveOf(list).includes(key) ? list : undefined;
}

export const roomFor = (at: FriendsAt, id?: string): boolean => {
  const book = at.book.read(at.root);
  const known = id === undefined ? undefined : book.friends.get(id);
  return !!known && !known.gone || hasRoom(book);
};

/** Throws when it could not be written; then nobody was added. */
export function befriend(at: FriendsAt, { id, name, theirs }: Came, list: Entries): { row: FriendRow; mine: FriendNote } {
  const mine: FriendNote = { me: at.root, them: id, by: at.me, signed: at.sign(friendText(at.root, id, at.me)) };
  let row!: FriendRow;
  at.book.change(at.root, ({ friends }) => {
    const before = friends.get(id);
    row = {
      id, n: before ? before.n + (before.gone ? 1 : 0) : 1, name: plain(name) || before?.name || 'Friend', at: at.now(),
      ...(theirs ? { theirs } : before && !before.gone && before.theirs ? { theirs: before.theirs } : {}), mine,
      list: before ? joined(before.list, list) : list,
    };
    friends.set(id, row);
  });
  return { row, mine };
}

/** The other one's note came back, already checked by the ceremony. */
export function noted(at: FriendsAt, note: FriendNote): void {
  at.book.change(at.root, ({ friends }) => {
    const row = friends.get(note.me);
    if (row && !row.gone) friends.set(row.id, { ...row, theirs: { me: note.me, them: note.them, by: note.by, signed: note.signed } });
  });
}
