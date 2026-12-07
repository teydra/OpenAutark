// The one vocabulary of the main destinations (Tasks · Chats · Calls · Team): their names in rail and phone-tab order, so every
// view says the same thing. Labels only:
// route keys and identifiers stay as they are.
// Owns: these UI words. Never: logic, routes or anything a view decides with them.

/** The main destinations' keys. */
export type NavKey = 'tasks' | 'chats' | 'calls' | 'team';

import { t, type TextKey } from './i18n.ts';

/** The main destinations in rail and phone-tab order. */
const DESTINATIONS = {
  tasks: 'nav.tasks', chats: 'nav.chats', calls: 'nav.calls', team: 'nav.team',
} as const satisfies Readonly<Record<NavKey, TextKey>>;

export const destination = (key: NavKey): string => t(DESTINATIONS[key]);
