// Whose plans and keys Settings › Models shows, in words (28.12.2026, Stanislaus Hees: the phone is a device of its own, and its
// plans looked odd once the connection was gone). The list always comes from the runtime that answers: the PC's in its own window;
// on a phone or in a browser that of the PC it reaches, or the phone's own (lib/phone-pc.ts). So the page names it, a PC that is
// away is said to be away instead of its last states standing there as if they were live, and a phone that no longer runs one
// shows no plan as its own.
// Owns: which place it is and its words. Never: reads the connection or the phone's state (use-plan-place.ts).

export interface PlanPlace {
  /** Over the plans, "My plans on Studio"; over the keys and servers, only where the page is not that PC's own window. */
  plans: string;
  keys?: string;
  /** The place in a sentence: "this PC", "this phone", "Studio". */
  where: string;
  there: 'here' | 'there';
  /** It does not answer: its plans stand as last seen, with nothing to press, and `note` says so. */
  away: boolean;
  /** No list to show: what stood here was signed in on this phone, which runs no agents any more. */
  none?: boolean;
  note?: string;
}

/** The PC's own window. */
export const ON_THIS_PC: PlanPlace = { plans: 'My plans', where: 'this PC', there: 'here', away: false };

export interface PlanPlaceFacts {
  /** The PC's own window: nothing else counts then. */
  desktop: boolean;
  /** Nothing answers, longer than a blink (shell/connection-line.ts down). */
  away: boolean;
  /** What the runtime this page reaches, or last reached, is called; '' while unknown. */
  pc: string;
  /** Since when the list stands still, as a clock time. */
  asOf?: string | undefined;
  /** The scan came from a phone's own runtime (DetectionReport.phone); undefined before the first one. */
  scannedOnPhone?: boolean | undefined;
  /** This phone's own runtime (lib/phone-pc.ts); null in a browser or an app without one. `own`: the company on the screen lives on it. */
  phone: { name: string; here: boolean; own: boolean; on: boolean; ready: boolean; kept: boolean } | null;
}

export function planPlace(facts: PlanPlaceFacts): PlanPlace {
  if (facts.desktop) return ON_THIS_PC;
  const { phone, away } = facts;
  const named = Boolean(phone?.name) && phone?.name === facts.pc;
  if (phone?.here && (phone.own || (facts.scannedOnPhone ?? named) && (phone.on || named))) {
    const place = { plans: 'My plans on this phone', keys: 'Keys and local servers on this phone', where: 'this phone', there: 'here', away } as const;
    if (!away) return place;
    if (!phone.own && !phone.kept) return { ...place, none: true, note: 'Agents no longer run on this phone, so no plan is signed in here. The plans on your PCs show again once one of them answers.' };
    return { ...place, note: 'Autark on this phone is not running right now. Nothing was signed out: these plans work again once it runs.' };
  }
  const pc = facts.pc || 'your PC';
  const place = { plans: `My plans on ${pc}`, keys: `Keys and local servers on ${pc}`, where: pc, there: 'there', away } as const;
  if (!away) return place;
  const own = phone?.here && phone.ready && !phone.on ? ' To work without it, turn on “Run agents on this phone” under Devices.' : '';
  return { ...place, note: `${facts.pc || 'Your PC'} is away. ${facts.asOf ? `This is its list as of ${facts.asOf}. ` : ''}Nothing was signed out: these plans work again once it is back.${own}` };
}

/** A plan that is signed out but still in the list: what it is now and the two ways on. */
export const signedOutHint = (place: Pick<PlanPlace, 'where' | 'there'>): string => `Not signed in on ${place.where}. Sign in to use it ${place.there} again, or remove it.`;