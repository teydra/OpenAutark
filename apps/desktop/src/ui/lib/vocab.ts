// The one vocabulary of the main destinations (Tasks · Chats · Meetings · Team): their names in rail and phone-tab order, so every
// view says the same thing. Labels only:
// route keys and identifiers stay as they are.
// Owns: these UI words. Never: logic, routes or anything a view decides with them.

/** The main destinations' keys. */
export type NavKey = 'tasks' | 'chats' | 'calls' | 'team';

/** The main destinations by nav key, in the order of the desktop rail and the phone tabs (Tasks · Chats · Meetings · Team). */
export const DESTINATIONS: Readonly<Record<NavKey, string>> = {
  tasks: 'Tasks',
  chats: 'Chats',
  calls: 'Meetings', // 3.1.184 (owner 10.12.2026): meetings (rooms) first, calls below
  team: 'Team',
};
