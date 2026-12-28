// Two PCs that were apart can give one number to two things. A removal is of one of them, never of the number: the line of
// a number carries on every removal of another thing that had it, each with its own version, and each counts only against
// its own thing. So what lives stays on every PC, and what was deleted goes on each that still holds it, whoever it meets.
// Another CEO's PC hears no names, only with what lives here that something else had its number and when it was deleted (over).
// A line that takes the place of a removal goes out above it, or an older app, which passes over all this, would let the
// removal win. What it was before (`was`) still decides between a person's own PCs: that step is no change
// of theirs and outranks neither an edit nor a deletion of this very thing made meanwhile.
// Owns: these removals and that version, and what follows when two lines of a number meet. Never: writes a row (apply.ts).

import { isStamp } from '../../../shared/stamp.ts';
import type { Db } from '../../db/database.ts';
import { KvRepo } from '../../store/kv.ts';
import { removedChat, removedChatMark, thingHere, sameThing, type Thing } from './chat-ref.ts';
import { taskRoom } from './deleted-chats.ts';
import type { Entry, Feed, Version } from './feed.ts';
import type { State, Wire } from './kinds/kind.ts';

type Ver = Pick<Version, 'l' | 'at' | 'by'>;
/** A removal of one thing: `h` names it as its line in the list does (chat-ref.ts). */
type Told = Ver & { h: string };
/** What goes along with a line between a person's own PCs. */
export interface Past { gone: Told[]; was?: Ver }
/** kv, by number (restamp.ts moves it along); `v`: the line `was` is about, any other line is its own version. */
interface Book extends Past { v?: Ver }

/** More things than these never had one number; what a PC sends is not kept without end. */
const MOST = 20;
const ns = (kind: string) => `sync.buried.${kind}`;
const later = (a: Ver, b: Ver) => (a.l !== b.l ? a.l > b.l : a.at !== b.at ? a.at > b.at : a.by > b.by);
const alike = (a: Ver, b: Ver) => a.l === b.l && a.at === b.at && a.by === b.by;
const ver = ({ l, at, by }: Ver): Ver => ({ l, at, by });
const isVer = (value: unknown): value is Ver => {
  const { l, at, by } = (value ?? {}) as Ver;
  return Number.isSafeInteger(l) && Number.isFinite(at) && typeof by === 'string';
};
const thingOf = (kind: string, id: string, h: string): Thing | undefined => removedChat({ kind, id, seq: 0, l: 0, at: 0, by: '', gone: true, h });

const open = (db: Db, kind: string, id: string): Book => new KvRepo(db).get<Book>(ns(kind), id) ?? { gone: [] };
/** The version this line's own change has. */
const own = (book: Book, line: Entry): Ver => (book.was && book.v && alike(book.v, line) ? book.was : ver(line));

/** What a person's own PC hears along with this line. */
export function pastOf(db: Db, line: Entry): Past | undefined {
  if (line.kind !== 'tasks' && line.kind !== 'conversations') return undefined;
  const book = open(db, line.kind, line.id);
  const was = own(book, line);
  if (!book.gone.length && alike(was, line)) return undefined;
  return { gone: book.gone, ...(alike(was, line) ? {} : { was }) };
}

/** When something else under this number was last deleted: all that someone else's PC hears of it, never which thing it was. */
export function buriedBy(db: Db, kind: string, id: string): Ver | undefined {
  if (kind !== 'tasks' && kind !== 'conversations') return undefined;
  const [first, ...rest] = open(db, kind, id).gone;
  return first && ver(rest.reduce((newest, told) => (later(told, newest) ? told : newest), first));
}

/**
 * `take`: the arriving line counts, under this version; without it the versions decide as ever. `drop`: what is here was deleted
 * and goes first. `note`: keeps what was learned, called in the very step that writes the line, or a PC asking in between
 * would hear one without the other. `stays`: what is here counts.
 */
export type Met = { take?: Ver; drop?: Wire; note: (now: Ver) => void } | 'stays' | 'again';

/**
 * What an arriving task or chat, or its removal, is to what this PC holds under the number. Undefined: nothing here says
 * they are two things, and the versions decide as ever. `ownPc`: it comes from another PC of this person, which says what
 * it knows; any other says no names, and only what plainly is another thing than the one removed here comes in.
 */
export function meet({ db, feed, now, self }: { db: Db; feed: Feed; now: number; self: string }, wire: Wire, ownPc: boolean): Met | undefined {
  const { k, id } = wire;
  if ((k !== 'tasks' && k !== 'conversations') || !isStamp(id)) return undefined;
  const line = feed.get(k, id);
  const came: Thing | undefined = !wire.s ? thingOf(k, id, removedChatMark(wire))
    : k === 'tasks' ? { roomTaskAt: Number(wire.s.created_at) } : { chatRef: text(wire.s.chat_ref), chatCreatedAt: Number(wire.s.created_at), roomTaskAt: wire.roomTaskAt };
  if (!came) return undefined;
  const same = (a: Thing, b: Thing) => sameThing(db, k, id, a, b);
  const gone = line?.gone ? removedChat(line) : undefined;
  const here = line && !line.gone ? thingHere(db, k, id) : undefined;
  const book = open(db, k, id);
  // Another CEO's PC says that something under this number was deleted, and that it is not what came: then it is what is here.
  const over = !ownPc && wire.s && line && here && isVer(wire.over) && same(here, came) === false
    ? { ...ver(wire.over), h: removedChatMark({ k, id, ...ver(wire.over), s: null, ...here }) } : undefined;
  // She changed what was deleted here meanwhile: nobody deleted what has the number now.
  const changed = !ownPc && wire.s && here && same(here, came) === false && book.gone.some(({ h }) => same(thingOf(k, id, h)!, came) === true);
  if (!ownPc && !(over && thingOf(k, id, over.h)) && !changed && !(wire.s && gone && same(gone, came) === false)) return undefined;

  const told = [...book.gone];
  const said: Told[] = ownPc && Array.isArray(wire.past?.gone) ? wire.past.gone.slice(0, MOST).filter((one) => isVer(one) && typeof one.h === 'string' && thingOf(k, id, one.h)) : [];
  const wireVer = ownPc && isVer(wire.past?.was) ? ver(wire.past.was) : ver(wire);
  if (ownPc && !wire.s) said.push({ ...wireVer, h: removedChatMark(wire) });
  const of = (list: Told[], thing: Thing) => list.filter(({ h }) => same(thingOf(k, id, h)!, thing) === true)
    .reduce<Told | undefined>((newest, one) => (!newest || later(one, newest) ? one : newest), undefined);
  const learn = (one: Told): boolean => {
    const thing = thingOf(k, id, one.h)!;
    const known = of(told, thing);
    if (known && !later(one, known)) return false;
    if (known) told.splice(told.indexOf(known), 1);
    told.push({ ...ver(one), h: one.h });
    return true;
  };
  if (line && gone) learn({ ...own(book, line), h: line.h }); // no news to the others: the line itself said it
  if (over) learn(over);
  const grew = said.map(learn).includes(true);
  const more = told.some((one) => { const heard = of(said, thingOf(k, id, one.h)!); return !heard || later(one, heard); });
  const plain = k === 'conversations' && !taskRoom(db, id); // a chat deleted stays so, whatever was written there since (deleted-chats.ts)
  const dead = (thing: Thing, at: Ver) => { const removal = of(told, thing); return removal && (plain || later(removal, at)) ? removal : undefined; };
  const save = (v?: Ver, was?: Ver) => {
    if (!told.length && !was) return;
    const kept = told.sort((a, b) => (later(a, b) ? -1 : 1)).slice(0, MOST);
    new KvRepo(db).set(ns(k), id, { gone: kept, ...(v && was && !alike(v, was) ? { v: ver(v), was } : {}) } satisfies Book, now);
  };
  /** With the line, under the version it got. What another answer brought meanwhile stays. */
  const noted = (v: Ver) => (now: Ver) => {
    open(db, k, id).gone.forEach(learn);
    save(now, alike(now, v) ? wireVer : undefined);
  };
  const above = (): Ver => ({ l: Math.max(feed.clock(), wire.l + 1), at: now, by: self });

  /** What is here counts. The others hear it once more when this PC learned of a removal, or when what came stands above it. */
  const stays = (outranked: boolean): Met => db.tx(() => {
    const base = line ?? { gone: true, h: of(told, came)!.h, ...ver(of(told, came)!) };
    const was = line ? own(book, line) : ver(base);
    if (!grew && !outranked) return 'stays';
    const v = above();
    feed.put(k, id, { ...v, gone: base.gone, h: base.h });
    save(v, was);
    if (k === 'conversations' && !base.gone) feed.bumpChat(id); // who held the deleted chat passed them by
    return 'again';
  });
  /** What came counts; above what is here and what only this PC knew, or the sender would not hear that again. */
  const take = (drop?: Told): Met => {
    const v = (ownPc && more) || (line && !later(wire, line)) ? above() : ver(wire);
    if (k === 'conversations' && grew && here && !drop) feed.bumpChat(id);
    return { take: v, note: noted(v), ...(drop ? { drop: { k, id, ...ver(drop), s: null, ...thingOf(k, id, drop.h) } } : {}) };
  };

  if (here && line) {
    const which = same(here, came);
    if (which === undefined) return undefined;
    const mine = own(book, line);
    if (!which) {
      const removal = dead(here, mine);
      if (removal) return take(wire.s ? removal : undefined);
      return ownPc ? stays(false) : changed ? stays(later(wire, line)) : undefined; // both live: only a person's own PCs keep each its own
    }
    if (!wire.s) return dead(came, mine) ? take() : stays(later(wire, line));
    if (!told.length && !book.was && !wire.past) return undefined; // one thing only: as ever
    if (alike(wireVer, mine)) return later(wire, line) ? (more ? take() : { note: noted(ver(wire)) }) : grew ? stays(false) : undefined;
    return later(wireVer, mine) ? take() : later(wire, line) || grew ? stays(later(wire, line)) : undefined;
  }
  if (line && !line.gone) return undefined; // its row cannot be read here
  if (wire.s) {
    if (dead(came, wireVer)) return stays(!line || later(wire, line));
    if (!told.length || (line?.gone && (!gone || same(gone, came) === undefined))) return undefined;
    return take();
  }
  if (!line) return { note: noted(ver(wire)) };
  if (!gone) return undefined;
  return later(wire, line) ? take() : grew ? stays(false) : 'stays';
}

const text = (value: State[string]) => (typeof value === 'string' && value ? value : undefined);
