// The company island put together for the runtime (identity-sync P5, 30.11.2026; called once by devices/connect.ts): the
// door with this device's identity, the numbers island and the mesh; the mesh's company hooks (my rows in my hellos, trust
// by a signed row – company/trust.ts); and what a removal does here (a PC's links end, a phone's tokens and row go).
// 21.12.2026: what a leave does here (leaving.ts) – the company goes off this PC the way companies.remove takes it (main
// refuses the only one), a member who left loses their access (people/service.ts revoke), the person hears the rest.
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
import { listCompanies } from '../root/companies.ts';
import { explicitCompanyName } from '../../shared/model/companies.ts';

export interface CompanyInput {
  s: RuntimeServices;
  identity: DeviceIdentity;
  mesh: Pick<DeviceMesh, 'register' | 'call' | 'online' | 'revoke' | 'setCompany' | 'emit'>;
  /** This folder is a company (its first run is done). */
  setUp(): boolean;
  /** A removed phone or browser: its tokens and row go (pwa/service.ts revoke). */
  removePhone(deviceId: string): void;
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
    removeHere: (key) => {
      const record = repo.list().find((entry) => entry.publicKey === key && !entry.self);
      if (!record) return;
      if (record.kind === 'pc') mesh.revoke(record.id); else input.removePhone(record.id);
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

/** This company off this PC, as companies.remove takes it; 'kept' where it is the only one (or no desktop app runs it). */
export async function removeThisCompany(s: Pick<RuntimeServices, 'host'>): Promise<LeftHere> {
  const { host } = s;
  if (!host.removeCompany || !host.app.companies) return 'kept';
  const all = listCompanies(host.app);
  const own = all.find((entry) => entry.current);
  if (!own || !all.some((entry) => entry.id !== own.id)) return 'kept';
  await host.removeCompany({ id: own.id, ...(own.label ? { name: own.label } : {}) });
  return 'removed';
}

export interface LeavingInput {
  s: RuntimeServices;
  company: Company;
  mesh: Pick<DeviceMesh, 'online' | 'bye'>;
  /** These phones' live channels hear that they left (rendezvous/phone.ts tellLeft). */
  tellPhones(ids: string[]): void;
}

/** What a leave does on this PC (leaving.ts), started: a kept one that names this PC goes a little after the start. */
export function createLeaving(input: LeavingInput): Leaving {
  const { s, company, mesh } = input;
  const repo = new DevicesRepo(s.db);
  const leaving = new Leaving({
    company, numbers: () => s.numbers, mesh, db: s.db, log: s.log,
    rows: () => repo.list().filter((record) => !record.self).map((record) => ({ id: record.id, kind: record.kind, ...(record.publicKey ? { key: record.publicKey } : {}) })),
    tellPhones: input.tellPhones,
    removeHere: () => removeThisCompany(s),
    revoke: (ref) => {
      const person = s.people?.get(ref);
      if (person && !person.owner && person.status !== 'revoked') s.people!.revoke(ref, ref);
    },
    notify: (note) => s.notifications.notify({ kind: 'important', ...note }),
    name: () => explicitCompanyName(s.settings.get().profile?.company) || 'this company',
  });
  leaving.start();
  return leaving;
}
