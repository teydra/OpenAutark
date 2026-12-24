// What a touch and a key are on an agent's second screen (second-screen.ts): a place inside it, and the keys that act there.
// Owns: those two answers, and which keys are the phone's own. Never: sends one.

import { WorkforceError } from '../../shared/errors.ts';
import { finite } from '../computer/geometry.ts';
import { keycode } from './adb-args.ts';
import type { PhoneDisplay } from './second-screen-helper.ts';

/** What a second screen takes, as Android's key numbers. Everything else (home, recents, volume, power, camera …) acts on the phone. */
const KEY_CODES: Record<string, number> = {
  KEYCODE_BACK: 4, KEYCODE_ENTER: 66, KEYCODE_DEL: 67, KEYCODE_FORWARD_DEL: 112, KEYCODE_TAB: 61, KEYCODE_ESCAPE: 111, KEYCODE_SPACE: 62,
  KEYCODE_DPAD_UP: 19, KEYCODE_DPAD_DOWN: 20, KEYCODE_DPAD_LEFT: 21, KEYCODE_DPAD_RIGHT: 22, KEYCODE_DPAD_CENTER: 23,
  KEYCODE_PAGE_UP: 92, KEYCODE_PAGE_DOWN: 93, KEYCODE_MOVE_HOME: 122, KEYCODE_MOVE_END: 123, KEYCODE_SEARCH: 84,
};

/** Keys for the phone itself: its light and its lock. */
export const PHONE_KEYS: ReadonlySet<string> = new Set(['wake', 'wakeup', 'show', 'lock']);

/** Whole pixels inside the second screen. */
export function point(display: Pick<PhoneDisplay, 'width' | 'height'>, x: number, y: number): [number, number] {
  const at: [number, number] = [Math.round(finite(x, 'x')), Math.round(finite(y, 'y'))];
  if (at[0] < 0 || at[1] < 0 || at[0] >= display.width || at[1] >= display.height) {
    throw new WorkforceError('bad_request', `(${at[0]}, ${at[1]}) is outside the second screen (${display.width}×${display.height}). Use coordinates from phone.ui_tree.`);
  }
  return at;
}

/** That key as Android's number, where a second screen takes it. */
export function keyThere(name: string): { name: string; code: number } {
  const key = keycode(name);
  const plain = /^KEYCODE_([A-Z0-9])$/.exec(key)?.[1];
  const number = plain === undefined ? KEY_CODES[key] : /\d/.test(plain) ? 7 + Number(plain) : 29 + plain.charCodeAt(0) - 65;
  if (number === undefined) throw new WorkforceError('bad_request', `The key "${name}" acts on the person's own screen, not on the second one, and was not pressed. There: back, enter, delete, tab, arrows and the like; phone.open opens another app.`);
  return { name: key, code: number };
}
