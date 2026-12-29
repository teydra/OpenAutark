// Devices of people who are friends, for tests: the real service of friends (runtime/person/friends) on a folder and a clock of the
// test, and a mail between them that carries what the box for texts would carry, when the test lets it. How two people become
// friends is not here: `friends()` writes the two rows as an adding leaves them.

import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import type { OpenPost, Post } from '../../../src/runtime/person/friends/post.ts';
import { Friends, type FriendsDeps } from '../../../src/runtime/person/friends/index.ts';
import { FriendBook } from '../../../src/runtime/person/friends/store.ts';
import type { Speaker } from '../../../src/runtime/person/speaker.ts';
import type { PersonStore } from '../../../src/runtime/person/store.ts';
import { friendText } from '../../../src/shared/link/typed/proof.ts';
import type { FriendBody, FriendCalled, FriendChat, FriendRow, FriendSaid, Friends as State } from '../../../src/shared/model/friends.ts';
import { joined, type Entries, type Entry } from '../../../src/shared/person/index.ts';
import { key, listOf, said as entriesOf } from './people.ts';
import { fakeTimers, type FakeTimers } from './timers.ts';

export const BEGIN = Date.UTC(2027, 0, 1, 10, 30);
const quiet = { debug() {}, info() {}, warn() {}, error() {} };

interface Box { reader?: (from: string, said: unknown) => string; sent?: (to: string, id: string) => void; pairs(): Iterable<string> }
interface Letter { from: string; to: string; id: string; said: FriendSaid; until?: number }

export class Mail {
  readonly time: FakeTimers = fakeTimers(BEGIN);
  waiting: Letter[] = [];
  /** What each device was asked to read and what it said to it, in order. */
  readonly read: { from: string; to: string; w: string; came: string }[] = [];
  /** Devices that are switched off, by letter. */
  readonly off = new Set<string>();
  readonly #at = new Map<string, Box>();
  /** By device key: whose it is. Devices of one person have a way to each other without a friend. */
  readonly whose = new Map<string, Person>();

  readonly open: OpenPost = ({ me, pairs }) => {
    const here: Box = { pairs };
    this.#at.set(me, here);
    const post: Post = {
      send: (to, id, said, { until } = {}) => {
        if (JSON.stringify(said).length > 87_900) return false;
        if (!this.waiting.some((one) => one.from === me && one.to === to && one.id === id)) this.waiting.push({ from: me, to, id, said, ...(until === undefined ? {} : { until }) });
        return true;
      },
      forget: (to, which) => { this.waiting = this.waiting.filter((one) => one.from !== me || one.to !== to || !!which && !which(one.id)); },
      onSent: (run) => { here.sent = run; },
      reads: (reader) => { here.reader = reader; },
      seconds: () => Math.floor(this.time.at / 1000),
      look: () => {}, close: () => { if (this.#at.get(me) === here) this.#at.delete(me); },
    };
    return post;
  };

  /** A device says this, whoever it is. The answer of the one it goes to. */
  says(from: string, to: string, body: unknown, id = 'line_0001', at = this.time.at): string {
    return this.#give(key(from).pub, key(to).pub, { kind: 'friend', id, at, body: body as FriendBody });
  }
  /** Both ends hold a way to each other, and both are on. */
  #open(from: string, to: string): boolean {
    const one = (a: string, b: string) => !!this.#at.get(a)?.reader && !this.off.has(nameOf(a)) && (this.whose.get(a) === this.whose.get(b) || [...this.#at.get(a)!.pairs()].includes(b));
    return one(from, to) && one(to, from);
  }
  #give(from: string, to: string, said: FriendSaid): string {
    const came = this.#at.get(to)!.reader!(from, JSON.parse(JSON.stringify(said)));
    this.read.push({ from: nameOf(from), to: nameOf(to), w: String(said.body?.w), came });
    return came;
  }

  /** Everything goes where it can, and what that leads to as well. */
  flow(): void {
    for (let rounds = 0; ; rounds++) {
      if (rounds > 200) throw new Error('the devices never stop telling each other');
      this.time.run(1);
      this.waiting = this.waiting.filter(({ until }) => until === undefined || until > this.time.at / 1000);
      const now = this.waiting.filter(({ from, to }) => this.#open(from, to));
      if (!now.length) return;
      for (const one of now) {
        if (!this.waiting.includes(one) || this.#give(one.from, one.to, one.said) === 'later') continue;
        this.waiting = this.waiting.filter((other) => other !== one);
        this.#at.get(one.from)?.sent?.(one.to, one.id);
      }
    }
  }
  /** What waits for a device, by its kind. */
  for(to: string): string[] { return this.waiting.filter((one) => one.to === key(to).pub).map(({ said }) => said.body.w); }
}

const ALL = [...'ABCDEFXMNO'].map((name) => key(name));
export const nameOf = (pub: string): string => ALL.find((one) => one.pub === pub)?.name ?? '?';

/** A person: `root` is the letter of their My ID, their list in the letters of people.ts ('R:A' is the first device). */
export interface Person { root: string; name: string; list: Entries }
export const person = (root: string, name: string, list: string): Person => ({ root, name, list: listOf(entriesOf(list, key(root))) });
/** Their list goes on. */
export const goes = (one: Person, more: string): void => { one.list = joined(one.list, entriesOf(more, key(one.root)) as Entry[]); };

export interface Device {
  friends: Friends; dir: string; person: Person; events: { event: string; data: unknown }[]; notices: string[];
  /** Speaks for the My ID from now on; false: friends stay closed. */
  speak(): boolean;
  state(): Promise<State>;
  chat(friend: Person): Promise<string[]>;
  /** This person's lines with their clock: '…' waits, '✓' the friend has it. */
  clocks(friend: Person): Promise<string[]>;
  write(friend: Person, text: string, id?: string): Promise<void>;
  calls(): FriendCalled[];
}

/** One Autark. `on`: a second company of the PC, on the folder of that device. */
export function device(t: TestContext, mail: Mail, one: Person, letter: string, on?: Device, more: Partial<FriendsDeps> = {}): Device {
  const dir = on?.dir ?? path.join(mkdtempSync(path.join(os.tmpdir(), 'wf-friends-')), 'friends');
  if (!on) t.after(() => rmSync(path.dirname(dir), { recursive: true, force: true }));
  const me = key(letter);
  mail.whose.set(me.pub, one);
  const events: Device['events'] = [];
  const notices: string[] = [];
  const store = { friends: dir, look: () => ({ is: 'in', root: key(one.root).pub, list: one.list }) } as unknown as PersonStore;
  const friends = new Friends({
    store, bus: { emit: (event: string, data: unknown) => { events.push({ event, data }); } } as unknown as FriendsDeps['bus'],
    clock: { now: mail.time.now } as FriendsDeps['clock'], timers: mail.time.timers as unknown as FriendsDeps['timers'], log: quiet as unknown as FriendsDeps['log'],
    host: { notify: async ({ title, body }) => { notices.push(`${title}: ${body}`); return false; }, unnotify: async () => {} },
    name: () => one.name, call: () => Promise.reject(new Error('nobody speaks')), lookMs: 20, post: mail.open, ...more,
  });
  t.after(() => friends.stop());
  const lines = async (friend: Person) => (await friends.ask('friendChat', { id: key(friend.root).pub }) as FriendChat).lines;
  const speaker = { sign: (data: Uint8Array) => me.sign(Buffer.from(data).toString('utf8')), way: () => one.list } as unknown as Speaker;
  return {
    friends, dir, person: one, events, notices,
    speak: () => !!friends.open({ speaker, me: me.pub, root: key(one.root).pub, places: () => [] }),
    state: () => friends.ask('friends', undefined) as Promise<State>,
    chat: async (friend) => (await lines(friend)).map(({ text, mine }) => (mine ? `me: ${text}` : text)),
    clocks: async (friend) => (await lines(friend)).filter(({ mine }) => mine).map(({ text, got }) => `${text} ${got ? '✓' : '…'}`),
    write: async (friend, text, id = `line_${text.replace(/\W/g, '')}`) => { await friends.ask('friendSend', { id: key(friend.root).pub, line: id, text }); },
    calls: () => events.filter(({ event }) => event === 'myId.friendCall').map(({ data }) => data as FriendCalled),
  };
}

/** The row `one` has about `other`, as an adding between their devices `by` and `their` leaves it. */
export function rowOf(one: Person, by: string, other: Person, their: string, n = 1): FriendRow {
  const [me, them] = [key(one.root).pub, key(other.root).pub];
  const note = (from: string, to: string, signer: string) => ({ me: from, them: to, by: key(signer).pub, signed: key(signer).sign(friendText(from, to, key(signer).pub)) });
  return { id: them, n, name: other.name, at: BEGIN + n, mine: note(me, them, by), theirs: note(them, me, their), list: other.list };
}
/** Puts a row where the device keeps its friends. */
export function has(at: Device, row: FriendRow): void {
  const book = new FriendBook(at.dir, { log: quiet, ever: () => true });
  const me = key(at.person.root).pub;
  if (!book.ready(me)) throw new Error('no folder');
  book.change(me, ({ friends }) => { friends.set(row.id, row); });
}
