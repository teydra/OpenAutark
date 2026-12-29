// My ID as the menu sees it (23.12.2026): the signed list with the names that stand beside it. A device whose name was never
// heard has none; the screen says "PC", "Phone" or "Device" for it.
// Owns: the answer of myId.get and myId.falls. Never: a decision, a change, a file.

import { fallsWith, idOf, noticeFor, standingOf, type Entries } from '../../shared/person/index.ts';
import type { MyDevice, MyId, MyIdFalls, MyIdNews } from '../../shared/model/my-id.ts';
import type { DeskState } from './join/desk.ts';
import type { Joining } from './joining.ts';
import { entryId } from './line.ts';
import type { Look } from './look.ts';
import type { Card, Notes } from './notes.ts';

type Kept = ReturnType<Notes['read']>;
const MAX_NEWS = 20;

/** Only the local window sees the request handle or the digits. Another process can report a request until its notice expires. */
export function joinViewOf(local: Joining, window: boolean, elsewhere: boolean, kept: Kept, now: number): Pick<MyId, 'asking' | 'quiet' | 'joining'> {
  const there = kept.asking && kept.asking.until > now ? kept.asking : undefined;
  const asking: DeskState | undefined = elsewhere ? there : local.asking;
  const entry = window && !elsewhere ? local.entry : undefined;
  const state = local.run.state();
  const { digits, ...joining } = state ?? {};
  return {
    ...(asking ? { asking: {
      count: asking.count, kind: asking.kind, until: asking.until, ...(entry ? { entry } : {}),
      ...(asking.scanned ? { scanned: true } : {}), ...(asking.full ? { full: true } : {}),
      ...(asking.digits ? { digits: asking.digits } : {}), ...(asking.left !== undefined ? { left: asking.left } : {}),
      ...(asking.tap && window && !elsewhere ? { tap: asking.tap } : {}),
    } } : {}),
    ...(local.quiet ? { quiet: true } : {}),
    ...(state ? { joining: { ...joining, ...(digits && window ? { digits } : {}) } } : {}),
  };
}

export interface Seen {
  look: Look;
  kept: Kept;
  card: Card;
  companies: number;
  alone: boolean;
  silent: 'sealed' | 'copied' | undefined;
  /** Its key was looked at, or another process speaks. Until then nobody knows whether this PC is a copy of another one. */
  opened: boolean;
  /** Another process of this PC speaks. */
  elsewhere: boolean;
  waits: 'offline' | 'soon' | undefined;
  /** The nine digits; undefined without a My ID. */
  number: string | undefined;
  online(key: string): boolean;
  /** Why there is no line with it, as far as that is known. */
  link?(key: string): MyDevice['link'];
}

const whatIs = ({ look: { is }, silent, opened, alone }: Seen): MyId['is'] | 'soon' => {
  if (is === 'lost' || is === 'damaged') return 'lost';
  if (silent) return silent;
  if (is === 'in' && !opened) return 'soon';
  if (is === 'none') return alone ? 'soon' : 'ask';
  return is;
};

export function viewOf(seen: Seen): MyId {
  const { look, kept, card, companies, elsewhere, waits, number, online } = seen;
  const { list, me, root } = look;
  const is = whatIs(seen);
  const others = { companies, ...(elsewhere && kept.company !== undefined ? { elsewhere: { company: kept.company } } : {}) };
  if (is === 'soon') return { is: 'in', waits: waits ?? 'soon', devices: [{ key: '', ...card, here: true }], news: [], ...others }; // it begins by itself, or its key opens, in this moment
  if (!list || !me || !root || is === 'ask' || is === 'lost' || is === 'copied' || is === 'newer' || is === 'sealed') return { is, devices: [], news: [], ...others };
  const by = is === 'out' ? noticeFor(list, me)?.removal.by : undefined;
  const outBy = by && kept.cards[by]?.name;
  return {
    is, ...others, ...(outBy ? { outBy } : {}),
    ...(is !== 'in' ? {} : number ? { number } : { waits: waits ?? 'soon' }),
    devices: is === 'in' ? devicesOf(list, me) : [],
    news: newsOf(look, kept, card),
  };

  function devicesOf(list: Entries, me: string): MyDevice[] {
    const { in: there, ever } = standingOf(list);
    const gone = list.flatMap((entry) => entry.t === 'leave' && ever.has(entry.by) && !there.has(entry.by) && !out(list, entry.by) ? [{ key: entry.by, left: look.days.get(idOf(entry))?.seen ?? 0 }] : []);
    const removals = list.flatMap((entry) => entry.t === 'remove' && entry.by === me ? [kept.knows[entryId(entry)] ?? []] : []);
    return [
      { key: me, ...card, here: true },
      ...[...there].filter((key) => key !== me).map((key): MyDevice => ({
        key, ...name(key), ...(online(key) ? { online: true } : lineOf(key)), ...(kept.heard[key] !== undefined ? { lastSeen: kept.heard[key] } : {}),
        ...(removals.some((keys) => !keys.includes(key)) ? { behind: true } : {}),
      })),
      ...gone.map(({ key, left }): MyDevice => ({ key, ...name(key), left })),
    ];
  }

  function lineOf(key: string): Pick<MyDevice, 'link'> {
    const link = seen.link?.(key);
    return link ? { link } : {};
  }

  function name(key: string): Partial<Card> {
    const other = kept.cards[key];
    return other ? { name: other.name, kind: other.kind } : {};
  }
}

/** A device that left and was removed as well is gone from the list for good. */
const out = (list: Entries, key: string): boolean => list.some((entry) => entry.t === 'remove' && entry.out.includes(key));

function newsOf({ list = [], days, me }: Look, kept: Kept, card: Card): MyIdNews[] {
  const nameOf = (key: string): string | undefined => key === me ? card.name : kept.cards[key]?.name;
  const news = list.flatMap((entry): MyIdNews[] => {
    const day = days.get(idOf(entry));
    if (!day || day.before || entry.t === 'open' || (entry.t === 'add' && entry.key === me)) return [];
    const agent = kept.agents[entryId(entry)];
    const by = entry.t === 'leave' ? undefined : nameOf(entry.by);
    const devices = entry.t === 'add' ? [entry.key] : entry.t === 'leave' ? [entry.by] : entry.out;
    const what = entry.t === 'add' ? 'added' : entry.t === 'leave' ? 'left' : 'removed';
    return devices.map((key, i) => ({ id: `${entryId(entry)}${i || ''}`, at: day.seen, what, device: nameOf(key) ?? '', ...(by ? { by } : {}), ...(agent ? { agent } : {}) }));
  });
  return news.sort((a, b) => b.at - a.at).slice(0, MAX_NEWS);
}

export function fallsOf({ list, me, days }: Look, kept: Kept, key: string): MyIdFalls[] {
  if (!list || !me) return [];
  return fallsWith(list, me, key).map((fall) => {
    const add = list.find((entry) => entry.t === 'add' && entry.key === fall.key && entry.by === fall.by);
    const day = add && days.get(idOf(add));
    const other = kept.cards[fall.key];
    const by = kept.cards[fall.by]?.name;
    return { key: fall.key, ...(other ? { name: other.name, kind: other.kind } : {}), ...(by ? { by } : {}), ...(day && !day.before ? { seen: day.seen } : {}) };
  });
}
