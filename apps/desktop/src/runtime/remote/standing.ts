// How a device of this company's own person that is not in, or not in any more, stands with this company (service.ts standing):
// undefined – it is offered nothing; `tap` – it comes in as they tap; `accept` – it needs an Accept on a device still in, asked
// for with `code`. Two companies' person must also carry one name: a shared profile binding alone mixed up two people once.
// The device is known by its key or its mark (devices/marks.ts); then its last entry counts. One not known comes in as new,
// unless an entry of its name – without a mark any of its kind – was taken out: that may be it. The same holds for one taken
// out after a known device went.
// An entry that is out does not stand in the way of the tap in two cases, and they are two rules:
// - The device went by itself: only a goodbye it signed says so (company/gone.ts). This is the whole rule for a device that
//   asks for itself, as a phone that deleted its only company does (service.ts back): nobody else speaks for it there.
// - Its own person took it out, or nobody else can have done it (company/own-removals.ts). That counts only where a company of
//   the same person that still has the device speaks for it (`vouched`): the person taps in that company, and the device is
//   one they still hold. Whatever another person took out, or nobody can say who did, needs the Accept.
// Owns: this one answer. Never: lets a device in (service.ts linkPhone and linkPc ask here first), or asks another company.

import type { DeviceEntry } from '../numbers/types.ts';
import { mayAccept } from '../company/index.ts';
import type { Asking, Standing } from './company-offers.ts';
import { sameName } from './company-keys.ts';
import type { RemoteDeps } from './service-deps.ts';

/** Who speaks for the device: `vouched` – a linked company of the same person, where they tapped. Left out: nobody but itself. */
export interface Speaks { vouched?: true }

type Known = Pick<RemoteDeps, 'numbers' | 'mergedAway' | 'isDevice'>;

/**
 * The entries of this company's own person of that kind of device (`rows`), and those among them that are this very device, by
 * its key or its mark (`known`); undefined: that person is not this company's own, or the key is another device's here.
 */
export function entriesOf(deps: Known, person: string, device: Asking): { rows: DeviceEntry[]; known: DeviceEntry[] } | undefined {
  const numbers = deps.numbers();
  const user = numbers?.self()?.user;
  if (!numbers || !user) return undefined;
  const name = sameName(numbers.user(user)?.name ?? '');
  if (!name || name !== sameName(person)) return undefined;
  const listed = device.key ? numbers.deviceByKey(device.key) : undefined;
  if (listed && (listed.user !== user || listed.kind !== device.kind)) return undefined;
  const rows = numbers.devices({ withRemoved: true }).filter((row) => row.user === user && row.kind === device.kind && !deps.mergedAway?.(row.key));
  return { rows, known: rows.filter((row) => row.key === device.key || (device.mark !== undefined && deps.isDevice?.(row.key, device.mark) === true)) };
}

export function standingOf(deps: Known & Pick<RemoteDeps, 'company' | 'ownRemoval'>, person: string, device: Asking, { vouched }: Speaks): Standing | undefined {
  const numbers = deps.numbers();
  const user = numbers?.self()?.user;
  const entries = entriesOf(deps, person, device);
  if (!numbers || !user || !entries || mayAccept(numbers, deps.company.selfKey, user)) return undefined;
  const { rows, known } = entries;
  if (known.some((row) => row.removedAt === undefined && numbers.held?.(row))) return undefined; // Keep is decided here, not by a tap in another company
  if (known.some((row) => row.removedAt === undefined)) return { as: 'tap' };
  const last = known.sort((a, b) => b.removedAt! - a.removedAt!)[0];
  const maybe = (row: DeviceEntry) => row === last || ((last || device.mark !== undefined ? sameName(row.name) === sameName(device.name) : true) && row.removedAt! >= (last?.removedAt ?? 0));
  const mayReturn = (row: DeviceEntry) => deps.company.wentItself(row) || (vouched === true && deps.ownRemoval?.(row) === true);
  if (rows.every((row) => row.removedAt === undefined || !maybe(row) || mayReturn(row))) return { as: 'tap' };
  const { companyId, myId } = deps.company.ids();
  const code = device.kind === 'pc' ? myId ?? companyId : companyId; // a PC's window then need not ask who joins; a phone names its person
  return { as: 'accept', ...(code ? { code } : {}) };
}
