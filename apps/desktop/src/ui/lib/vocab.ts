// The one vocabulary of the main destinations (Tasks · Chats · Calls · Team): their names in rail and phone-tab order, so every
// view says the same thing. Labels only:
// route keys and identifiers stay as they are.
// Owns: these UI words. Never: logic, routes or anything a view decides with them.

/** The main destinations' keys. */
export type NavKey = 'tasks' | 'chats' | 'calls' | 'team';

/** The main destinations by nav key, in the order of the desktop rail and the phone tabs (Tasks · Chats · Calls · Team). */
export const DESTINATIONS: Readonly<Record<NavKey, string>> = {
  tasks: 'Tasks',
  chats: 'Chats',
  calls: 'Calls', // Calls rebuilt 07.12.2026 (DESIGN §2.2): Tasks · Chats · Calls · Team
  team: 'Team',
};
