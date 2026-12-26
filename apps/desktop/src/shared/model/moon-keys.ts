// Moonwalk: how a key is meant, whatever it was called ("Return", "strg+s", "arrow-down").
// The guard decides from it what a key does, and the hands press it from the same table, so both always mean one key.
// Owns: the key tables and readKey. Never: presses a key or decides whether it may go (runtime/moonwalk/guard.ts).

/** What a browser wants to know about a key: its key, its code, its number, and the text it writes. */
export type MoonKey = [key: string, code: string, number: number, text?: string];

const F_KEYS: Record<string, MoonKey> = Object.fromEntries(
  Array.from({ length: 12 }, (_, i): [string, MoonKey] => [`f${i + 1}`, [`F${i + 1}`, `F${i + 1}`, 112 + i]]),
);

/** The keys that are no single letter, digit or sign, by their one name. */
export const MOON_KEYS: Record<string, MoonKey | undefined> = {
  ...F_KEYS,
  enter: ['Enter', 'Enter', 13, '\r'],
  tab: ['Tab', 'Tab', 9],
  esc: ['Escape', 'Escape', 27],
  escape: ['Escape', 'Escape', 27],
  backspace: ['Backspace', 'Backspace', 8],
  delete: ['Delete', 'Delete', 46],
  space: [' ', 'Space', 32, ' '],
  up: ['ArrowUp', 'ArrowUp', 38],
  down: ['ArrowDown', 'ArrowDown', 40],
  left: ['ArrowLeft', 'ArrowLeft', 37],
  right: ['ArrowRight', 'ArrowRight', 39],
  home: ['Home', 'Home', 36],
  end: ['End', 'End', 35],
  pageup: ['PageUp', 'PageUp', 33],
  pagedown: ['PageDown', 'PageDown', 34],
  insert: ['Insert', 'Insert', 45],
};

/** Other names of the same key. */
const SAME: Record<string, string | undefined> = {
  return: 'enter', del: 'delete', ins: 'insert', pgup: 'pageup', pgdn: 'pagedown', pgdown: 'pagedown', bksp: 'backspace', spacebar: 'space',
};

/** Keys that are held down, English and German: 1 alt, 2 ctrl, 4 cmd, 8 shift. */
const HELD: Record<string, number | undefined> = {
  alt: 1, option: 1, ctrl: 2, control: 2, strg: 2, cmd: 4, command: 4, meta: 4, win: 4, shift: 8, umschalt: 8,
};

export interface MoonCombo {
  /** The one name of the key itself. */
  last: string;
  /** The sum of what is held down with it: 1 alt, 2 ctrl, 4 cmd, 8 shift. */
  held: number;
  /** The piece nobody knows, null when all of it is known. */
  wrong: string | null;
}

/** Only what stands in the table itself: a model may write "constructor" as a key, and every object knows that word. */
const at = <T>(table: Record<string, T | undefined>, name: string): T | undefined => (Object.hasOwn(table, name) ? table[name] : undefined);

/** How a key is meant, whatever it was called. The guard and the hands both read it here. */
export function readKey(combo: string): MoonCombo {
  const parts = combo.toLowerCase().split('+');
  const end = parts.pop() || '+';
  const last = at(SAME, end) ?? end.replace(/^arrow[-_]?/, '');
  const wrong = parts.filter(Boolean).find((part) => !at(HELD, part)) ?? (at(MOON_KEYS, last) || [...last].length === 1 ? null : end);
  return { last: last === 'escape' ? 'esc' : last, held: parts.reduce((sum, part) => sum | (at(HELD, part) ?? 0), 0), wrong };
}
