// Human-readable age of retrieved knowledge ("3 weeks ago") – the retrieval surfaces (search reasons, find
// candidates, an opened note, pinned memory) carry it, so agents judge how old a hint is.
// Owns: these formatting rules and DAY_MS. Never: dates in prompts that must stay cache-stable (only
// volatile sections and tool results use this).

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const DAY_MS = DAY;

export function ageText(then: number, now: number): string {
  const delta = Math.max(0, now - then);
  if (delta < HOUR) return 'just now';
  if (delta < DAY) { const hours = Math.round(delta / HOUR); return `${hours} hour${hours === 1 ? '' : 's'} ago`; }
  if (delta < 14 * DAY) { const days = Math.round(delta / DAY); return `${days} day${days === 1 ? '' : 's'} ago`; }
  if (delta < 60 * DAY) return `${Math.round(delta / (7 * DAY))} weeks ago`;
  if (delta < 365 * DAY) return `${Math.round(delta / (30 * DAY))} months ago`;
  const years = Math.round(delta / (365 * DAY));
  return `${years} year${years === 1 ? '' : 's'} ago`;
}
