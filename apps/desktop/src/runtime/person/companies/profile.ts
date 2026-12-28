// Who the person is, beside the list of their companies and also when that list is empty: a device they have just linked has
// no name for them yet. Only the name and the small picture of this PC's user, and only on the line to their own devices.
// Owns: what this PC says. Never: taking a name over from another device, or whom to trust (the line does that).

import { bound } from '../../root/person.ts';
import { localProfile, namedAt } from '../../root/profiles.ts';
import { digestOf, isPicture, type App } from './rows.ts';

/** `at`: when the person last changed the name; the device that hears it keeps the later one. */
export interface Card { name: string; at: number; digest?: string }

/** Nobody knows when this name was given: it fills a blank and replaces nothing (Android person/FirstUser.java). */
export const UNDATED = 1;

/** The picture goes into `pictures`, where the other device asks for it by its digest. */
export function cardHere(app: App, person: string, pictures: Map<string, string>): Card | undefined {
  try {
    const own = bound(app);
    if (!own?.written || own.failed || own.id !== person) return undefined;
    const { name, photo } = localProfile(app) ?? {};
    if (!name?.trim()) return undefined;
    const card = { name: name.trim(), at: namedAt(app, person) ?? UNDATED };
    if (!isPicture(photo)) return card;
    const digest = digestOf(photo);
    pictures.set(digest, photo);
    return { ...card, digest };
  } catch { return undefined; } // a busy or unreadable card must not hold up the companies
}
