// Where Autark's window for the Mac's rights stands while a list in System Settings is open (wiring.ts): next to it, and on a
// small screen over its left column, never over the switches at its right (a runner's 1024 px screen showed why).
// Owns: that place. Never: moves a window.

import type { Area } from './system.ts';

const GAP = 12;
const EDGE = 8;
/** System Settings' left column, which the person needs no more once the list is open. */
const COLUMN = 230;

export function besideSettings(settings: Area | undefined, screen: Area, own: { width: number; height: number }): { x: number; y: number } {
  const left = screen.x + EDGE, right = screen.x + screen.width - EDGE - own.width;
  const lowest = Math.max(screen.y + EDGE, screen.y + screen.height - EDGE - own.height);
  if (!settings) return { x: left, y: Math.min(screen.y + EDGE, lowest) };
  const after = settings.x + settings.width + GAP, before = settings.x - GAP - own.width;
  const x = after <= right ? after : before >= left ? before : Math.max(left, settings.x + COLUMN - own.width);
  return { x: Math.round(x), y: Math.round(Math.min(Math.max(screen.y + EDGE, settings.y), lowest)) };
}
