// Who may order a plugin onto which PC, which PC passes an order or a report on to which, and what the PC it is for does
// with it. An order counts like a command from the same device (tools.run between PCs): on a PC where a command would need
// a yes, the plugin waits for one.
//
// | the PC is     | ordered by | Trust AI                          | Secure, or no agents on it  |
// | my own        | me         | it does it                        | waits for my yes there      |
// | a member's    | a CEO      | it does it and tells the person   | waits for that person's yes |
// | another CEO's | a CEO      | waits for that CEO's yes          | waits for that CEO's yes    |
// | anybody's     | a member   | only their own PCs                | only their own PCs          |
//
// - An order is taken only where it can be true: from another CEO's PC only that CEO's own, from a member's PC none but
//   between that member's own PCs. Between a person's own PCs the named orderer is believed, so another CEO's order that one
//   PC of mine passes to the next stays theirs and still asks.
// - What a person orders for their own PCs stays between those. A member's PC hears only of orders for itself.
// - The icon bar of a device is its person's alone: such an order counts only from them, and then without a question.
// - Roles and owners change while a row lies here, so arriving once is not enough: `decide` is asked again right before a
//   folder is put in its place. An order for one PC names whose that was: given to somebody else, the PC does not follow it.
// Owns: these rules, as plain functions of the users and devices lists. Never: a row, a clock, a store or a folder.

import { isCeo } from '../../company/rules.ts';
import type { DeviceEntry, Numbers, UserEntry } from '../../numbers/types.ts';
import {
  barIn, ORDERS, readOrderKey, readReportKey, REPORTS, type Address, type Order, type ReportFor, type Scope,
} from './order.ts';

/** A PC of the company and whose it is. */
export interface Side { device: DeviceEntry; user: UserEntry }
export type Known = Pick<Numbers, 'user' | 'userOf' | 'deviceByKey' | 'held'>;

/** `later`: a person or a PC it names is not known here yet, or not as a CEO yet, so it is asked for again. */
export type Passes = 'yes' | 'no' | 'later';

const isPc = ({ device }: Side): boolean => device.kind === 'pc' && device.key !== '' && device.removedAt === undefined;
const isPerson = (user: UserEntry): boolean => user.kind === 'human' && user.status === 'active';
const same = (a: Pick<UserEntry, 'n'>, b: Pick<UserEntry, 'n'>): boolean => a.n === b.n;

/** Whose PCs an order is for: that person, `company` for everybody's, or why nobody can say. */
function aimedAt(scope: Scope, known: Known): UserEntry | 'company' | 'no' | 'later' {
  if (scope.on === 'company') return 'company';
  if (scope.on === 'user') return personOr(known.userOf(scope.ref));
  const device = known.deviceByKey(scope.key);
  if (!device) return 'later';
  return device.kind === 'pc' && device.removedAt === undefined ? personOr(known.user(device.user)) : 'no';
}
const personOr = (user: UserEntry | undefined): UserEntry | 'no' | 'later' => (!user ? 'later' : isPerson(user) ? user : 'no');

/** Whether the order at this address goes from one PC to the other: asked before it is sent, and again as it arrives. */
export function orderPasses(address: Address, from: Side, to: Side, known: Known): Passes {
  if (!isPc(from) || !isPc(to)) return 'no';
  const orderer = personOr(known.userOf(address.orderer));
  const target = aimedAt(address.scope, known);
  if (orderer === 'no' || target === 'no') return 'no';
  if (orderer === 'later' || target === 'later') return 'later';
  if (target !== 'company' && same(target, orderer)) return same(from.user, orderer) && same(to.user, orderer) ? 'yes' : 'no';
  if (barIn(address.plugin) !== undefined) return 'no';
  if (!isCeo(from.user) || !isCeo(orderer)) return 'later'; // a member's PC sends none of these: this is a new CEO's
  if (same(from.user, to.user)) return 'yes';
  if (isCeo(to.user)) return same(orderer, from.user) ? 'yes' : 'no';
  return target === 'company' || same(target, to.user) ? 'yes' : 'no';
}

/** The same for a PC's report. The company's part comes only from that PC itself or from a CEO's PC that passes it on. */
export function reportPasses({ device: key, side }: { device: string; side: ReportFor }, from: Side, to: Side, known: Known): Passes {
  if (!isPc(from) || !isPc(to)) return 'no';
  const device = known.deviceByKey(key);
  if (!device) return 'later';
  if (device.removedAt !== undefined || device.kind !== 'pc') return 'no';
  if (side === 'own') return device.user === from.user.n && same(from.user, to.user) ? 'yes' : 'no';
  return isCeo(to.user) && (from.device.key === key || isCeo(from.user)) ? 'yes' : 'no';
}

/** Either row by its kind and key, as the sync asks on both sides (devices/sync/access.ts); undefined: it is another kind. */
export function rowPasses(kind: string, key: string, from: Side, to: Side, known: Known | undefined): Passes | undefined {
  if (kind !== ORDERS && kind !== REPORTS) return undefined;
  const address = kind === ORDERS ? readOrderKey(key) : undefined;
  const report = kind === REPORTS ? readReportKey(key) : undefined;
  if (!known) return 'no';
  return address ? orderPasses(address, from, to, known) : report ? reportPasses(report, from, to, known) : 'no';
}

/** Whether an order is for this PC. */
export const concerns = (scope: Scope, self: Side): boolean => isPc(self)
  && (scope.on === 'company' || (scope.on === 'user' ? scope.ref === self.user.ref : scope.key === self.device.key));

export interface Here {
  self: Side;
  /** Secure mode is on here. */
  secure: boolean;
}

/**
 * What this PC does with an order. `run`: it does it by itself, and with `tell` the person here reads who ordered what.
 * `ask`: nothing happens before the person's own click here. `end`: it does not count here. `wait`: it names somebody or a
 * PC that is not known here yet.
 */
export type Verdict = { do: 'run'; tell: boolean } | { do: 'ask' } | { do: 'end' } | { do: 'wait' };

/** `passer`: the record id of the person whose PC brought it here, none for an order made on this very PC. */
export function decide(order: Order, passer: string | undefined, { self, secure }: Here, known: Known): Verdict {
  if (!concerns(order.scope, self)) return { do: 'end' };
  if (order.scope.on === 'device' && order.whose !== self.user.ref) return { do: 'end' };
  const orderer = personOr(known.userOf(order.orderer));
  const brought = passer === undefined ? self.user : personOr(known.userOf(passer));
  const device = known.deviceByKey(order.device);
  if (orderer === 'no' || brought === 'no') return { do: 'end' };
  if (orderer === 'later' || brought === 'later' || !device || known.held?.(device)) return { do: 'wait' };
  if (device.removedAt !== undefined || device.user !== orderer.n) return { do: 'end' }; // that PC was taken out or given away since
  const own = same(orderer, self.user);
  if (!same(brought, self.user) && (own || !isCeo(brought))) return { do: 'end' }; // my own order never comes over somebody else
  if (order.want === 'bar') return own ? { do: 'run', tell: false } : { do: 'end' };
  if (!isCeo(orderer) && (!own || order.scope.on === 'company')) return { do: 'end' };
  if (!own && isCeo(self.user)) return { do: 'ask' };
  return secure || self.device.commOnly ? { do: 'ask' } : { do: 'run', tell: !own };
}

const WIDTH: Record<Scope['on'], number> = { device: 0, user: 1, company: 2 };

/**
 * Orders about one plugin that wait here, the one that counts first: the person's own before a CEO's, and of those the one
 * that means this PC most closely. So "not on this PC" holds against "in the whole company" ordered by the same person.
 */
export const ranked = <T extends Address>(orders: readonly T[], self: Side): T[] => {
  const rank = (order: T): number => (order.orderer === self.user.ref ? 0 : 3) + WIDTH[order.scope.on];
  return [...orders].sort((a, b) => rank(a) - rank(b) || (a.orderer < b.orderer ? -1 : a.orderer > b.orderer ? 1 : 0));
};

/** The order a plugin came here by; none when the person installed it here or ordered it for their own PCs. */
export type CameBy = Pick<Address, 'orderer'> & { on: Scope['on'] };

const isOwn = (came: CameBy, self: Side): boolean => came.orderer === self.user.ref && came.on !== 'company';
/** Whether it came here by a CEO's order or one for the whole company. All else is the person's own, and nobody else's business. */
export const forCompany = (came: CameBy | undefined, self: Side): came is CameBy => came !== undefined && !isOwn(came, self);

/**
 * What stands about how a plugin came here once this order has installed or updated it. What lay here because the person
 * wanted it stays theirs, whoever updates it, and also from an order of their own once the PC is somebody else's; what came
 * by a CEO's order can come to be for more PCs, never for fewer.
 */
export function cameNow(order: Address, here: { came?: CameBy } | undefined, self: Side): CameBy | undefined {
  const by: CameBy = { orderer: order.orderer, on: order.scope.on };
  if (!here) return isOwn(by, self) ? undefined : by;
  const { came } = here;
  if (!forCompany(came, self) || isOwn(by, self)) return came;
  return WIDTH[by.on] > WIDTH[came.on] ? by : came;
}

/**
 * Whether an order to pause, continue or remove reaches a plugin that is here. A person's order for their own PCs reaches
 * all of theirs. A CEO's, and one for the whole company, reaches only what came by such an order, for as many PCs or for
 * more: what the person here installed themselves stays as it is.
 */
export function reaches(order: Address, came: CameBy | undefined, self: Side): boolean {
  if (order.orderer === self.user.ref && order.scope.on !== 'company') return true;
  return forCompany(came, self) && WIDTH[came.on] >= WIDTH[order.scope.on];
}
