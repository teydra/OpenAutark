// What a locked or dark phone means for a step, in one line for the agent (2.1.98, 22.12.2026): what happened there, and what
// whoever stands beside the phone sees of it.
// Owns: those lines. Never: reads a phone, or says more than the phone answered.

import type { PhonePressed, PhoneState } from './driver.ts';
import { VERIFY } from './step.ts';

/** A touch or a picture for which the Autark app turned the display on under its cover. */
export const WOKE = 'Its display was off: it is on now under a black cover, so nobody there sees anything.';
/** Over ADB a dark display gives a black picture. */
export const BLACK = "The phone's display is off, so this picture is black: phone.ui_tree reads its screen all the same.";
/** Over ADB no cover lies over a display that a key turned on. */
const LIT = ' The display is on now, and whoever is beside the phone sees it.';
/** The phone is open, and Autark's cover lies over it. */
export const COVERED = 'The phone is open under a black cover, so to the person it looks black. When they are at the phone and want it, show gives it to them; with nobody there I press lock when done.';
/** After show, on an open phone and on a locked one: the phone's answer does not say which it was. */
const SHOWN = 'The black cover is off. An unlocked phone is open for the person now, until its display goes off; a locked one shows its lock screen. Whoever is beside the phone sees my further steps.';
export const BEHIND = 'It started behind the lock screen and shows there once the phone is unlocked.';

/** How the phone itself is, for the head of its tree: on a locked phone that is the lock screen, as a person holding it has it. */
export function howItIs(state: Pick<PhoneState, 'locked' | 'interactive'> | undefined): string {
  const words = [state?.locked ? 'locked' : '', state && !state.interactive ? 'display off' : ''].filter(Boolean);
  return words.length ? ` · ${words.join(', ')}` : '';
}

export function pressedLine(pressed: PhonePressed): string {
  if (typeof pressed === 'string') return `Pressed ${pressed}.${pressed === 'KEYCODE_WAKEUP' ? LIT : ''} ${VERIFY}`;
  if (pressed.already) return 'The phone was locked and dark already, so nothing was pressed.';
  if (pressed.open) return 'The display is off, but the phone is not locked: it has no lock, or it locks only a while after its display goes off (a setting of the phone).';
  if (pressed.noCode) return 'Locked. This phone has no PIN or pattern, so whoever wakes it is in.';
  if (pressed.key === 'lock') return 'The phone is locked and its display is off.';
  if (pressed.key === 'wakeup' && pressed.dark) return `Pressed wakeup. ${COVERED} ${VERIFY}`;
  return `Pressed ${pressed.key}.${pressed.key === 'show' && !pressed.dark ? ` ${SHOWN}` : ''}${pressed.dark ? ' The display is on under a black cover, so nobody there sees anything.' : ''}${pressed.here ? ' My steps go to its lock screen now, not to the second screen; phone.open goes back there.' : ''} ${VERIFY}`;
}
