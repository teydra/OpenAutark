// The rig of the one-company switch tests: devices in one process, each with the chat harness on its own database (a new
// one, or a copy of a real company), the REAL numbers island (runtime/numbers – stamps as ids on, as compose wires it) and
// the version-vector sync over the users and devices lists and the shared tables' rows; calls pass JSON like the channel.
// Each device row's relation follows the lists as the sync service wires it (company/rows.ts settleAll).
// Owns: the rig only.

import { harness } from '../chat/harness.ts';
import type { Db } from '../../../src/runtime/db/database.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import { SyncEngine, HAVE_METHOD, SEEN_METHOD, UNITS_METHOD } from '../../../src/runtime/devices/sync/engine.ts';
import { receiveHave, receiveSeen, receiveUnits } from '../../../src/runtime/devices/sync/apply.ts';
import { LISTS_METHOD, receiveLists } from '../../../src/runtime/devices/sync/lists.ts';
import { numberKinds } from '../../../src/runtime/devices/sync/kinds/numbers.ts';
import { rowKinds } from '../../../src/runtime/devices/sync/kinds/rows.ts';
import { settleAll } from '../../../src/runtime/company/rows.ts';
import type { DeviceService } from '../../../src/runtime/contracts.ts';
import { record } from './sync-net.ts';

export type Device = ReturnType<typeof device>;

/** The devices of one test: calls reach a device while both are in it. */
export class World {
  readonly devices = new Map<string, Device>();
  readonly calls: Array<{ from: string; to: string; method: string }> = [];
}

/**
 * A device `id` with key `key`; `db`: its database (a copy of a real company – its own self row stays); `owner`: its
 * person's name in the profile; `at`: its clock.
 */
export function device(world: World, id: string, options: { key?: string; db?: Db; owner?: string; at?: number } = {}) {
  const h = harness(options.db ? { db: options.db } : {});
  if (options.at !== undefined) h.clock.set(options.at);
  const repo = new DevicesRepo(h.db);
  if (!repo.self()) repo.upsert(record(id, { self: true, publicKey: options.key ?? `key_${id}` }));
  const self = repo.self()!.id; // a copy's own row keeps its id
  const numbers = createNumbers({ db: h.db, clock: h.clock, bus: h.bus, stampIds: true, ownerName: () => options.owner });
  h.services.numbers = numbers;
  const handlers = new Map<string, (params: unknown, from: string) => Promise<unknown>>();
  h.services.devices = {
    self: () => repo.self()!, list: () => repo.list(), online: (peer: string) => world.devices.has(peer),
    call: async (peer: string, method: string, params: unknown) => {
      const handler = world.devices.get(peer)?.handlers.get(method);
      if (!handler) throw new WorkforceError('unavailable', 'offline');
      world.calls.push({ from: self, to: peer, method });
      return JSON.parse(JSON.stringify(await handler(JSON.parse(JSON.stringify(params ?? null)), self) ?? null));
    },
  } as unknown as DeviceService;
  const engine = new SyncEngine(h.services, numbers, [...numberKinds(h.services, numbers), ...rowKinds(h.services)], { flushMs: 0, tellMs: 0, retry: { first: 20, max: 80 } });
  engine.onLists = () => { settleAll(h.db, numbers); };
  h.bus.on('numbers.changed', () => { settleAll(h.db, numbers); }); // as the sync service wires it
  handlers.set(LISTS_METHOD, async (params, from) => receiveLists(engine, params, from));
  handlers.set(HAVE_METHOD, async (params, from) => receiveHave(engine, params, from));
  handlers.set(UNITS_METHOD, async (params, from) => receiveUnits(engine, params, from));
  handlers.set(SEEN_METHOD, async (params, from) => receiveSeen(engine, params, from));
  const detach = engine.attach();
  const pc = { id: self, h, repo, numbers, engine, handlers, stop: () => { detach(); engine.stop(); } };
  world.devices.set(pc.id, pc);
  return pc;
}

/** Until the links are quiet (gathered pushes and passed-on vectors fire on 0 ms timers). */
export async function quiet(world: World, rounds = 40): Promise<void> {
  for (let i = 0, still = 0; i < 600 && still < rounds; i++) {
    const before = world.calls.length;
    await new Promise((resolve) => setTimeout(resolve, i < 50 ? 0 : 3));
    const linking = [...world.devices.values()].some((pc) => [...pc.engine.links.values()].some((link) => link.alive && !link.steady));
    still = world.calls.length === before && !linking ? still + 1 : 0;
  }
}

/** Every row of a table as text, by id (what "no data loss" compares). */
export function rowsOf(db: Db, table: string): Map<string, string> {
  const out = new Map<string, string>();
  const key = db.all<{ name: string; pk: number }>(`PRAGMA table_info(${table})`).filter((column) => column.pk > 0).map((column) => column.name);
  for (const row of db.all<Record<string, unknown>>(`SELECT * FROM ${table}`)) out.set(key.map((column) => String(row[column])).join('|'), JSON.stringify(row));
  return out;
}
