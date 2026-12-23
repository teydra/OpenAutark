// The company island put together for the runtime (identity-sync P5, 30.11.2026; called once by devices/connect.ts): the
// door with this device's identity, the numbers island and the mesh; the mesh's company hooks (my rows in my hellos, trust
// by a signed row – company/trust.ts); and what a removal does here (a PC's links end, a phone's tokens and row go).
// 21.12.2026: what a leave does here (leaving.ts) – the company goes off this PC the way companies.remove takes it, a member
// who left loses their access (people/service.ts revoke), whom this PC could not tell is written down (parcels.ts).
// Owns: this wiring. Never: business logic.

import type { RuntimeServices } from '../contracts.ts';
import '../contracts/numbers.ts'; // RuntimeServices.numbers
import '../contracts/people.ts'; // RuntimeServices.people
import type { DeviceIdentity } from '../devices/identity.ts';
import type { DeviceMesh } from '../devices/mesh.ts';
import { DevicesRepo } from '../devices/repo.ts';
import { Company } from './index.ts';
import { admitByRow } from './trust.ts';
import { Leaving, type LeftHere } from './leaving.ts';
import { dropParcel, isGone, parcelsDir, readParcels, writeParcel, type ParcelTarget, type Parting } from './parcels.ts';
import { relayAddress } from '../../shared/model/relay.ts';
import { listCompanies } from '../root/companies.ts';
import { forgetRemoved, rememberRemoved, removedKeys } from '../remote/company-keys.ts';
import { explicitCompanyName } from '../../shared/model/companies.ts';

export interface CompanyInput {
  s: RuntimeServices;
  identity: DeviceIdentity;
  mesh: Pick<DeviceMesh, 'register' | 'call' | 'online' | 'revoke' | 'setCompany' | 'emit'>;
  /** This folder is a company (its first run is done). */
  setUp(): boolean;
  /** A removed phone or browser: its tokens and row go (pwa/service.ts revoke). */
  removePhone(deviceId: string, at?: number): void;
}

export function createCompany(input: CompanyInput): Company {
  const { s, identity, mesh } = input;
  const repo = new DevicesRepo(s.db);
  const company = new Company({
    db: s.db, host: s.host, clock: s.clock, log: s.log, bus: s.bus, identity,
    numbers: () => s.numbers,
    setUp: input.setUp,
    mesh: {
      register: (method, handler, kinds) => mesh.register(method, handler, kinds),
      call: (deviceId, method, params, timeoutMs) => mesh.call(deviceId, method, params, undefined, timeoutMs),
      online: (deviceId) => mesh.online(deviceId),
      show: (deviceId) => mesh.emit(deviceId),
    },
    people: () => s.people,
    removeHere: (key, at) => {
      // one whose removal the sync brought first is not ended yet (devices/removals.ts); the time is the signed one everywhere
      const record = repo.list({ includeRevoked: true }).find((entry) => entry.publicKey === key && !entry.self && entry.status !== 'revoked');
      if (!record) return;
      if (record.kind === 'pc') mesh.revoke(record.id, at); else input.removePhone(record.id, at);
    },
  });
  mesh.setCompany({
    rows: () => company.state.rows(),
    admit: async (rows, key, claimedId) => {
      const numbers = s.numbers;
      return numbers ? admitByRow({ db: s.db, numbers, log: s.log }, rows, key, claimedId, 'pc') : false;
    },
  });
  void company.start().catch((error: unknown) => s.log.warn('company island not started', { error: String((error as Error)?.message ?? error) }));
  return company;
}

/** This company (its key `key`) off this PC, as companies.remove takes it; 'kept' where no desktop app runs it. */
export async function removeThisCompany(s: Pick<RuntimeServices, 'host'>, key?: string): Promise<LeftHere> {
  const { host } = s;
  if (!host.removeCompany || !host.app.companies) return 'kept';
  const own = listCompanies(host.app).find((entry) => entry.current);
  if (!own) return 'kept';
  // it stays off: a PC of the person that has not heard of the leave yet does not bring it back (remote/profile-pc.ts)
  const fresh = key !== undefined && !removedKeys(host.app).includes(key);
  if (fresh) rememberRemoved(host.app, key);
  try { await host.removeCompany({ id: own.id, ...(own.label ? { name: own.label } : {}) }); } catch (error) {
    if (fresh) forgetRemoved(host.app, key);
    throw error;
  }
  return 'removed';
}

export interface LeavingInput {
  s: RuntimeServices;
  company: Company;
  mesh: Pick<DeviceMesh, 'online' | 'bye'>;
  /** Takes the lists of a linked PC now (devices/sync/lists.ts takeLists). */
  lists(deviceId: string): Promise<void>;
  /** These phones' live channels hear the leave; those that answered (rendezvous/phone.ts tellLeft). */
  tellPhones(ids: string[], leave: Leave): Promise<string[]>;
  /** The company's meeting server, where the devices that are off now are told later (parcels.ts); none: only the links tell them. */
  relay(): string | undefined;
}

/** Writes down whom this PC still has to tell: a certificate for the parcel's own key, and what makes the leave's signer known. */
function sendLater(input: LeavingInput, dir: string | undefined, leave: Parting, to: ParcelTarget[]): void {
  const { s, company } = input;
  const relay = relayAddress(input.relay() ?? '');
  const self = company.self();
  const user = isGone(leave) ? self && s.numbers?.user(self.user) : s.numbers?.userOf(leave.user);
  if (!dir || !relay || !self || !user) {
    s.log.info('the devices that are off hear this leave only from a linked PC that keeps it', { server: Boolean(relay), devices: to.length });
    return;
  }
  const signer = isGone(leave) ? undefined : company.rowFor(leave.by);
  const rows = isGone(leave) ? [] : leave.by === company.selfKey ? company.state.rows() : signer ? [signer] : [];
  writeParcel(dir, { leave, rows, relay, to, told: isGone(leave) ? [] : company.leaves.told(leave), made: s.clock.now() }, (key) => company.certFor(self.device, user.n, key));
}

/** What a leave does on this PC (leaving.ts), started: a kept one that names this PC goes a little after the start. */
export function createLeaving(input: LeavingInput): Leaving {
  const { s, company, mesh } = input;
  const repo = new DevicesRepo(s.db);
  const dir = parcelsDir(s.host.app);
  const leaving = new Leaving({
    company, numbers: () => s.numbers, mesh, log: s.log, now: () => s.clock.now(),
    parcels: { write: (leave, to) => sendLater(input, dir, leave, to), withdraw: (leave) => { if (dir) dropParcel(dir, leave); } },
    rows: () => repo.list().filter((record) => !record.self).map((record) => ({ id: record.id, kind: record.kind, ...(record.publicKey ? { key: record.publicKey } : {}) })),
    lists: input.lists,
    tellPhones: input.tellPhones,
    removeHere: () => removeThisCompany(s, company.keys.pub()),
    inPhone: () => repo.list().some((record) => record.self && record.caps.onPhone !== undefined),
    revoke: (ref) => {
      const person = s.people?.get(ref);
      if (person && !person.owner && person.status !== 'revoked') s.people!.revoke(ref, ref);
    },
    notify: (note) => s.notifications.notify({ kind: 'important', ...note }),
    name: () => explicitCompanyName(s.settings.get().profile?.company) || 'this company',
  });
  // this device said goodbye and the company runs: it was put back, so nobody hears that goodbye from here any more
  if (dir) for (const { leave } of readParcels(dir, 0)) if (isGone(leave) && leave.key === company.selfKey) dropParcel(dir, leave);
  leaving.start();
  return leaving;
}
