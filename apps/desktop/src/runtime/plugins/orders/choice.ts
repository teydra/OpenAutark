// What an order changes in this PC's own settings: whether a plugin is paused, and what the bar of a device shows.
// Owns: these changes, and whose a pause was. Never: whether an order counts (rules.ts), when it is done (worker.ts), or how
// the settings are kept (shared/model/plugins.ts).

import { OWN_BAR, setBar, shownAlso, shownOnAll, showsOn, type PluginChoice, type PluginPatch } from '../../../shared/model/plugins.ts';
import type { Numbers } from '../../numbers/types.ts';
import type { Plugins } from '../service.ts';
import { barIn, type First, type Order } from './order.ts';
import type { Side } from './rules.ts';
import type { OrderRows } from './store.ts';

export interface OrderChoiceDeps {
  rows: OrderRows;
  plugins: Pick<Plugins, 'list'>;
  choice(): PluginChoice | undefined;
  choose(patch: PluginPatch): void;
  /** A linked device's row here, by its public key. */
  deviceId(key: string): string | undefined;
  now(): number;
}

export class OrderChoice {
  private readonly deps: OrderChoiceDeps;
  private readonly self: () => { side: Side; numbers: Numbers } | undefined;

  constructor(deps: OrderChoiceDeps, self: OrderChoice['self']) { this.deps = deps; this.self = self; }

  /**
   * The devices the person chose, as far as they look through this PC and can show it, or all of theirs (as in desk.ts, show).
   * Whoever else ordered it has no say in that.
   */
  async showOn({ orderer, scope }: Order, { show }: First, folder: string, fresh: boolean): Promise<void> {
    const devices = show && (await this.deps.plugins.list()).find(({ id }) => id === folder)?.devices;
    const me = this.self();
    if (!me || orderer !== me.side.user.ref || (!show && scope.on === 'device')) return;
    const choice = this.deps.choice();
    const bars = show?.filter((key) => showsOn(devices, me.numbers.deviceByKey(key)?.kind ?? 'phone')).flatMap((key) => this.barKey(key) ?? []);
    const patch = bars ? shownAlso(choice, folder, bars, fresh) : shownOnAll(choice, folder);
    if (patch) this.deps.choose(patch);
  }

  /** How the settings here name the bar of a device; undefined: it never looked through this PC. */
  private barKey(key: string): string | undefined { return key === this.self()?.side.device.key ? OWN_BAR : this.deps.deviceId(key); }

  isPaused(folder: string): boolean { return this.deps.choice()?.paused.includes(folder) === true; }

  /**
   * A pause that somebody else ordered is noted, because only such a one ends by their order again: what the person here
   * paused themselves stays paused until they, on any of their PCs, say otherwise.
   */
  setPause(order: Order, folder: string): 'paused' | 'resumed' {
    const { rows } = this.deps;
    const paused = this.deps.choice()?.paused ?? [];
    if (order.want === 'pause') {
      if (order.orderer !== this.self()?.side.user.ref) rows.setPaused(folder, order.id, this.deps.now());
      this.deps.choose({ paused: [...paused, folder] });
      return 'paused';
    }
    this.deps.choose({ paused: paused.filter((name) => name !== folder) });
    rows.dropPaused(folder);
    return 'resumed';
  }

  /** Switched on again by hand, an ordered pause is over; paused by hand later, it is the person's own. */
  keepPauses(): void {
    for (const folder of this.deps.rows.pausedFolders()) if (!this.isPaused(folder)) this.deps.rows.dropPaused(folder);
  }

  /** False: that device was never linked to this PC, so it shows nothing of it. */
  setBar(order: Order): boolean {
    const key = barIn(order.plugin);
    const device = key === undefined ? undefined : this.barKey(key);
    if (device === undefined || !order.bar) return false;
    this.deps.choose(setBar(this.deps.choice(), device, order.bar));
    return true;
  }
}
