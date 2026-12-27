// Orders for plugins on other PCs, and how each PC says its plugins are, as two kinds of the sync (plugins/orders/order.ts).
// They only lie here and pass on: what an order says is done by the PC it is for (plugins/orders/), on its own copy of the
// rules. An order also notes whose PC brought it. A report has one writer, the PC it is about: what comes back of it from
// elsewhere never replaces it.
// Beside the kinds: an app version without them passes their lines over, so each PC asks every other one once for all of
// them; and when a role or a PC's owner changes, other PCs may have them than before, so they are offered again.
// Owns: these kinds and that peer method. Never: who may have or say what (plugins/orders/rules.ts, sync/access.ts), or
// touching a plugin.

import type { RuntimeServices } from '../../../contracts.ts';
import { WorkforceError } from '../../../../shared/errors.ts';
import type { DeviceEntry, Numbers, UserEntry } from '../../../numbers/types.ts';
import { ORDERS, orderState, readOrder, readOrderKey, readReport, readReportKey, REPORTS } from '../../../plugins/orders/order.ts';
import { onOrderRows, OrderRows } from '../../../plugins/orders/store.ts';
import { KvRepo } from '../../../store/kv.ts';
import type { DeviceSync } from '../pull.ts';
import { Refused, type Changed, type Kind, type State } from './kind.ts';

export const PLUGINS_METHOD = 'sync.plugins';
/** The PCs that were asked for their rows once. */
const ASKED = 'plugin-orders-asked';
/** How soon the same PC may ask again: the answer reads all of these rows and offers them to every PC. */
const AGAIN_MS = 60_000;

const listen = (s: RuntimeServices, name: string) => (changed: Changed) =>
  onOrderRows(s.db, ({ kind, key, gone, made }) => { if (kind === name && made === 'here') changed(kind, key, gone); });

export function pluginOrderKinds(s: RuntimeServices, numbers: Numbers): Kind[] {
  const rows = new OrderRows(s.db);
  const mine = (key: string): boolean => {
    const self = numbers.self();
    return self !== undefined && readReportKey(key)?.device === numbers.device(self.device)?.key;
  };
  return [{
    name: ORDERS,
    backsOff: true,
    read: (key) => { const order = rows.order(key); return order && orderState(order); },
    has: (key) => rows.order(key) !== undefined,
    keys: () => rows.orderKeys(),
    write: (key, state, ctx) => {
      const order = readOrder(key, state);
      if (!order) throw new Refused('no order for a plugin');
      rows.take(order, ctx.from.user.ref, ctx.at);
    },
    drop: (key) => rows.drop(key, 'came'),
    emit: () => {},
    listen: listen(s, ORDERS),
  }, {
    name: REPORTS,
    backsOff: true,
    read: (key) => rows.report(key) as State | undefined,
    has: (key) => rows.report(key) !== undefined,
    keys: () => rows.reportKeys(),
    write: (key, state, ctx) => {
      if (mine(key)) return 'kept';
      const side = readReportKey(key)?.side;
      const report = side && readReport(side, state);
      if (!report) throw new Refused('no report about plugins');
      rows.setReport(key, report, ctx.at, 'came');
      return undefined;
    },
    drop: (key) => { if (mine(key)) return 'kept'; rows.dropReport(key, 'came'); return undefined; },
    emit: () => {},
    listen: listen(s, REPORTS),
  }];
}

const answered = new WeakMap<RuntimeServices, Map<string, number>>();

/** 'sync.plugins': another PC of the company wants all of these rows once more. It gets what the sync would send it anyway; one that asks too soon is refused, so it asks after a later pull. */
export async function servePlugins(core: DeviceSync, params: unknown, from: string): Promise<unknown> {
  if (core.peer(from)?.device.kind !== 'pc') throw new WorkforceError('forbidden', 'Orders for plugins are between the PCs of a company.');
  if ((params as { op?: unknown } | null)?.op !== 'again') throw new WorkforceError('bad_request', 'Unknown question.');
  let last = answered.get(core.s);
  if (!last) answered.set(core.s, (last = new Map()));
  const now = core.s.clock.now();
  if (now - (last.get(from) ?? -Infinity) < AGAIN_MS) throw new WorkforceError('rate_limited', 'These rows were offered a moment ago.');
  last.set(from, now);
  core.feed.bump([ORDERS, REPORTS]);
  core.poke();
  return { ok: true };
}

const asking = new WeakMap<RuntimeServices, Set<string>>();

/** After a pull from `peer`: asks it once for all of these rows. An app that does not know the question is asked again after a later pull. */
export async function pulledPlugins(core: DeviceSync, peer: string): Promise<void> {
  const { s } = core;
  const kv = new KvRepo(s.db);
  let open = asking.get(s);
  if (!open) asking.set(s, (open = new Set()));
  if (core.peer(peer)?.device.kind !== 'pc' || kv.has(ASKED, peer) || open.has(peer)) return;
  open.add(peer);
  try {
    await s.devices.call(peer, PLUGINS_METHOD, { op: 'again' }, undefined, 30_000);
    kv.set(ASKED, peer, true, s.clock.now());
  } catch { /* offline, or its app is older */ } finally { open.delete(peer); }
}

const roleOf = (user: UserEntry | undefined): string => (user ? `${user.role} ${user.status}` : '');
const ownerOf = (device: DeviceEntry | undefined): string => (device ? `${device.user} ${device.removedAt !== undefined}` : '');

/** Follows the users and devices lists: offers the rows again after a change of role or owner, and forgets those of a PC that left. */
export function followLists(s: RuntimeServices, numbers: Numbers, core: Pick<DeviceSync, 'feed' | 'poke'>): () => void {
  const rows = new OrderRows(s.db);
  const was = new Map<string, string>();
  const look = (list: 'users' | 'devices', n: number): string => (list === 'users' ? roleOf(numbers.user(n)) : ownerOf(numbers.device(n)));
  for (const user of numbers.users()) was.set(`users ${user.n}`, roleOf(user));
  for (const device of numbers.devices({ withRemoved: true })) was.set(`devices ${device.n}`, ownerOf(device));
  const kv = new KvRepo(s.db);
  const forget = ({ key, ref }: DeviceEntry): void => {
    if (!key || numbers.deviceByKey(key)?.removedAt === undefined) return; // paired again under the same key: it is there
    for (const one of rows.orderKeys()) { const scope = readOrderKey(one)?.scope; if (scope?.on === 'device' && scope.key === key) rows.drop(one, 'here'); }
    // only here, and that PC is asked once more: when it comes back, what it says of itself is as old as it was and must still count
    for (const one of rows.reportKeys()) {
      if (readReportKey(one)?.device !== key) continue;
      rows.dropReport(one, 'came');
      core.feed.hereOnly(REPORTS, one);
    }
    if (ref) kv.delete(ASKED, ref);
  };
  for (const device of numbers.devices({ withRemoved: true })) if (device.removedAt !== undefined) forget(device);
  return s.bus.on('numbers.changed', ({ list, n }) => {
    if (list !== 'users' && list !== 'devices') return;
    const name = `${list} ${n}`;
    const before = was.get(name);
    const now = look(list, n);
    if (before === now) return;
    was.set(name, now);
    const device = list === 'devices' ? numbers.device(n) : undefined;
    if (device?.removedAt !== undefined) forget(device);
    if (before === undefined) return; // somebody new gets everything anyway
    core.feed.bump([ORDERS, REPORTS]);
    core.poke();
  });
}
