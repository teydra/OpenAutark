// Who the person is, beside the list of their companies and also when that list is empty: a device they have just linked has
// no name for them yet. Only the name and the small picture of this PC's user, and only on the line to their own devices.
// Owns: what this PC says, and which word of another device it takes (like Android person/FirstUser.java `adopt`).
// Never: writing the profile (root/profiles.ts), or whom to trust (the line does that).

import { bound } from '../../root/person.ts';
import { checkProfile } from '../../root/local-users.ts';
import { localProfile, namedAt, photoRemoved, takeProfile } from '../../root/profiles.ts';
import { digestOf, isDigest, isPicture, type App } from './rows.ts';

/** `at`: when the person last changed the name; the device that hears it keeps the later one. */
export interface Card { name: string; at: number; digest?: string }

/** Nobody knows when this name was given: it fills a blank and replaces nothing (Android person/FirstUser.java). */
export const UNDATED = 1;

const isOwn = (app: App, person: string): boolean => {
  const own = bound(app);
  return !!own?.written && !own.failed && own.id === person;
};

/** The picture goes into `pictures`, where the other device asks for it by its digest. */
export function cardHere(app: App, person: string, pictures: Map<string, string>): Card | undefined {
  try {
    if (!isOwn(app, person)) return undefined;
    const { name, photo } = localProfile(app) ?? {};
    if (!name?.trim()) return undefined;
    const card = { name: name.trim(), at: namedAt(app, person) ?? UNDATED };
    if (!isPicture(photo)) return card;
    const digest = digestOf(photo);
    pictures.set(digest, photo);
    return { ...card, digest };
  } catch { return undefined; } // a busy or unreadable card must not hold up the companies
}

/** The last moment a Date can name. */
const LAST = 8.64e15;

/** Another device's word about the person; undefined: none, or not one this PC could save. */
export function cardOf(value: unknown): Card | undefined {
  const { name, at, digest } = (value ?? {}) as { name?: unknown; at?: unknown; digest?: unknown };
  if (typeof name !== 'string' || !name.trim() || !usable(name)) return undefined;
  if (!Number.isSafeInteger(at) || (at as number) < UNDATED || (at as number) > LAST || (digest !== undefined && !isDigest(digest))) return undefined;
  return { name: name.trim(), at: at as number, ...(digest ? { digest } : {}) };
}

function usable(name: string, picture?: string): boolean {
  try { checkProfile(name, picture); return true; } catch { return false; }
}

/**
 * The later name wins and brings its picture; the same moment changes nothing, so two PCs never take turns, and a name
 * without a known time only fills a blank. The same name brings a picture only where there is none and nobody removed it.
 * Unlike on the phone, a device without a picture takes none away here: the date is the name's and says nothing of it.
 * `picture`: the one of its digest, once it is here. True: it is still wanted; `gone`: it does not come.
 */
export function adoptCard(app: App, person: string, said: Card, picture: string | undefined, gone: boolean): boolean {
  if (!isOwn(app, person)) return false;
  const { name = '', photo } = localProfile(app) ?? {};
  const mine = namedAt(app, person);
  const same = name.trim() === said.name;
  const later = said.at > (mine ?? UNDATED);
  const takes = !name.trim() || (later && !same);
  const wants = !!said.digest && (photo ? takes && digestOf(photo) !== said.digest : (takes || same) && !photoRemoved(app, person));
  const next = wants && picture && usable(said.name, picture) ? picture : undefined;
  const waits = wants && !next && !gone;
  if (waits && photo) return true; // both at once: never the new name beside the old picture
  if (takes || later || next) takeProfile(app, said.name, later ? said.at : mine, next);
  return waits;
}
