// How this PC is, as its two reports say it. `own` goes to the person's other PCs: every plugin here with what a list needs,
// and every bar that is kept here. `company` goes to the CEOs' PCs and names only what a CEO or the whole company ordered,
// under its name in the store: what somebody installed for themselves is nobody else's business. An order that met such a
// plugin says that it stays, since a CEO who removes one has to know; not its version, nor whether it runs.
// Owns: what stands in them. Never: a row, or who gets one (rules.ts).

import type { PluginInfo } from '../../../shared/api/methods-plugins.ts';
import { nameOf } from '../store/list.ts';
import { MAX_BARS, type Bar, type Order, type Report, type ReportLine } from './order.ts';
import { ranked, type CameBy, type Side } from './rules.ts';
import type { OrderNote } from './store.ts';

const MAX_LINES = 500;
const MAX_TITLE = 80;

export interface HereNow {
  self: Side;
  plugins: readonly PluginInfo[];
  /** The version of each folder that came from the store. */
  hashes: ReadonlyMap<string, string>;
  bars: ReadonlyArray<{ key: string; bar: Bar }>;
  cameBy(folder: string): CameBy | undefined;
  /** The store took it out, and it is off here. */
  taken(folder: string): boolean;
  /** The orders for this PC that lie here, with how far each is. */
  orders: ReadonlyArray<{ order: Order; note?: OrderNote }>;
}

type Noted = { order: Order; note: OrderNote };

export function reportsOf(now: HereNow): { own: Report; company: Report } {
  const { self } = now;
  const all = now.orders.filter((one): one is Noted => one.note !== undefined);
  const noted = all.filter(({ order }) => order.want !== 'bar');
  const did = all.filter(({ order }) => order.want === 'bar').map(({ order }) => order.id).sort().slice(0, MAX_BARS);
  const forCompany = (by: { orderer: string; on: string } | undefined): boolean => by !== undefined && (by.orderer !== self.user.ref || by.on === 'company');
  const companyOrders = noted.filter(({ order }) => forCompany({ orderer: order.orderer, on: order.scope.on }));

  const own: ReportLine[] = [];
  const company: ReportLine[] = [];
  const here = new Set<string>();
  const forThem = new Set<string>();
  // as the bar has them where nobody arranged it (shared/model/plugins.ts, dashboardsOf)
  for (const info of [...now.plugins].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))) {
    const store = info.store?.id;
    if (store !== undefined) here.add(store);
    const hash = now.hashes.get(info.id);
    const is = info.paused || now.taken(info.id) ? 'paused' as const : 'on' as const;
    const title = info.title.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, MAX_TITLE);
    own.push({
      folder: info.id, ...(store === undefined ? {} : { store }), is, ...(hash === undefined ? {} : { hash }), ...newest(noted, store, self),
      ...(title ? { title } : {}), ...(info.dashboard === undefined ? {} : { dashboard: true as const }), ...(info.devices ? { devices: info.devices } : {}),
    });
    const installed = ({ order, note }: Noted): boolean => order.plugin === store && order.want === 'install' && note.stage === 'done';
    if (store !== undefined && (forCompany(now.cameBy(info.id)) || companyOrders.some(installed))) {
      forThem.add(store);
      company.push({ folder: nameOf(store), store, is, ...(hash === undefined ? {} : { hash }), ...newest(companyOrders, store, self) });
    }
  }
  const absent = (orders: readonly Noted[], said: ReadonlySet<string>): ReportLine[] => [...new Set(orders.map(({ order }) => order.plugin))].filter((plugin) => !said.has(plugin)).sort()
    .map((store) => ({ folder: nameOf(store), store, is: 'absent' as const, ...newest(orders, store, self) }));
  own.push(...absent(noted, here));
  company.push(...absent(companyOrders, forThem));
  const bars = [...now.bars].sort((a, b) => (a.key < b.key ? -1 : 1)).map(({ key, bar }): [string, Bar] => [key, { off: [...bar.off], order: [...bar.order] }]);
  return {
    own: { plugins: own.slice(0, MAX_LINES), ...(bars.length ? { bars: Object.fromEntries(bars) } : {}), ...(did.length ? { did } : {}) },
    company: { plugins: company.slice(0, MAX_LINES) },
  };
}

/**
 * The order about it that got furthest last, and of several from one moment the one that counts first. One that ended because
 * another order counts here says nothing beside that other one.
 */
function newest(orders: readonly Noted[], plugin: string | undefined, self: Side): Pick<ReportLine, 'order'> {
  const all = orders.filter(({ order }) => order.plugin === plugin);
  const said = all.filter(({ note }) => note.stage !== 'ended' || note.why !== undefined);
  const about = said.length ? said : all;
  if (!about.length) return {};
  const last = Math.max(...about.map(({ note }) => note.at));
  const [first] = ranked(about.filter(({ note }) => note.at === last).map(({ order }) => order), self);
  const { stage, why } = about.find(({ order }) => order.id === first.id)!.note;
  return { order: { id: first.id, stage, ...(why ? { why } : {}) } };
}
