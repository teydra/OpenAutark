// Two PCs that were apart can give one number to two things. A removal is of one of them, never of the number: the line of
// a number carries on every removal of another thing that had it, each with its own version, and each counts only against
// its own thing. So what lives stays on every PC, and what was deleted goes on each that still holds it, whoever it meets.
// Another CEO's PC hears no names, only with what lives here that something else had its number and when it was deleted (over).
// A line that takes the place of a removal goes out above it, or an older app, which passes over all this, would let the
// removal win. That step (`raised`) is no change of theirs: the version before it still decides between a person's own PCs,
// also when an older app sends the raised line back, and outranks neither an edit nor a deletion made meanwhile.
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
/** A line went out once more under the first version, and says no more than it did under the second. */
type Raised = [to: Ver, from: Ver];
/** What goes along with a line between a person's own PCs; in kv by number (restamp.ts moves it along). */
export interface Past { gone: Told[]; raised: Raised[] }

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

const open = (db: Db, kind: string, id: string): Past => new KvRepo(db).get<Past>(ns(kind), id) ?? { gone: [], raised: [] };
/** The version of the change itself, before any step up. Each step leads to an earlier version, so this ends. */
function own(raised: Raised[], line: Ver): Ver {
  const step = raised.find(([to]) => alike(to, line));
  return step ? own(raised, step[1]) : ver(line);
}

/** What a person's own PC hears along with this line. */
export function pastOf(db: Db, line: Entry): Past | undefined {
  if (line.kind !== 'tasks' && line.kind !== 'conversations') return undefined;
  const book = open(db, line.kind, line.id);
  return book.gone.length || book.raised.length ? book : undefined;
}

/** An older app of the same person passes over all this and keeps what it has when another thing comes under its number:
 * the removals of the others go ahead of the line, by name, or what was deleted would stay there. Not ahead of a chat that
 * lives: for an older app a chat deleted stays so, whatever chat comes next. It keeps the one it has until it is updated. */
export function goneBefore(db: Db, line: Entry): Wire[] {
  const { kind: k, id } = line;
  if (k !== 'tasks' && k !== 'conversations') return [];
  if (!line.gone && k === 'conversations' && !taskRoom(db, id)) return [];
  const now = line.gone ? removedChat(line) : thingHere(db, k, id);
  return !now ? [] : open(db, k, id).gone.filter((one) => later(line, one) && sameThing(db, k, id, thingOf(k, id, one.h)!, now) === false)
    .map((one) => ({ k, id, ...ver(one), s: null, ...thingOf(k, id, one.h), ...(k === 'tasks' ? { roomRef: null } : {}) })); // without roomRef it takes a task's removal for that of any task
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
 * it knows; any other says no names, and only what plainly is another thing than the one removed here comes in. `hears`: it
 * learns from a line what else had the number. An older app never does: two PCs would go above each other without end.
 */
export function meet({ db, feed, now, self }: { db: Db; feed: Feed; now: number; self: string }, wire: Wire, ownPc: boolean, hears = false): Met | undefined {
  const { k, id } = wire;
  if ((k !== 'tasks' && k !== 'conversations') || !isStamp(id)) return undefined;
  const line = feed.get(k, id);
  const came: Thing | undefined = !wire.s ? thingOf(k, id, removedChatMark(wire))
    : k === 'tasks' ? { roomTaskAt: Number(wire.s.created_at) } : { chatRef: text(wire.s.chat_ref), chatCreatedAt: Number(wire.s.created_at), roomTaskAt: wire.roomTaskAt };
  const same = (a: Thing, b: Thing) => sameThing(db, k, id, a, b);
  const gone = line?.gone ? removedChat(line) : undefined;
  const here = line && !line.gone ? thingHere(db, k, id) : undefined;
  const book = open(db, k, id);
  // Someone else's removal has no name, and what is here stands above it and above that of something else: that one is meant.
  if (!ownPc && !wire.s && line && here && !later(wire, line) && book.gone.some(({ h }) => same(thingOf(k, id, h)!, here) === false)) return 'stays';
  if (!came) return undefined;
  // Another CEO's PC says that something under this number was deleted, and that it is not what came: then it is what is here.
  const over = !ownPc && wire.s && line && here && isVer(wire.over) && same(here, came) === false
    ? { ...ver(wire.over), h: removedChatMark({ k, id, ...ver(wire.over), s: null, ...here }) } : undefined;
  // The other way round: a removal without a name is here, and what lives there says that something else was deleted.
  if (!ownPc && line?.gone && !gone && wire.s && isVer(wire.over) && later(wire, line)) return { take: ver(wire), note: () => {} };
  // She changed what was deleted here meanwhile: nobody deleted what has the number now.
  const changed = !ownPc && wire.s && here && same(here, came) === false && book.gone.some(({ h }) => same(thingOf(k, id, h)!, came) === true);
  if (!ownPc && !(over && thingOf(k, id, over.h)) && !changed && !(wire.s && gone && same(gone, came) === false)) return undefined;

  const news = ownPc && Array.isArray(wire.past?.raised) ? wire.past.raised.slice(0, MOST).filter((one) => Array.isArray(one) && isVer(one[0]) && isVer(one[1])
    && later(one[0], one[1]) && !book.raised.some(([to]) => alike(to, one[0]))).map(([to, from]): Raised => [ver(to), ver(from)]) : [];
  const raised = [...book.raised, ...news];
  const steps = () => raised.sort(([a], [b]) => (later(a, b) ? -1 : 1)).slice(0, MOST);
  // True of those versions whatever becomes of this line, and an older app can bring one of them at any time.
  if (news.length) new KvRepo(db).set(ns(k), id, { gone: book.gone, raised: steps() } satisfies Past, now);

  const told = [...book.gone];
  const said: Told[] = ownPc && Array.isArray(wire.past?.gone) ? wire.past.gone.slice(0, MOST).filter((one) => isVer(one) && typeof one.h === 'string' && thingOf(k, id, one.h)) : [];
  const wireVer = ownPc ? own(raised, wire) : ver(wire);
  if (ownPc && !wire.s) said.push({ ...wireVer, h: removedChatMark(wire) });
  const of = (list: Told[], thing: Thing) => list.filter(({ h }) => same(thingOf(k, id, h)!, thing) === true)
    .reduce<Told | undefined>((newest, one) => (!newest || later(one, newest) ? one : newest), undefined);
  const learn = (heard: Told): boolean => {
    const one = { ...own(raised, heard), h: heard.h }, thing = thingOf(k, id, one.h)!;
    const known = of(told, thing);
    if (known && !later(one, known)) return false;
    if (known) told.splice(told.indexOf(known), 1);
    told.push(one);
    return true;
  };
  if (line && gone) learn({ ...ver(line), h: line.h }); // no news to the others: the line itself said it
  if (over) learn(over);
  const grew = said.map(learn).includes(true);
  const more = told.some((one) => { const heard = of(said, thingOf(k, id, one.h)!); return !heard || later(one, heard); });
  const plain = k === 'conversations' && !taskRoom(db, id); // a chat deleted stays so, whatever was written there since (deleted-chats.ts)
  const dead = (thing: Thing, at: Ver) => { const removal = of(told, thing); return removal && (plain || later(removal, at)) ? removal : undefined; };
  const save = (v?: Ver, was?: Ver) => {
    if (v && was && later(v, was) && !raised.some(([to]) => alike(to, v))) raised.push([ver(v), was]);
    if (!told.length && !raised.length) return;
    new KvRepo(db).set(ns(k), id, { gone: told.sort((a, b) => (later(a, b) ? -1 : 1)).slice(0, MOST), raised: steps() } satisfies Past, now);
  };
  /** With the line, under the version it got. What another answer brought meanwhile stays. */
  const noted = (v: Ver) => (now: Ver) => {
    open(db, k, id).gone.forEach(learn);
    save(now, alike(now, v) ? wireVer : undefined);
  };
  /** The lines and notes of the chat here: who held the deleted one passed them by. */
  const oncemore = () => {
    if (k !== 'conversations') return;
    feed.bumpChat(id);
    const notes = feed.get('chat_notes', id);
    if (notes && !notes.gone) feed.put('chat_notes', id, notes);
  };
  const above = (): Ver => ({ l: Math.max(feed.clock(), wire.l + 1), at: now, by: self });

  /** What is here counts. The others hear it once more when this PC learned of a removal, or when what came stands above it. */
  const stays = (outranked: boolean): Met => db.tx(() => {
    const base = line ?? { gone: true, h: of(told, came)!.h, ...ver(of(told, came)!) };
    const was = own(raised, line ?? base);
    if (!grew && !outranked) return 'stays';
    if (ownPc && !hears && plain && !base.gone) { save(); return 'stays'; } // an older app would go above it again with its removal, and so on
    const v = above();
    feed.put(k, id, { ...v, gone: base.gone, h: base.h });
    save(v, was);
    if (!base.gone) oncemore();
    return 'again';
  });
  /** What came counts; above what is here and what only this PC knew, or the sender would not hear that again. */
  const take = (drop?: Told): Met => {
    const v = (ownPc && hears && more) || (line && !later(wire, line)) ? above() : ver(wire);
    if (grew && here && !drop) oncemore();
    return { take: v, note: noted(v), ...(drop ? { drop: { k, id, ...ver(drop), s: null, ...thingOf(k, id, drop.h) } } : {}) };
  };

  if (here && line) {
    const which = same(here, came);
    if (which === undefined) return undefined;
    const mine = own(raised, line);
    if (!which) {
      const removal = dead(here, mine);
      if (removal) return take(wire.s ? removal : undefined);
      return ownPc ? stays(false) : changed ? stays(later(wire, line)) : undefined; // both live: only a person's own PCs keep each its own
    }
    if (!wire.s) return dead(came, mine) ? take() : stays(later(wire, line));
    if (!told.length && !raised.length) return undefined; // one thing only: as ever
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
