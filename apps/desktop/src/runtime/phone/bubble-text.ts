// Text for the phone's speech bubble (phone.say).
// Owns: folding whitespace, shortening the line and labels, and deduplicating and limiting buttons. Never: talks to the phone.

import { PHONE_BUTTON_MAX, PHONE_SAY_BUTTONS_MAX, PHONE_SAY_MAX } from '../../shared/api/methods-phone.ts';

/* The Android bubble counts Unicode code points, not UTF-16 halves. A tapped label must round-trip intact. */
export function sayLine(value: string, max = PHONE_SAY_MAX): string {
  const line = String(value ?? '').replace(/\s+/g, ' ').trim();
  const chars = [...line];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : line;
}

/** The question's buttons: whitespace folded, cut to PHONE_BUTTON_MAX, distinct, at most PHONE_SAY_BUTTONS_MAX; empty
 *  ones dropped. An empty list still asks (✕ alone; the app adds ✓ for ask). */
export function sayButtons(values: readonly string[]): string[] {
  const out: string[] = [];
  for (const value of values) {
    const label = sayLine(value, PHONE_BUTTON_MAX);
    if (label && !out.includes(label) && out.length < PHONE_SAY_BUTTONS_MAX) out.push(label);
  }
  return out;
}
