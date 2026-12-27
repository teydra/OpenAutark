// The plain rules of the bar's scrolling parts, the plan badges (QuotaRail.tsx) and the plugins' dashboards
// (plugins/BarIcon.tsx): a ring's number (task_dm3sz5fe, 24.11.2026), which plans need a number beside their name, which
// edges hide something, and how big entries are while more exist than fit. Owns: these four. Never: touches the DOM.

/** The number in the ring: the weekly % left, "100" when full (four characters do not fit inside), "–" while unknown. */
export function ringText(weekly: number | undefined): string {
  if (weekly === undefined) return '–';
  return weekly >= 100 ? '100' : `${weekly}%`;
}

/** How many characters of a name a badge's line surely shows before it cuts it. */
const SEEN = 6;

/** Every plan of one provider has its colour, so plans of one ink whose names look alike in a badge (the same, or cut to the
 *  same beginning) are numbered, in the order given. Plan id → number; a plan its name already tells apart has none. */
export function planNumbers(plans: readonly { id: string; ink: string; name: string }[]): Map<string, number> {
  const alike = new Map<string, string[]>();
  for (const plan of plans) {
    const name = plan.name.toLocaleLowerCase();
    const key = `${plan.ink} ${name.length > SEEN + 1 ? name.slice(0, SEEN) : name}`;
    alike.set(key, [...(alike.get(key) ?? []), plan.id]);
  }
  const numbers = new Map<string, number>();
  for (const ids of alike.values()) if (ids.length > 1) ids.forEach((id, index) => numbers.set(id, index + 1));
  return numbers;
}

/** Which edges of a scrolled stack hide badges: a soft fade marks each (1 px slack for fractional layout). */
export function hiddenEdges(top: number, client: number, scroll: number): { above: boolean; below: boolean } {
  return { above: top > 1, below: top + client < scroll - 1 };
}

/** How much of the next entry shows at the edge: enough to see that it goes on there, too little to pass for the last one. */
export const PEEK = 0.7;

/** The size of `count` entries in a scrolling `room` when they do not all fit at their `least` size: as many whole ones as go
 *  in and always a part of the next, because an edge between two entries looks like the end. Undefined while all fit. */
export function entrySize(room: number, count: number, least: number): number | undefined {
  if (count * least <= room + 1) return undefined;
  return Math.max(least, room / (Math.max(1, Math.floor(room / least - PEEK)) + PEEK));
}
