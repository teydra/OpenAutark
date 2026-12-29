// The company holding the keys never relies on the speaking company for membership or for permission.
// Owns: admission for an own line, using the same store and grant as linkPc and linkPhone. Never: a code join.

import { WorkforceError } from '../../shared/errors.ts';
import type { Entries } from '../../shared/person/index.ts';
import { mayAccept } from '../company/index.ts';
import type { JoinerInfo } from '../devices/pair-proof.ts';
import { DevicesRepo } from '../devices/repo.ts';
import type { DeviceEntry } from '../numbers/types.ts';
import type { Load } from '../person/companies/ask.ts';
import type { Given } from '../person/companies/hand.ts';
import type { Tie } from '../person/companies/ties.ts';
import { grantFor } from './accept.ts';
import { mayLoad, type No } from './load-check.ts';
import type { Accepted } from './request-types.ts';
import type { RemoteDeps } from './service-deps.ts';

/** `full`: the speaker has no room to remember this device, so it gets no silent place. */
export interface Request { ask: Load; peer: string; n: string; full?: boolean }
export interface AtHome {
  request: Request;
  /** Reads the binding, the person's list and the company's own history here, not from the ticket. */
  read(): { company: string; me: string; list: Entries; claim: boolean; ties: Tie[] } | undefined;
  undoIfRemoved(row: DeviceEntry, remove: () => void): string;
}

const ENDED = 'The request ended after adding this device.';

/** An answer that is a "no" means that no place is written, and so does 'forbidden'. Any other error: one may be (holder.ts). */
export async function giveLoad(deps: RemoteDeps, home: AtHome, holder: JoinerInfo,
  link: (accepted: Accepted) => Promise<Record<string, unknown>>): Promise<No | Given> {
  const { company } = deps;
  const { ask, n, peer, full } = home.request;
  const user = deps.numbers()?.self()?.user;
  if (!user || !ask) return { reason: 'gone' };
  const check = (): No | undefined => {
    const numbers = deps.numbers();
    const flags = deps.forLoad?.();
    const here = home.read();
    if (!here) return { reason: 'busy' }; // it cannot be read now
    if (!numbers || !flags || numbers.self()?.user !== user || company.keys.pub() !== here.company) return { reason: 'gone' };
    const rows = numbers.devices({ withRemoved: true });
    const alone = !numbers.users().some((u) => u.n !== user && u.kind === 'human' && u.status !== 'removed');
    const result = mayLoad({
      ...here, ask, peer, n, full: !!full, user, rows, self: company.selfKey, ...flags,
      loading: !!deps.adding?.(),
      allowed: numbers.user(user)?.status === 'active' && !mayAccept(numbers, company.selfKey, user, true),
      left: (row) => company.wentItself(row),
      held: (row) => numbers.held?.(row) === true,
      own: (row) => deps.ownRemoval?.(row) === true ||
        (alone && !here.ties.some((t) => t.company === here.company && t.device === row.key && t.ref === row.ref)),
    });
    if (result.reason !== 'yes') return result;
    const removal = company.state.removals().find((one) => one.key === ask.device);
    if (removal && !numbers.deviceByKey(ask.device)) return { reason: 'removed', at: removal.at };
    return;
  };
  const refuse = (no: No): No => {
    const code = ['removed', 'below', 'accept', 'rights'].includes(no.reason) && company.ids().companyId;
    return code ? { ...no, code } : no;
  };
  const no = check();
  if (no) return refuse(no);

  const { device, kind, ref, name } = ask;
  const whose = deps.numbers()!.user(user)!.ref; // check() found this user, and a number can go to another one later
  const listed = deps.numbers()!.deviceByKey(device);
  if (listed) {
    if (listed.ref !== ref || listed.user !== user || listed.kind !== kind || listed.removedAt !== undefined) return { reason: 'rights' };
    const again = grantFor({
      db: deps.db, company, numbers: () => deps.numbers(), companyName: () => deps.companyName(),
      terms: (person) => deps.terms?.of(person), timezone: () => deps.timezone?.(),
    }, device, ref);
    return { holder, grant: kind === 'phone' ? { ...again, phone: { deviceId: ref } } : again };
  }

  // acceptDevice awaits the key, then asks this again immediately before writing. No await to the row.
  const info: JoinerInfo = { pub: device, kind, id: ref, name, addresses: [] };
  let grant: Record<string, unknown>;
  try {
    grant = await link({ info, user, kind: 'personal', byHand: true,
      wanted: () => !check() && !deps.numbers()?.deviceByKey(device) && !deps.numbers()?.deviceByRef(ref) });
  } catch (error) {
    const why = String((error as Error)?.message ?? error);
    // The device is stored before it gets its number, so half a place counts, too.
    if (!deps.numbers() || deps.numbers()!.deviceByKey(device) || new DevicesRepo(deps.db).list().some((one) => one.publicKey === device)) throw new Error(why);
    deps.log.warn('an own device was not added', { error: why });
    return refuse(check() ?? { reason: 'busy' });
  }
  const row = deps.numbers()?.deviceByKey(device);
  // After a write a failure is never a clear "no": the asker cannot take this key to another holder.
  if (!row || row.user !== user || row.ref !== ref || row.kind !== kind || row.removedAt !== undefined) throw new Error('The place changed.');
  const { addedAt } = row;
  const standing = () => {
    const now = deps.numbers()!.deviceByKey(device);
    return now?.removedAt === undefined ? now : undefined;
  };
  // The row itself says that it is this one: the company's own key may have changed since (Settings › Devices, a new Company ID),
  // and so may its number and its user's, when another PC gave one away at the same time. While the device is in, this never ends well.
  const undo = () => {
    const now = standing();
    if (!now) return;
    if (deps.numbers()!.user(now.user)?.ref !== whose || now.ref !== ref || now.addedAt !== addedAt) throw new Error('The place changed.');
    company.remove(device);
    if (standing()) throw new Error('The place still stands.');
  };
  // Linking may yield back to the event loop after it writes a row. Do not let a change there leave this process.
  const refused = check();
  if (refused) {
    if (refused.reason !== 'claim' && refused.reason !== 'late') throw new Error(ENDED);
    try { undo(); } catch { throw new Error(ENDED); }
    throw new WorkforceError('forbidden', ENDED); // nothing stands any more
  }
  return { grant, holder, undo: home.undoIfRemoved(row, undo) };
}
