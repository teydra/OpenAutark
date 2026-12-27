// Which orders met their plugin on this PC while they were open. What lay here then and is gone since, the person here removed,
// and no such order brings it back (worker.ts). It is noted at once, also while a pass is busy with another plugin for minutes.
// A folder that goes by an order is no removal by the person: an order that is open or arrives while it goes has met nothing.
// Owns: when that is noted, and when it no longer holds. Never: the rows themselves (store.ts), or what follows (worker.ts).

import type { Logger } from '../../contracts.ts';
import type { PluginStore } from '../store/service.ts';
import type { Order } from './order.ts';
import type { HeldOrder, OrderName, OrderRows } from './store.ts';

export interface OrderMetDeps {
  rows: OrderRows;
  store: Pick<PluginStore, 'folderOf'>;
  now(): number;
  log?: Pick<Logger, 'warn'>;
}

export class OrderMet {
  private readonly deps: OrderMetDeps;
  /** The orders for this PC that are not over. */
  private readonly open: () => HeldOrder[];
  /** The looks for a folder that are under way. `sees`: what it finds counts as met. */
  private readonly looking = new Set<{ plugin: string; sees: boolean }>();
  /** The plugin whose folder an order takes just now. */
  private leaving?: string;
  private soon = false;
  private stopped = false;

  constructor(deps: OrderMetDeps, open: OrderMet['open']) { this.deps = deps; this.open = open; }

  stop(): void { this.stopped = true; }

  /** Looks for every plugin with an order that has not met it yet, once the transaction that brought one is through. */
  look(): void {
    if (this.soon) return;
    this.soon = true;
    queueMicrotask(() => {
      this.soon = false;
      const { rows, log } = this.deps;
      const missed = (error: unknown): void => { if (!this.stopped) log?.warn('it could not be seen whether an ordered plugin is here', { error: String(error) }); };
      try {
        const open = this.stopped ? [] : this.open();
        const news = open.filter(({ order }) => order.want !== 'bar' && !rows.met(order));
        for (const plugin of new Set(news.map(({ order }) => order.plugin))) void this.folderOf(plugin, open).catch(missed);
      } catch (error) { missed(error); }
    });
  }

  /** The plugin's folder here. Every order that was open before this look has met it then, and so has the install a pause or a resume stands on. */
  async folderOf(plugin: string, open = this.open()): ReturnType<PluginStore['folderOf']> {
    const { rows, store, now } = this.deps;
    const look = { plugin, sees: this.leaving !== plugin };
    this.looking.add(look);
    try {
      const here = await store.folderOf(plugin);
      if (here && look.sees && !this.stopped) for (const name of namesOf(plugin, open)) rows.setMet(name, now());
      return here;
    } finally { this.looking.delete(look); }
  }

  /** This order takes the folder now. Only itself has met it: should it fail once the folder is gone, that still says so. */
  leaves({ plugin, id }: Order): void {
    this.leaving = plugin;
    for (const look of this.looking) if (look.plugin === plugin) look.sees = false;
    for (const name of namesOf(plugin, this.open())) if (name.id !== id) this.deps.rows.dropMet(name);
  }

  /** It is through, whether the folder went or not. */
  left(): void { this.leaving = undefined; }
}

function namesOf(plugin: string, open: readonly HeldOrder[]): OrderName[] {
  return open.filter(({ order }) => order.plugin === plugin && order.want !== 'bar')
    .flatMap(({ order: { id, first, orderer } }) => [id, ...(first ? [first.id] : [])].map((one) => ({ id: one, orderer, plugin })));
}
