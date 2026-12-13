// Text for the phone's speech bubble (phone.say).
// Owns: folding whitespace, shortening the line and labels, and deduplicating and limiting buttons. Never: talks to the phone.

import { PHONE_BUTTON_MAX, PHONE_SAY_BUTTONS_MAX, PHONE_SAY_MAX } from '../../shared/api/methods-phone.ts';

/** The bubble's one line: whitespace folded, at most PHONE_SAY_MAX characters (cut with an ellipsis). */
export function sayLine(value: string): string {
  const line = String(value ?? '').replace(/\s+/g, ' ').trim();
  return line.length > PHONE_SAY_MAX ? `${line.slice(0, PHONE_SAY_MAX - 1)}…` : line;
}

/** The question's buttons: whitespace folded, cut to PHONE_BUTTON_MAX, distinct, at most PHONE_SAY_BUTTONS_MAX; empty
 *  ones dropped. An empty list still asks (✕ alone; the app adds ✓ for ask). */
export function sayButtons(values: readonly string[]): string[] {
  const out: string[] = [];
  for (const value of values) {
    let label = String(value ?? '').replace(/\s+/g, ' ').trim();
    if ([...label].length > PHONE_BUTTON_MAX) label = `${[...label].slice(0, PHONE_BUTTON_MAX - 1).join('')}…`;
    if (label && !out.includes(label) && out.length < PHONE_SAY_BUTTONS_MAX) out.push(label);
  }
  return out;
}
