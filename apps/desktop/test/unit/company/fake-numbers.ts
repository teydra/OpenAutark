// A stand-in for the numbers island's door (runtime/numbers/types.ts – P4 builds the real one) for the company and
// pairing tests: users in memory (user 1 the owner, 'human'), device numbers given to the devices table's rows in the order
// they are first read (a row's user from its personId, else the owner), take/join as the contract says (a row a list names
// that this database lacks is inserted like P4's addDevice), communication only kept in memory. It never learns the user an
// Accept named (a colleague's row names no person): a member's device accepting a new member needs the real numbers.
// Owns: the fake only.

import type { Db } from '../../../src/runtime/db/database.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { fingerprintOf, fromB64url } from '../../../src/runtime/devices/keys.ts';
import type { DeviceEntry, Numbers, Renumbered, UserEntry } from '../../../src/runtime/numbers/types.ts';

const none = (): Renumbered => ({ users: [], devices: [], added: { users: 0, devices: 0 }, restamped: 0, ids: [] });

export class FakeNumbers implements Numbers {
  private readonly db: Db;
  private readonly people = new Map<number, UserEntry>();
  private readonly numbered = new Map<string, { n: number; user: number; addedAt: number; addedBy?: number }>();
  private readonly comm = new Set<number>();
  private me?: { user: number; device: number };
  private counters = new Map<number, number>();

  constructor(db: Db, owner = 'Owner') {
    this.db = db;
    this.people.set(1, { n: 1, kind: 'human', name: owner, role: 'ceo', ref: 'human', status: 'active', addedAt: 0 });
  }

  /** A person added here (people.save in the app): the next free user number. */
  addUser(ref: string, name: string, role: 'ceo' | 'member' = 'member', manager?: number): UserEntry {
    const known = [...this.people.values()].find((user) => user.ref === ref);
    if (known) return known;
    const n = Math.max(0, ...this.people.keys()) + 1;
    const user: UserEntry = { n, kind: 'human', name, role, ref, status: 'active', addedAt: Date.now(), ...(manager ? { manager } : {}) };
    this.people.set(n, user);
    return user;
  }

  /** The device with this key is numbered again from its row (it was let in again). */
  forget(key: string): void { this.numbered.delete(key); }

  /** The device with this key belongs to user `n` in this list (the lists of a CEO's PC say so: devices/sync/lists.ts). */
  give(key: string, n: number): void { this.entries(true); this.numbered.get(key)!.user = n; }

  private repo(): DevicesRepo { return new DevicesRepo(this.db); }

  private number(record: DeviceRecord): void {
    if (!record.publicKey || this.numbered.has(record.publicKey)) return;
    const n = Math.max(0, ...[...this.numbered.values()].map((entry) => entry.n)) + 1;
    const user = record.self ? this.me?.user ?? 1 : (record.personId && this.userOf(record.personId)?.n) || 1;
    const self = this.repo().self();
    const selfN = self?.publicKey ? this.numbered.get(self.publicKey)?.n : undefined;
    this.numbered.set(record.publicKey, { n, user, addedAt: record.pairedAt ?? 0, ...(selfN !== undefined && !record.self ? { addedBy: selfN } : {}) });
  }

  private entries(withRemoved: boolean): DeviceEntry[] {
    const rows = this.repo().list({ includeRevoked: true });
    for (const record of rows.filter((entry) => entry.self)) this.number(record);
    for (const record of rows) this.number(record);
    return rows.filter((record) => record.publicKey && (withRemoved || !record.revokedAt)).map((record) => {
      const numbers = this.numbered.get(record.publicKey!)!;
      return {
        n: numbers.n, user: numbers.user, kind: record.kind === 'browser' ? 'web' : record.kind, name: record.name, key: record.publicKey!,
        commOnly: this.comm.has(numbers.n), addedAt: numbers.addedAt, ...(numbers.addedBy !== undefined ? { addedBy: numbers.addedBy } : {}),
        ...(record.revokedAt ? { removedAt: record.revokedAt } : {}), ref: record.id,
      } as DeviceEntry;
    }).sort((a, b) => a.n - b.n);
  }

  self(): { user: number; device: number } | undefined {
    const self = this.repo().self();
    if (!self?.publicKey) return undefined;
    this.entries(true);
    return { user: this.me?.user ?? 1, device: this.numbered.get(self.publicKey)!.n };
  }
  next(user?: number): string { const u = user ?? this.self()!.user; const c = (this.counters.get(u) ?? 0) + 1; this.counters.set(u, c); return `${u}.${this.self()!.device}.${c}`; }
  counter(user?: number): number { return this.counters.get(user ?? this.self()?.user ?? 1) ?? 0; }
  users(): UserEntry[] { return [...this.people.values()].sort((a, b) => a.n - b.n); }
  user(n: number): UserEntry | undefined { return this.people.get(n); }
  userOf(ref: string): UserEntry | undefined { return [...this.people.values()].find((user) => user.ref === ref); }
  devices(options?: { withRemoved?: boolean }): DeviceEntry[] { return this.entries(Boolean(options?.withRemoved)); }
  device(n: number): DeviceEntry | undefined { return this.entries(true).find((entry) => entry.n === n); }
  deviceByKey(key: string): DeviceEntry | undefined { return this.entries(true).find((entry) => entry.key === key); }
  deviceByRef(ref: string): DeviceEntry | undefined { return this.entries(true).find((entry) => entry.ref === ref); }
  deviceNow(id: string): DeviceEntry | undefined { return this.deviceByKey(id) ?? this.deviceByRef(id); }
  atLeast(): void { /* counters stay in memory here */ }
  put(): never { throw new Error('put is P6 – not in the pairing tests'); }
  setCommOnly(n: number, on: boolean): void { if (on) this.comm.add(n); else this.comm.delete(n); }
  setSecurity(): void { /* a PC's security row is not in the pairing tests */ }

  take(theirs: { users: UserEntry[]; devices: DeviceEntry[] }): Renumbered {
    const out = none();
    for (const user of theirs.users) {
      if (this.userOf(user.ref) || this.people.has(user.n)) continue;
      this.people.set(user.n, { ...user, status: 'active' });
      out.added.users++;
    }
    for (const device of theirs.devices) {
      if (!device.key || !device.ref || this.repo().list({ includeRevoked: true }).some((record) => record.publicKey === device.key)) continue;
      this.repo().upsert({
        id: device.ref, name: device.name, kind: device.kind === 'web' ? 'browser' : device.kind, role: device.kind === 'pc' ? 'home' : 'client',
        fingerprint: fingerprintOf(fromB64url(device.key)), publicKey: device.key, addresses: [], caps: {}, status: 'offline', self: false, pairedAt: device.addedAt,
        ...(device.removedAt ? { revokedAt: device.removedAt, status: 'revoked' as const } : {}),
      });
      this.numbered.set(device.key, { n: device.n, user: device.user, addedAt: device.addedAt, ...(device.addedBy !== undefined ? { addedBy: device.addedBy } : {}) });
      out.added.devices++;
    }
    return out;
  }

  join(theirs: { users: UserEntry[]; devices: DeviceEntry[] }, me: { user: number; device: number }, along?: () => void): Renumbered {
    along?.();
    this.people.clear();
    for (const user of theirs.users) this.people.set(user.n, { ...user, status: 'active' });
    const self = this.repo().self()!;
    this.numbered.clear();
    this.numbered.set(self.publicKey!, { n: me.device, user: me.user, addedAt: theirs.devices.find((device) => device.key === self.publicKey)?.addedAt ?? Date.now() });
    this.me = me;
    return this.take({ users: [], devices: theirs.devices });
  }

}
