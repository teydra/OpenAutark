// One PC of the small company (order-helpers.ts) as the tests of its worker and its desk need it: real rows, a real store on
// this PC (store-helpers.ts), real folders and programs. Only its users and devices, its settings and its clock are made up.
// Owns: this rig only. Never imported by src/.

import { existsSync } from 'node:fs';
import type { TestContext } from 'node:test';
import type { NotificationInput } from '../../../src/runtime/contracts.ts';
import type { Numbers } from '../../../src/runtime/numbers/types.ts';
import { OrderDesk } from '../../../src/runtime/plugins/orders/desk.ts';
import type { Order, Stage } from '../../../src/runtime/plugins/orders/order.ts';
import { onOrderRows, OrderRows } from '../../../src/runtime/plugins/orders/store.ts';
import { OrderWorker } from '../../../src/runtime/plugins/orders/worker.ts';
import type { PluginChoice, PluginPatch } from '../../../src/shared/model/plugins.ts';
import { until, type WorldOptions } from './code-helpers.ts';
import { company, order } from './order-helpers.ts';
import { market, type Entry } from './store-helpers.ts';

export const idOf = (n: number): string => String(n).padStart(16, '0');
/** The devices this PC has a row for, by their public key. Ada's browser never looked through it. */
const LINKED: Record<string, string> = { 'ada-phone': 'dev_1', 'ada-2': 'dev_2', 'cleo-1': 'dev_5' };

/** The PC with this key, its worker running. */
export async function pc(t: TestContext, key: string, options: WorldOptions = {}) {
  let worker: OrderWorker | undefined;
  let desk: OrderDesk | undefined;
  t.after(() => { worker?.stop(); desk?.stop(); });
  const { s, w } = await market(t, options);
  const { db } = w.fixture.services;
  const people = company();
  const me = people.side(key);
  let { user } = me;
  const rows = new OrderRows(db);
  const notices: Array<Pick<NotificationInput, 'title' | 'body' | 'route'>> = [];
  const warned: string[] = [];
  const online = new Set<string>();
  let bars: PluginChoice['bars'] = {};
  let only: PluginChoice['only'] = {};
  let news = 0;
  let ordered = 0;
  const numbers = {
    ...people.known, users: () => people.users, self: () => ({ device: me.device.n, user: user.n }), device: (n: number) => people.devices.find((one) => one.n === n),
    devices: () => people.devices.filter(({ removedAt }) => removedAt === undefined),
  } as unknown as Numbers;
  const shared = {
    rows, listen: (listener: Parameters<typeof onOrderRows>[1]) => onOrderRows(db, listener), numbers: () => numbers, store: w.store, plugins: w.plugins,
    choice: () => ({ paused: w.state.paused, bars, only } as PluginChoice),
    choose: (patch: PluginPatch) => {
      if (patch.bars) bars = { ...bars, ...patch.bars };
      if (patch.only) only = Object.fromEntries(Object.entries({ ...only, ...patch.only }).filter((one): one is [string, string[]] => one[1] !== null));
      w.set(patch.paused ? { paused: patch.paused } : {});
    },
    deviceId: (one: string) => LINKED[one], now: () => Date.now() + w.state.ahead,
  };
  worker = new OrderWorker({
    ...shared, bus: w.fixture.bus, secure: () => !w.state.trust,
    deviceKey: (id) => Object.keys(LINKED).find((one) => LINKED[one] === id), notify: (notice) => { notices.push(notice); },
    log: { warn: (message, details) => { warned.push(`${message}: ${JSON.stringify(details)}`); } },
  });
  desk = new OrderDesk({ ...shared, worker, notify: (notice) => { notices.push(notice); }, online: (id) => online.has(id), changed: () => { news++; }, newId: () => `d${String(++ordered).padStart(15, '0')}` });
  worker.start();
  desk.start();
  let made = 0;
  return {
    s, w, rows, notices, warned, worker, desk, people, online, bars: () => bars, only: () => only, news: () => news,
    /** An order for the version this entry names, brought by a PC of its orderer. */
    send(entry: Entry, scope: Order['scope'], orderer: string, more: Partial<Order> = {}): Order {
      const { commit, hash, dashboard, program, internet } = entry;
      const whole = order(scope, orderer, { id: idOf(++made), pin: { commit, hash }, access: { dashboard, program, internet }, ...more });
      const { pin: _pin, access: _access, ...bare } = whole;
      const one = whole.want === 'install' ? whole : bare;
      rows.take(one, orderer, Date.now());
      return one;
    },
    stands: (one: Order, stage: Stage) => until(`${one.id} is ${stage}, not ${JSON.stringify(rows.note(one))}`, () => rows.note(one)?.stage === stage),
    here: () => existsSync(w.dir('clock')),
    /** This PC is somebody else's from now on. */
    given: (ref: string) => { user = people.users.find((one) => one.ref === ref)!; },
  };
}