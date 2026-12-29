// Who is written to, and what each of them still has to hear (29.12.2026).
//   a friend's live device       this person's whole list, whenever it is another than the one it was last heard to have
//   an own other device          every friend's row, removed ones too, in the same way
//   a line                       goes to all devices of that friend, and as a copy to the own ones
// What a device has is written down once it confirmed it (`told` in friends.json), so nothing hangs on which process was speaking or
// whether the box for texts survived. At each start the lines without a confirmation are handed over once more, under the same ids.
// Owns: which device keys belong to whom right now, and that debt. Never: what may come in (said.ts), how it travels (post.ts).

import type { FriendBody, FriendLine, FriendRow } from '../../../shared/model/friends.ts';
import { standingOf, type Entries } from '../../../shared/person/index.ts';
import { liveOf, type FriendsAt } from './at.ts';
import { isLineId } from './lines.ts';
import { listDigest, present, rowDigest, type Book } from './store.ts';

/** Of one friend; nobody makes this PC keep more ways open for a single person. */
const MOST_DEVICES = 20;

interface Pairs { book: Book; list: Entries | undefined; own: string[]; friends: Map<string, FriendRow> }

export class Owed {
  readonly #at: FriendsAt;
  /** Keys something may still wait for. */
  #known: Set<string>;
  #last: Pairs | undefined;

  constructor(at: FriendsAt) {
    this.#at = at;
    this.#known = new Set(Object.keys(at.book.read(at.root).told));
    at.post.onSent((to, id) => this.#sent(to, id));
  }

  /** The devices of all friends who are not removed: a way for texts each. */
  pairs(): string[] { return [...this.#pairs().friends.keys()]; }
  own(): string[] { return this.#pairs().own; }
  friendOf(device: string): FriendRow | undefined { return this.#pairs().friends.get(device); }
  devicesOf(friend: string): string[] {
    return [...this.#pairs().friends].filter(([, { id }]) => id === friend).map(([device]) => device);
  }

  /** After every change of friends or of this person's list, and at the start. */
  look(): void {
    const { book, root, post } = this.#at;
    const { list, own, friends } = this.#pairs();
    if (!list) return; // who is meant is not known just now; the next look does it
    const live = new Set([...own, ...friends.keys()]);
    const left = [...this.#known].filter((key) => !live.has(key));
    for (const key of left) post.forget(key);
    this.#known = live;
    this.#tell((told) => { for (const key of left) delete told[key]; }, left.some((key) => book.read(root).told[key]));

    const { told, friends: rows } = book.read(root);
    const mine = listDigest(list);
    for (const device of friends.keys()) if (told[device]?.[''] !== mine) this.#newest(device, 'list:', mine, { w: 'list', list });
    for (const device of own) {
      for (const row of rows.values()) {
        const digest = rowDigest(row);
        if (told[device]?.[row.id] !== digest) this.#newest(device, `row:${row.id}:`, digest, { w: 'row', row });
      }
    }
    post.look();
  }

  /** This friend was added just now: whatever their devices had before counts no more. */
  anew(friend: string): void {
    const devices = this.devicesOf(friend);
    const { told } = this.#at.book.read(this.#at.root);
    this.#tell((change) => { for (const device of devices) delete change[device]; }, devices.some((device) => told[device]));
  }

  /** An own device has this row, because it sent it. */
  has(device: string, row: FriendRow): void { this.#tell((told) => { (told[device] ??= {})[row.id] = rowDigest(row); }); }

  /** A line written here. */
  line(friend: string, line: FriendLine): void {
    this.#toFriend(friend, line);
    for (const device of this.own()) this.#send(device, line.id, line.at, { w: 'copy', friend, text: line.text });
  }

  /** The lines nobody confirmed, to every device the friend has now. */
  again(friend?: string): void {
    const { book, root, lines } = this.#at;
    for (const { id } of present(book.read(root))) {
      if (friend !== undefined && id !== friend) continue;
      try { for (const line of lines.waiting(id)) this.#toFriend(id, line); } catch { /* this chat cannot be read now; the next start does it */ }
    }
  }

  #toFriend(friend: string, { id, at, text }: FriendLine): void {
    for (const device of this.devicesOf(friend)) this.#send(device, id, at, { w: 'line', text });
  }
  /** Of a kind only the newest waits. */
  #newest(device: string, kind: string, digest: string, body: FriendBody): void {
    const id = kind + digest;
    this.#at.post.forget(device, (one) => one.startsWith(kind) && one !== id);
    this.#send(device, id, this.#at.now(), body);
  }
  #send(to: string, id: string, at: number, body: FriendBody): void { this.#at.post.send(to, id, { kind: 'friend', id, at, body }); }

  #sent(to: string, id: string): void {
    const [kind, first = '', second = ''] = id.split(':');
    if (kind === 'list') this.#tell((told) => { (told[to] ??= {})[''] = first; });
    else if (kind === 'row') this.#tell((told) => { (told[to] ??= {})[first] = second; });
    else if (isLineId(id)) {
      const friend = this.friendOf(to)?.id; // an own device had the copy: that says nothing about the friend
      try { if (friend && this.#at.lines.got(friend, id)) this.#at.wrote(friend); } catch { /* the clock stays, and the line goes out once more */ }
    }
  }

  /** What could not be written down is sent once more, no harm. */
  #tell(work: (told: Record<string, Record<string, string>>) => void, needed = true): void {
    if (needed) try { this.#at.book.change(this.#at.root, ({ told }) => work(told)); } catch { /* as above */ }
  }

  #pairs(): Pairs {
    const { book: books, root, me } = this.#at;
    const book = books.read(root);
    const list = this.#at.own() ?? this.#last?.list;
    if (this.#last?.book === book && this.#last.list === list) return this.#last;
    const mine = list && standingOf(list);
    const friends = new Map<string, FriendRow>();
    for (const row of list ? present(book) : []) {
      for (const key of liveOf(row.list).slice(0, MOST_DEVICES)) if (!mine!.ever.has(key) && !friends.has(key)) friends.set(key, row);
    }
    return (this.#last = { book, list, own: list ? liveOf(list).filter((key) => key !== me) : [], friends });
  }
}
