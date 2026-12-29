// What a device may say about friends, checked anew at every message (29.12.2026). Five words, and nothing else is ever read:
//   from a live device of a friend who is not removed    line, list, call
//   from another device of this person                   row, copy
// Everything else is refused, whoever sends it: no word here leads to a function, a file or a company.
// - 'kept' only once it is on the disk; a list or disk that cannot be read just now makes it 'later', and it comes again.
// - The same message twice changes nothing: lines go by their id, rows and lists are joined.
// Owns: who may say what, and what it does to rows and lines. Never: when something goes out (owed.ts), a call's steps (calls.ts).

import type { FriendBody, FriendRow, FriendSaid } from '../../../shared/model/friends.ts';
import { joined, standingOf } from '../../../shared/person/index.ts';
import type { FriendsAt } from './at.ts';
import { isLineId, isLineText } from './lines.ts';
import type { Owed } from './owed.ts';
import type { Read } from './post.ts';
import { listOf, rowDigest, rowOf, rowsJoined } from './store.ts';

export interface SaidTo {
  /** A new line of theirs. */
  line(friend: FriendRow, text: string): void;
  /** False: it says nothing that holds. */
  call(friend: FriendRow, device: string, body: Extract<FriendBody, { w: 'call' }>): boolean;
  /** This friend was removed on another device. */
  gone(friend: string): void;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export class Said {
  readonly #at: FriendsAt;
  readonly #owed: Owed;
  readonly #to: SaidTo;
  constructor(at: FriendsAt, owed: Owed, to: SaidTo) { this.#at = at; this.#owed = owed; this.#to = to; }

  /** Throws when it cannot be kept now: the post then has it come again. */
  read(from: string, value: unknown): Read {
    const { id, at, body } = (isRecord(value) ? value : {}) as Partial<FriendSaid>;
    if (typeof id !== 'string' || !id || id.length > 200 || typeof at !== 'number' || !Number.isFinite(at) || !isRecord(body)) return 'refused';
    if (!this.#at.own()) return 'later'; // whose device this is cannot be told
    if (this.#owed.own().includes(from)) {
      if (body.w === 'row') return this.#row(from, body.row);
      return body.w === 'copy' ? this.#copy(id, at, body.friend, body.text) : 'refused';
    }
    const friend = this.#owed.friendOf(from);
    if (!friend) return 'refused';
    if (body.w === 'line') return this.#line(friend, id, at, body.text);
    if (body.w === 'list') return this.#list(friend, body.list);
    return body.w === 'call' && this.#to.call(friend, from, body as Extract<FriendBody, { w: 'call' }>) ? 'kept' : 'refused';
  }

  #line(friend: FriendRow, id: string, at: number, text: unknown): Read {
    if (!isLineId(id) || !isLineText(text)) return 'refused';
    // Their clock may run ahead; a line from tomorrow would stay on top of the list until then.
    if (this.#at.lines.add(friend.id, { id, at: Math.min(at, this.#at.now()), text })) {
      this.#at.wrote(friend.id);
      this.#to.line(friend, text);
    }
    return 'kept';
  }

  #list(friend: FriendRow, value: unknown): Read {
    const list = listOf(value, friend.id);
    if (!list) return 'refused';
    if (joined(friend.list, list) === friend.list) return 'kept';
    this.#at.book.change(this.#at.root, ({ friends }) => {
      const row = friends.get(friend.id);
      if (row) friends.set(row.id, { ...row, list: joined(row.list, list) });
    });
    this.#owed.look();
    this.#owed.again(friend.id);
    return 'kept';
  }

  #row(from: string, value: unknown): Read {
    const { book, root } = this.#at;
    const own = standingOf(this.#at.own()!);
    const row = rowOf(value, root, (key) => own.ever.has(key));
    if (!row) return 'refused';
    const before = book.read(root).friends.get(row.id);
    const next = before ? rowsJoined(before, row) : row;
    if (!before || rowDigest(before) !== rowDigest(next)) {
      book.change(root, ({ friends }) => { friends.set(next.id, next); });
      if (next.gone && !before?.gone) this.#to.gone(next.id);
      this.#at.changed();
    }
    if (rowDigest(next) === rowDigest(row)) this.#owed.has(from, row); // else it has to hear what came of it
    this.#owed.look();
    if (!next.gone) this.#owed.again(next.id);
    return 'kept';
  }

  #copy(id: string, at: number, friend: unknown, text: unknown): Read {
    if (typeof friend !== 'string' || !isLineId(id) || !isLineText(text)) return 'refused';
    const row = this.#at.book.read(this.#at.root).friends.get(friend);
    if (!row || row.gone) return 'refused';
    // The device it was written on sends it to the friend, not this one: here it counts as sent.
    if (this.#at.lines.add(friend, { id, at: Math.min(at, this.#at.now()), text, mine: true, got: true })) this.#at.wrote(friend);
    return 'kept';
  }
}
