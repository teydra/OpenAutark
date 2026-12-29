// Which of a person's PCs takes a number by itself after the update (My ID, 23.12.2026; since 28.12.2026 also with others beside it).
// Two devices of one person that both took a number would be two people from then on, and they can update days apart or without
// ever meeting. So the rule needs no meeting: in a company every device has a number, and one that comes in gets it from one that is
// there and knows of that one. The person's PC with the lowest number begins; every other one knows a lower one, waits and joins it
// (linked.ts). A phone or a browser never begins by itself, so it holds no PC back.
// PCs that come first in one company and later in another both wait: then the person says which is the first. One exception
// (29.12.2026): where other people are or were, an entry does not prove whose PC it is, and one that never came back would hold the
// person's own PCs for good. A lower one there that has not said that it begins holds back no PC which is the first of several in a
// company that only this person ever used. Should it be the person's own after all, it hears of this My ID before it begins one. A company that cannot
// be read now counts as "maybe", and maybe means ask: a wrong question costs one tap, a wrong number costs a second My ID.
// Owns: that rule. Never: who the devices of a company are (numbers/), how another company is asked.

/** One company as far as this PC knows it: the device entries, and which of them is this one. */
export interface Beside {
  self(): { user: number; device: number } | undefined;
  /** Without `withRemoved` neither the removed ones nor those on hold (numbers/types.ts). */
  devices(options?: { withRemoved?: boolean }): ReadonlyArray<{ n: number; user: number; kind?: string; name?: string; removedAt?: unknown }>;
}

/** What one company says about the person's other PCs. */
export interface Before {
  /** The ones this PC waits for. */
  others: number;
  /** The first of them, by name. */
  from?: string;
  /** That one has its My ID, and here only the person can say that it is theirs too. */
  there?: true;
  /** There are more. */
  after?: true;
  /** Only this person was ever in this company, this PC comes first there, and there are more (linked.ts). */
  leads?: true;
  /** Other people are or were in this company, and none of the ones it waits for said that it begins or has a My ID (linked.ts). */
  unsure?: true;
  /** They are being asked just now whether one of them has a My ID (linked.ts). */
  asks?: true;
  /** One of them has another My ID than this PC, by name. */
  twin?: string;
}

/** Undefined: this company does not say. */
export function beforeIn(numbers: Beside): Before | undefined {
  try {
    const self = numbers.self();
    if (!self) return undefined;
    if (!numbers.devices().some(({ n, user }) => n === self.device && user === self.user)) return undefined; // it does not even list this one
    // One on hold may still turn out to be the person's own: it counts until it is removed. So does one that does not say what it is.
    const more = numbers.devices({ withRemoved: true })
      .filter(({ n, user, kind, removedAt }) => user === self.user && n !== self.device && kind !== 'web' && !removedAt);
    const first = more.filter(({ n, kind = 'pc' }) => n < self.device && kind === 'pc').sort((a, b) => a.n - b.n);
    return { others: first.length, ...(first[0]?.name ? { from: first[0].name } : {}), ...(more.length > first.length ? { after: true } : {}) };
  } catch { return undefined; }
}

/** `soon`: also while its others are still being asked. */
export const alone = (companies: ReadonlyArray<Before | undefined>, soon = false): boolean =>
  companies.length > 0 && companies.every((company) => company !== undefined && (company.others === 0 || company.unsure === true) && (soon || !company.asks))
  && (companies.every((company) => company?.others === 0) || companies.some((company) => company?.leads));