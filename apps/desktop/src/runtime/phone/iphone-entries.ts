// What an iPhone opens in one step, as its Autark app tells it (apps/ios Core/QuickOpen.swift): known apps by their public links and the
// settings pages Apple opens to apps. iOS gives no app a list of what is installed, and private settings links would cost the app its
// place in the App Store, so everything else is said here in one line instead of being offered.
// Where its control part runs (apps/ios/Runner, `ready: true`), every other step works there too.
// Owns: which phone is an iPhone, the check of that answer, and those sentences. Never: opens anything, or searches (shortcuts.ts).

import type { PhoneEntries, PhoneOpened } from './driver.ts';
import { tooOldFor } from './old-app.ts';

/** `id` is all the app takes to open it. */
export interface IphoneEntry { id: string; kind: 'app' | 'settings'; title: string; package: string; words?: string }

/** By the hardware model its app reports (iPhone16,1; a simulator says iPhone). */
export const isIphone = (model: string | undefined): boolean => /^i(Phone|Pad|Pod)/.test(model ?? '');

export const IPHONE_LIMITS = 'An iPhone does not tell which apps it has, so these are known apps (opening a missing one says so) and the settings pages Apple opens to apps. Other settings pages, the home screen and the apps\' own shortcuts cannot be opened from here. While phone use is on there, phone.open takes any app by its name, and taps lead to the rest.';
export const NO_ADB_ON_IPHONE = 'An iPhone has no ADB and no second screen.';
export const NEEDS_IPHONE_APP = 'Opening things on this iPhone needs a newer Autark app on it (TestFlight or the App Store updates it).';
/** Beside an iPhone in phone.status. */
export const IPHONE_HINT = ' · no phone use there now (it needs Autark Control to run on that iPhone), but phone.shortcuts and phone.open bring up known apps, some settings pages and web addresses there while the person has Autark in front';
/** After an open: iOS lets an app open something only while it is in front, and shows it no other app's screen. */
export const AWAY = 'It is in front of the person now and Autark is behind it. I cannot see that screen, and the next phone.open works once they are back in Autark.';
/** After an open that iOS never confirmed: it asks the person before another app opens, and they can leave Autark with that question open. */
export const AWAY_UNSURE = 'Autark is no longer in front, but iOS has not said that this app opened: the person may have left while iOS asked them, or locked the iPhone. I cannot see that screen, so I ask them in our chat, or open it again once they are back in Autark.';
/** After a settings page: iOS says it opened as soon as Settings is up, also when Settings then stays on its first page or at the list of apps. */
export const AWAY_PAGE = `${AWAY} Settings can stop a step above that page; they tap on from there.`;

/** With its control part running I do see what opened, so it is no other open than on any phone. */
export const openedInSight = (opened: PhoneOpened, on: boolean): PhoneOpened => (on && typeof opened !== 'string' && opened.away ? opened.opened : opened);

const ID = /^(app|settings):[\w.-]{1,200}$/;
const line = (value: unknown, max: number): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** The iPhone's answer to the step `shortcuts`: only what has the shape. */
export function iphoneEntriesOf(answer: unknown): IphoneEntry[] {
  const told = (answer && typeof answer === 'object' ? answer as { entries?: unknown } : {}).entries;
  const seen = new Set<string>();
  return (Array.isArray(told) ? told.slice(0, 500) : []).flatMap((row: Record<string, unknown> | null) => {
    const id = typeof row?.id === 'string' && ID.test(row.id) ? row.id : undefined;
    const title = line(row?.title, 120);
    const pkg = line(row?.package, 200);
    if (id === undefined || !title || !/^[\w.-]+$/.test(pkg) || seen.has(id)) return [];
    seen.add(id);
    const words = line(row?.words, 300);
    return [{ id, kind: id.startsWith('app:') ? 'app' as const : 'settings' as const, title, package: pkg, ...(words ? { words } : {}) }];
  });
}

/** The same as a phone's list; an app before this step says so. */
export const entriesOfIphone = async (answer: Promise<unknown>): Promise<PhoneEntries> =>
  ({ apps: [], settings: [], shortcuts: [], iphone: iphoneEntriesOf(await answer.catch(tooOldFor('shortcuts', NEEDS_IPHONE_APP))) });
