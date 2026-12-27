// The company holding the keys never relies on the speaking company for membership or for permission.
// Owns: admission for an own line, using the same store and grant as linkPc and linkPhone. Never: a code join.

import type { Entries } from '../../shared/person/index.ts';
import { mayAccept } from '../company/index.ts';
import type { JoinerInfo } from '../devices/pair-proof.ts';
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
    if (!here || !numbers || !flags || numbers.self()?.user !== user || company.keys.pub() !== here.company) return { reason: 'gone' };
    const rows = numbers.devices({ withRemoved: true });
    const alone = !numbers.users().some((u) => u.n !== user && u.kind === 'human' && u.status !== 'removed');
    const result = mayLoad({
      ...here, ask, peer, n, full: !!full, user, rows, self: company.selfKey, ...flags,
      loading: !!deps.adding?.(),
      allowed: numbers.user(user)?.status === 'active' && !mayAccept(numbers, company.selfKey, user, true),
      left: (row) => company.wentItself(row),
      own: (row) => deps.ownRemoval?.(row) === true ||
        (alone && !here.ties.some((t) => t.company === here.company && t.device === row.key && t.ref === row.ref)),
    });
    if (result.reason !== 'yes') return result;
    const removal = company.state.removals().find((one) => one.key === ask.device);
    if (removal && !numbers.deviceByKey(ask.device)) return { reason: 'removed', at: removal.at };
    return;
  };
  const no = check();
  if (no) {
    const code = ['removed', 'below', 'accept', 'rights'].includes(no.reason) && company.ids().companyId;
    return code ? { ...no, code } : no;
  }

  const { device, kind, ref, name } = ask;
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
  const grant = await link({ info, user, kind: 'personal', byHand: true,
    wanted: () => !check() && !deps.numbers()?.deviceByKey(device) && !deps.numbers()?.deviceByRef(ref) });
  const row = deps.numbers()?.deviceByKey(device);
  // After a write a failure is never a clear "no": the asker cannot take this key to another holder.
  if (!row || row.user !== user || row.ref !== ref || row.kind !== kind || row.removedAt !== undefined) throw new Error('The place changed.');
  const { addedAt, n: number } = row;
  const undo = () => {
    const still = deps.numbers()?.deviceByKey(device);
    if (still && still.user === user && still.n === number && still.addedAt === addedAt && still.ref === ref &&
        still.removedAt === undefined && company.keys.pub() === ask.company) company.remove(device);
  };
  // Linking may yield back to the event loop after it writes a row. Do not let a change there leave this process.
  const refused = check();
  if (refused) {
    if (refused.reason === 'claim' || refused.reason === 'late') undo();
    throw new Error('The request ended after adding this device.');
  }
  return { grant, holder, undo: home.undoIfRemoved(row, undo) };
}
