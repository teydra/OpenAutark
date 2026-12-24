// The rig of the giving tests: devices of the made-up company (numbers/rig.ts) on the sync of devices/switch-rig.ts, with the
// people service giving needs, linked to each other, and links that go down and come up again.
// Owns: the rig only. Never: assertions.

import type { GiveDeps } from '../../../src/runtime/company/give.ts';
import { PeopleService } from '../../../src/runtime/people/service.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { device, quiet, World, type Device } from '../devices/switch-rig.ts';
import { company, SEED, T, type Seed } from '../numbers/rig.ts';

export const ANNA = 'per_anna0001';
export type Pc = Device & { deps: GiveDeps };

/** The company without the 'Employer' PC of numbers/rig.ts: a stored employer makes a PC an employee's from before, which places nobody. */
export const OWN: Seed = { ...SEED, pcs: SEED.pcs.filter((pc) => !pc.employer) };

/** A device of the company; `db`: its database from an earlier start. */
export function start(world: World, self: string, seed: Seed = OWN, db = company({ ...seed, self })): Pc {
  const pc = device(world, self, { db, owner: 'Alex', at: T + 2_000_000 });
  const settings = { get: () => ({ profile: { name: 'Alex' } }) } as unknown as RuntimeServices['settings'];
  pc.h.services.settings = settings;
  const people = new PeopleService({ db: pc.h.db, clock: pc.h.clock, bus: pc.h.bus, log: pc.h.services.log, settings, services: () => pc.h.services });
  pc.h.services.people = people;
  pc.h.services.org = { get: () => undefined, list: () => [], spaces: () => pc.h.db.all<{ id: string }>('SELECT id FROM spaces WHERE archived_at IS NULL') } as unknown as RuntimeServices['org'];
  return Object.assign(pc, { deps: { db: pc.h.db, clock: pc.h.clock, bus: pc.h.bus, numbers: pc.numbers, people } });
}

/** These devices, linked and in step. */
export async function linked(t: { after(fn: () => void): void }, ids: string[], seed: Seed = OWN) {
  const world = new World();
  const pcs = ids.map((id) => start(world, id, seed));
  t.after(() => { for (const pc of pcs) pc.stop(); });
  for (const pc of pcs) for (const other of pcs) if (other !== pc) pc.core.online(other.id);
  await quiet(world);
  return { world, pcs: pcs as [Pc, Pc, Pc] };
}

export const role = (pc: Pc) => pc.numbers.userOf(ANNA)?.role;
export const rights = (pc: Pc) => pc.deps.people.require(ANNA).scopes;
export const idOf = (pc: Pc, name: string) => pc.numbers.devices({ withRemoved: true }).find((entry) => entry.name === name)!.ref!;
/** Device name → the record id of its user. */
export const whose = (pc: Pc) => Object.fromEntries(pc.numbers.devices().map((entry) => [entry.name, pc.numbers.user(entry.user)?.ref]));

/** Every device the person `ref` still has leaves the company. */
export function lost(pc: Pc, ref = 'human'): void {
  const user = pc.numbers.userOf(ref)!.n;
  for (const entry of pc.numbers.devices()) if (entry.user === user) pc.numbers.put({ list: 'devices', entry: { ...entry, removedAt: T + 1 } });
}

/** `pc` is off: nobody reaches it and it reaches nobody. */
export function off(world: World, pc: Pc): void {
  world.devices.delete(pc.id);
  for (const other of world.devices.values()) { other.core.offline(pc.id); pc.core.offline(other.id); }
}

/** `pc` is back; of every link its own side starts first (or the other's, `asked`). */
export function on(world: World, pc: Pc, asked = false): void {
  const others = [...world.devices.values()];
  world.devices.set(pc.id, pc);
  for (const other of others) {
    const ends = [() => pc.core.online(other.id), () => other.core.online(pc.id)];
    for (const up of asked ? ends.reverse() : ends) up();
  }
}
