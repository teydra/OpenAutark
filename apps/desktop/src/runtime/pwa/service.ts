// The phones' access to this PC (owner 27.11.2026: the PC serves data only; a phone carries its own interface). A phone
// pairs by this PC's Remote ID and the same code on both screens (rendezvous/phone-pair.ts); pairPhone stores it with its
// key (pinned at the meeting server) and issues its token – mine, or with a personId an employee's person token
// (people/tokens.ts). A phone gets in exactly while its accepted device row and token exist (Remove ends both).
// Owns: pairPhone, authenticate → scope, revoked, revoke.
// Never: starts the HTTP server itself or exposes owner scope (an employee's phone never gets a device token).

import type { Bus } from '../bus.ts';
import type { Clock } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { Person } from '../../shared/model/people.ts';
import type { ClientScope } from '../../shared/api/protocol.ts';
import { DevicesRepo, publicDevice } from '../devices/repo.ts';
import { fingerprintOf, fromB64url } from '../devices/keys.ts';
import { PeopleRepo } from '../people/repo.ts';
import { PersonTokens } from '../people/tokens.ts';
import { TokenService } from './tokens.ts';

export interface PwaDeps {
  db: Db;
  clock: Clock;
  bus: Bus;
}

export class PwaService {
  readonly tokens: TokenService;
  private readonly deps: PwaDeps;
  private readonly devices: DevicesRepo;

  constructor(deps: PwaDeps) {
    this.deps = deps;
    this.tokens = new TokenService(deps.db, deps.clock);
    this.devices = new DevicesRepo(deps.db);
  }

  /**
   * A phone accepted here by Remote ID and code: stored as a phone with its key (pinned at the meeting server), its token.
   * F1: with `personId` (an employee's phone, picked on Accept) it gets that person's token under its own device id, and
   * its row carries the person; without one it is my own phone. A person whose access was removed is active again (the
   * owner's Accept is "Invite again"). An earlier pairing of the same key here ends, so one phone never holds two accesses.
   */
  pairPhone(input: { id: string; name: string; publicKey: string; personId?: string }): { token: string; deviceId: string; person?: string } {
    const key = fromB64url(input.publicKey);
    if (key.length !== 32) throw new WorkforceError('bad_request', 'Not a device key.');
    const fingerprint = fingerprintOf(key);
    const person = input.personId ? this.employee(input.personId) : undefined;
    const known = this.devices.get(input.id);
    if (!person && known && !known.revokedAt && known.fingerprint !== fingerprint) throw new WorkforceError('conflict', 'Another device already uses this id.');
    const now = this.deps.clock.now();
    const name = input.name.slice(0, 60) || 'Phone';
    const issued = person ? new PersonTokens(this.deps.db, this.deps.clock).issue(person.id, name) : undefined;
    const id = issued?.deviceId ?? input.id;
    const earlier = this.devices.byFingerprint(fingerprint);
    if (earlier && earlier.kind === 'phone' && earlier.id !== id) this.revoke(earlier.id);
    const record = this.devices.upsert({
      id, name, kind: 'phone', role: 'client', fingerprint, publicKey: input.publicKey,
      addresses: [], caps: {}, status: 'online', self: false, pairedAt: now, lastSeenAt: now, ...(person ? { personId: person.id } : {}),
    });
    if (person) { // the person is in now (again)
      const people = new PeopleRepo(this.deps.db);
      people.save({ ...person, status: 'active', revokedAt: undefined, joinedAt: person.joinedAt ?? now, updatedAt: now });
      people.audit(person.id, now, HUMAN_ID, 'joined', { deviceId: id, device: name });
    }
    const token = issued?.token ?? this.tokens.issueDevice(id, name);
    this.deps.bus.emit('device.upserted', publicDevice(record));
    return { token, deviceId: id, ...(person ? { person: person.name } : {}) };
  }

  /** The employee a phone is accepted for; undefined for me (the owner). */
  private employee(personId: string): Person | undefined {
    if (personId === HUMAN_ID) return undefined;
    const person = new PeopleRepo(this.deps.db).get(personId);
    if (!person) throw new WorkforceError('forbidden', 'This person no longer has access.');
    return person.owner ? undefined : person;
  }

  /** A removed phone (its token or device revoked) – the transport closes with 4403 instead of 4401, so the phone says so. */
  revoked(token: string): boolean {
    if (this.tokens.isRevoked(token)) return true;
    const scope = this.tokens.authenticate(token);
    if (scope?.kind !== 'device') return false;
    return Boolean(this.devices.get(scope.deviceId)?.revokedAt);
  }

  /** Transport hook: device token → scope (undefined = reject: unknown, revoked or removed); linked PCs use /peer. */
  authenticate(token: string): ClientScope | undefined {
    const scope = this.tokens.authenticate(token);
    if (scope?.kind === 'device') {
      const device = this.devices.get(scope.deviceId);
      if (!device || device.revokedAt) return undefined;
      this.devices.patch(device.id, { lastSeenAt: this.deps.clock.now() });
    }
    return scope;
  }

  revoke(deviceId: string): void {
    this.tokens.revokeDevice(deviceId);
    const record = this.devices.patch(deviceId, { status: 'revoked', revokedAt: this.deps.clock.now() });
    if (record) this.deps.bus.emit('device.upserted', publicDevice(record));
  }
}
