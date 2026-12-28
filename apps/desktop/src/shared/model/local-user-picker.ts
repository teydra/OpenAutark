// Owns: the private desktop user picker's commands and display fields. Never: a company or profile id,
// the runtime's error text, or a method on the ordinary company window's renderer bridge.

export const LOCAL_USERS_ON: boolean = true;
export const LOCAL_USERS_CHANNEL = 'autark:local-users';

export type PickerAction =
  | { op: 'list' }
  | { op: 'select'; row: string }
  | { op: 'create'; name: string; photo?: string }
  | { op: 'link'; setup: boolean }
  | { op: 'resume'; setup?: true }
  | { op: 'back' }
  | { op: 'refresh' }
  | { op: 'open'; row: string }
  | { op: 'newCompany'; company: string }
  | { op: 'join'; code: string }
  | { op: 'cancel' };

/** `yours`/`held`: the company of a code is on this PC already, with the picked user or with somebody else. */
export type PickerResult =
  | { view: 'list'; users: { row: string; name: string; photo?: string }[] }
  | { view: 'home'; resume?: true; name: string; photo?: string; companies: { row: string; label: string }[] }
  | { view: 'opened' }
  | { view: 'error'; reason: 'invalid' | 'unavailable' | 'lookup' | 'yours' | 'held' | 'reload' | 'cancelled' | 'busy' };
