// What this device answers to (service.ts, split off 29.12.2026 to stay under the size limit): which code names this company
// or one of the people it answers for, what a hello probe on the home network hears, and as what the requests without the
// server find it.
// Owns: these answers. Never: whether requests are taken at all (service.ts findable).

import { personalIdOf } from '../../shared/company/index.ts';
import type { Candidate } from '../devices/discovery.ts';
import type { Meaning } from './request-types.ts';
import type { RemoteDeps } from './service-deps.ts';
import type { At } from './typed-doors.ts';

export class OwnCodes {
  private readonly deps: Pick<RemoteDeps, 'company' | 'mesh' | 'identity' | 'companyName'>;
  private answers?: { of: string; map: Map<string, number> };

  constructor(deps: OwnCodes['deps']) { this.deps = deps; }

  /** The company or its people changed. */
  forget(): void { this.answers = undefined; }

  /** What `code` means here: this company's ID, or the Personal ID of a user this device answers for. */
  async meaning(code: string): Promise<Meaning | undefined> {
    if (!this.deps.company.keys.has()) await this.deps.company.keys.ready(); // 5.1.7: the stored key, loaded again
    const { companyId } = this.deps.company.ids();
    if (!companyId) return undefined;
    if (code === companyId) return { kind: 'company' };
    const pub = this.deps.company.keys.pub();
    const users = this.deps.company.relay().users;
    if (!pub) return undefined;
    const of = `${pub}|${users.join(',')}`;
    if (this.answers?.of !== of) {
      const map = new Map<string, number>();
      for (const n of users) map.set(await personalIdOf(pub, n), n);
      this.answers = { of, map };
    }
    const user = this.answers.map.get(code);
    return user !== undefined ? { kind: 'personal', user } : undefined;
  }

  /** A LAN hello probe gets this device's public identity, certificate, the users it answers for and its company's name. */
  hello(findable: boolean): Candidate | undefined {
    const cert = this.deps.company.cert();
    if (!cert && findable) void this.deps.company.keys.ready(); // 5.1.7: a probe loads the stored key again; the next one finds it
    if (!findable || !cert || !this.deps.company.ids().companyId) return undefined;
    const self = this.deps.mesh.selfInfo();
    let company = '';
    try { company = this.deps.companyName().trim().slice(0, 80); } catch { /* the answer goes without it */ }
    return { deviceId: self.id, name: self.name, fingerprint: this.deps.identity.fingerprint, pub: self.pub, addresses: self.addresses, cert, users: this.deps.company.relay().users, ...(company ? { company } : {}) };
  }

  /** The company a request without the server is for; undefined while its key or this device's certificate is not here. */
  at(): At | undefined {
    const { company } = this.deps;
    const id = company.keys.pub(), cert = company.cert(), number = company.ids().companyId;
    return id && cert && number ? { id, cert, number } : undefined;
  }
}
