// The company island put together for the runtime (identity-sync P5, 30.11.2026; called once by devices/connect.ts): the
// door with this device's identity, the numbers island and the mesh; the mesh's company hooks (my rows in my hellos, trust
// by a signed row – company/trust.ts); what a removal does here (a PC's links end, a phone's tokens and row go); and
// which agents are at home on a device (communication only is refused while there are any).
// Owns: this wiring. Never: business logic.

import type { RuntimeServices } from '../contracts.ts';
import '../contracts/numbers.ts'; // RuntimeServices.numbers
import type { DeviceIdentity } from '../devices/identity.ts';
import type { DeviceMesh } from '../devices/mesh.ts';
import { DevicesRepo } from '../devices/repo.ts';
import { Company } from './index.ts';
import { admitByRow } from './trust.ts';

export interface CompanyInput {
  s: RuntimeServices;
  identity: DeviceIdentity;
  mesh: Pick<DeviceMesh, 'register' | 'call' | 'online' | 'revoke' | 'setCompany'>;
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
      call: (deviceId, method, params) => mesh.call(deviceId, method, params),
      online: (deviceId) => mesh.online(deviceId),
    },
    removeHere: (key) => {
      const record = repo.list().find((entry) => entry.publicKey === key && !entry.self);
      if (!record) return;
      if (record.kind === 'pc') mesh.revoke(record.id); else input.removePhone(record.id);
    },
    homesOn: (ref) => {
      try { return s.org.list().filter((agent) => agent.deviceId === ref || agent.homes?.includes(ref)).map((agent) => agent.name); } catch { return []; }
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
