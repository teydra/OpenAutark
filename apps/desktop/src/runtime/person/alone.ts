// Whether this PC may take a number by itself after the update (My ID, 23.12.2026). Only a device that has no other own device
// beside it in any of its companies does; everybody else is asked "Is this your first device?", because two devices of one
// person that both took a number would be two people from then on. A company that cannot be read now counts as "maybe", and
// maybe means ask: a wrong question costs one tap, a wrong number costs a second My ID.
// Owns: that rule. Never: who the devices of a company are (numbers/), how another company is asked.

/** One company as far as this PC knows it: the device entries, and which of them is this one. */
export interface Beside {
  self(): { user: number; device: number } | undefined;
  /** Without `withRemoved` neither the removed ones nor those on hold (numbers/types.ts). */
  devices(options?: { withRemoved?: boolean }): ReadonlyArray<{ n: number; user: number; removedAt?: unknown }>;
}

/** Undefined: this company does not say. */
export function othersOf(numbers: Beside): number | undefined {
  try {
    const self = numbers.self();
    if (!self) return undefined;
    if (!numbers.devices().some(({ n, user }) => n === self.device && user === self.user)) return undefined; // it does not even list this one
    // One on hold may still turn out to be the person's own: it counts until it is removed
    return numbers.devices({ withRemoved: true }).filter((device) => device.user === self.user && device.n !== self.device && !device.removedAt).length;
  } catch { return undefined; }
}

export const alone = (companies: ReadonlyArray<number | undefined>): boolean => companies.length > 0 && companies.every((others) => others === 0);
