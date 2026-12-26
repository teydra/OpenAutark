// Does on this PC what the orders for it say, whenever they reach it: an order made while this PC was off is simply one more
// row to look at. One pass goes through all of them, one after the other, and starts again when something changed meanwhile:
// an order, a user or a device, the mode, a pause, a plugin.
// - Each order is done once. What the person here changes afterwards stays, until somebody orders anew. So does a removal while
//   an order still waits, for the store or for a yes: what lay here then and is gone, that order does not bring back.
// - Of several about one plugin the closest one counts (rules.ts, `ranked`); once it is done, the wider ones that waited with
//   it no longer count here. One that failed leaves the place to the next.
// - Whether an order counts is asked again after every wait, at last right before a folder gets its place or goes. Until then
//   a no ends it, also after a yes.
// - Somebody else's order is said to the person here, whether it was done or waits for their yes: plain words, no agent wakes.
// Afterwards this PC writes down how it is (report.ts), for the person's other PCs and for the CEOs'.
// Owns: this order of things, the retries and when a notice is due. Never: who may order what (rules.ts), a notice's words
// (notices.ts), what an error means (why.ts), a pause or a bar (choice.ts), a download or a folder (store/service.ts,
// service.ts), or a yes: a click in this PC's own window (rpc/handlers).

import { barOff, OWN_BAR, type PluginChoice, type PluginPatch } from '../../../shared/model/plugins.ts';
import type { Bus } from '../../bus.ts';
import { isCeo, severalCeos } from '../../company/rules.ts';
import type { Logger } from '../../contracts.ts';
import type { Numbers } from '../../numbers/types.ts';
import type { Plugins } from '../service.ts';
import type { PluginStore } from '../store/service.ts';
import { OrderChoice } from './choice.ts';
import { askNotice, doneNotice, type Changed, type OrderNotice, type Reader } from './notices.ts';
import { markOf, ORDERS, reportKey, type First, type Order, type Why } from './order.ts';
import { reportsOf } from './report.ts';
import { cameNow, concerns, decide, forCompany, ranked, reaches, type CameBy, type Side, type Verdict } from './rules.ts';
import { noteKey, type HeldOrder, type OrderName, type OrderRows, type RowChange } from './store.ts';
import { whyOf } from './why.ts';

/** Rows of one sync round are one pass. */
const GATHER_MS = 50;
/** The store could not be reached: again after this long, each time twice as long, at most an hour. */
const RETRY_MS = 60_000;
const MAX_RETRY_MS = 60 * 60_000;

export interface OrderWorkerDeps {
  rows: OrderRows;
  /** Hears each change of a row (store.ts, onOrderRows). */
  listen(listener: (change: RowChange) => void): () => void;
  bus: Pick<Bus, 'on'>;
  numbers(): Numbers | undefined;
  secure(): boolean;
  store: Pick<PluginStore, 'ordered' | 'alsoOrdered' | 'cameBy' | 'folderOf' | 'aside' | 'inTurn' | 'taken'>;
  plugins: Pick<Plugins, 'list' | 'remove'>;
  choice(): PluginChoice | undefined;
  choose(patch: PluginPatch): void;
  /** A linked device's row here and its public key, either way round. */
  deviceId(key: string): string | undefined;
  deviceKey(id: string): string | undefined;
  notify(notice: OrderNotice): void;
  now(): number;
  log?: Pick<Logger, 'warn'>;
}

/** An order stopped counting while it was being done. */
class CountsNoMore extends Error {}
/** `changed` is undefined when it was so already. `again`: it stopped counting meanwhile, so all is looked at anew. `later`: the store cannot be reached. `wait`: what it names is not here yet. */
type Outcome = { is: 'done'; changed: Changed | undefined; folder?: string } | { is: 'again' } | { is: 'later' } | { is: 'wait' } | { is: 'ended'; why?: Why } | { is: 'failed'; why: Why };

/** An order that waits for a yes, and the mark a yes to exactly it names. `installs`: what that yes puts on this PC. `agreed`: it has that yes and is not done yet. */
export interface Waiting { order: Order; passer?: string; mark: string; installs?: First; agreed?: true }

export class OrderWorker {
  private readonly deps: OrderWorkerDeps;
  private readonly choice: OrderChoice;
  private readonly offs: Array<() => void> = [];
  /** Orders the store could not be reached for: how often, and when the next try is. */
  private readonly tries = new Map<string, { count: number; at: number }>();
  /** Whose yes the orders have that were asked about here, by their marks. A restart forgets it, and the question stands in Settings again. */
  private readonly agreed = new Map<string, string>();
  /** The order whose folder is just getting its place or going, by its mark: a no comes too late for it. */
  private going?: string;
  /** The next try of any of them. */
  private due?: number;
  private running?: Promise<void>;
  private again = false;
  private looks = false;
  private timer?: NodeJS.Timeout;
  private retry?: NodeJS.Timeout;
  private stopped = false;

  constructor(deps: OrderWorkerDeps) { this.deps = deps; this.choice = new OrderChoice(deps, () => this.self()); }

  start(): void {
    const { bus } = this.deps;
    const poke = (): void => this.poke();
    this.offs.push(
      this.deps.listen(({ kind }) => { if (kind === ORDERS) poke(); }),
      bus.on('numbers.changed', poke), bus.on('settings.updated', poke), bus.on('plugins.updated', poke),
    );
    poke();
  }

  /** A download that runs ends without a folder: nothing gets its place any more. */
  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    clearTimeout(this.retry);
    for (const off of this.offs.splice(0)) off();
  }

  /** Looks through everything soon; a change is heard while its transaction is still open. */
  poke(): void {
    if (this.stopped) return;
    this.look();
    if (this.running) { this.again = true; return; }
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      this.running = this.pass().catch((error: unknown) => {
        if (!this.stopped) this.deps.log?.warn('the orders for plugins could not be looked through', { error: String(error) });
      }).then(() => {
        this.running = undefined;
        if (this.again) { this.again = false; this.poke(); }
      });
    }, GATHER_MS);
    this.timer.unref?.();
  }

  /** Notes at once which orders meet their plugin here: a pass may be busy with another plugin for minutes, and the person may remove this one meanwhile. */
  private look(): void {
    if (this.looks) return;
    this.looks = true;
    queueMicrotask(() => { // the transaction that brought an order is through
      this.looks = false;
      const { rows, log } = this.deps;
      const missed = (error: unknown): void => { if (!this.stopped) log?.warn('it could not be seen whether an ordered plugin is here', { error: String(error) }); };
      try {
        const open = this.stopped ? [] : this.openHere().filter(({ order }) => order.want !== 'bar' && !rows.met(order));
        for (const plugin of new Set(open.map(({ order }) => order.plugin))) void this.folderOf(plugin).catch(missed);
      } catch (error) { missed(error); }
    });
  }

  /** The orders for this PC that are not over. */
  private openHere(): HeldOrder[] {
    const here = this.self();
    return here ? this.deps.rows.held().filter(({ order }) => concerns(order.scope, here.side) && !this.isOver(order)) : [];
  }

  /** The plugin's folder here. Every order that was open before this look has met it then, and so has the install a pause or a resume stands on. */
  private async folderOf(plugin: string): ReturnType<PluginStore['folderOf']> {
    const { rows, store, now } = this.deps;
    const open = this.openHere().filter(({ order }) => order.plugin === plugin && order.want !== 'bar');
    const here = await store.folderOf(plugin);
    if (here && !this.stopped) for (const { order } of open) for (const id of [order.id, order.first?.id]) if (id !== undefined) rows.setMet({ ...order, id }, now());
    return here;
  }

  // ---- the yes ----

  /** The orders that wait for a yes here, and those that have it and are not done yet. */
  waiting(): Waiting[] {
    const here = this.self();
    if (!here) return [];
    return this.deps.rows.held().flatMap(({ order, passer }) => {
      const mark = markOf(order);
      const stage = this.deps.rows.note(order)?.stage;
      const agreed = this.saidYes(order);
      if (mark === this.going || !concerns(order.scope, here.side) || !(stage === 'asks' || (stage === 'works' && agreed))) return [];
      return [{ order, passer, mark, installs: this.installs(order), ...(agreed ? { agreed: true as const } : {}) }];
    });
  }

  /** What the person here clicked, for exactly the order they were shown. False: that one waits no more. */
  answer(mark: string, yes: boolean): boolean {
    const me = this.self()?.side.user.ref;
    const one = this.waiting().find((waits) => waits.mark === mark);
    if (!one || me === undefined || this.stopped) return false;
    if (yes) this.agreed.set(mark, me); else { this.agreed.delete(mark); this.note(one.order, 'ended', 'no'); }
    this.poke();
    return true;
  }

  // ---- one pass ----

  private self(): { side: Side; numbers: Numbers } | undefined {
    const numbers = this.deps.numbers();
    const me = numbers?.self();
    const device = me && numbers?.device(me.device);
    const user = me && numbers?.user(me.user);
    return numbers && device && user ? { side: { device, user }, numbers } : undefined;
  }

  private async pass(): Promise<void> {
    const here = this.self();
    if (!here) return;
    const { rows } = this.deps;
    this.choice.keepPauses();
    const open = new Map<string, HeldOrder[]>();
    for (const held of this.openHere()) {
      const { plugin } = held.order;
      open.set(plugin, [...(open.get(plugin) ?? []), held]);
    }
    const now = [...open.values()].flat().map(({ order }) => order);
    const names = new Set(now.map(noteKey));
    const marks = new Set(now.map(markOf));
    for (const name of [...this.tries.keys()]) if (!names.has(name)) this.tries.delete(name);
    for (const mark of [...this.agreed.keys()]) if (!marks.has(mark)) this.agreed.delete(mark);
    clearTimeout(this.retry);
    this.due = undefined;
    for (const orders of open.values()) {
      if (this.stopped) return;
      // one that cannot be looked at holds up none of the others
      try { await this.about(orders); } catch (error) {
        this.deps.log?.warn('the orders for a plugin could not be looked at', { plugin: orders[0].order.plugin, error: String(error) });
      }
    }
    if (this.stopped) return;
    if (this.due !== undefined) {
      this.retry = setTimeout(() => this.poke(), Math.max(1000, this.due - this.deps.now()));
      this.retry.unref?.();
    }
    await this.report();
  }

  private isOver(order: OrderName): boolean { return ['done', 'ended', 'failed'].includes(this.deps.rows.note(order)?.stage ?? ''); }

  /** What this order still has to install here: its own, or the one its pause or resume stands on, when this PC never came to it and the plugin never lay here since. */
  private installs(order: Order): First | undefined {
    const { id, want, pin, access, show, first } = order;
    if (want === 'install') return pin && access ? { id, pin, access, ...(show ? { show } : {}) } : undefined;
    const install = first && { ...order, id: first.id };
    return install && !this.isOver(install) && !this.deps.rows.met(install) ? first : undefined;
  }

  /** The yes of the person whose PC this is now: given to somebody else meanwhile, it asks anew. */
  private saidYes(order: Order): boolean {
    const by = this.agreed.get(markOf(order));
    return by !== undefined && by === this.self()?.side.user.ref;
  }

  private verdict({ order, passer }: Pick<HeldOrder, 'order' | 'passer'>): Verdict {
    const here = this.self();
    const verdict: Verdict = here ? decide(order, passer, { self: here.side, secure: this.deps.secure() }, here.numbers) : { do: 'wait' };
    return verdict.do === 'ask' && this.saidYes(order) ? { do: 'run', tell: false } : verdict;
  }

  /** What this PC does with the order as it lies here now; undefined: it is over, gone or another one by now. */
  private stands(held: HeldOrder): Verdict['do'] | undefined {
    const now = this.stopped ? undefined : this.deps.rows.one(held.key);
    return now && markOf(now.order) === markOf(held.order) && !this.isOver(now.order) ? this.verdict(now).do : undefined;
  }

  /** The open orders about one plugin, or about one bar. */
  private async about(orders: HeldOrder[]): Promise<void> {
    const { rows } = this.deps;
    const here = this.self();
    if (!here) return;
    const byKey = new Map(orders.map((held) => [held.key, held]));
    const inTurn = ranked(orders.map(({ key, order }) => ({ ...order, key })), here.side).map(({ key }) => byKey.get(key)!);
    for (const [index, held] of inTurn.entries()) {
      const { order } = held;
      if (this.isOver(order)) continue; // since this pass began: a no, or its own install with it
      const verdict = this.verdict(held);
      if (verdict.do === 'wait') continue; // it names somebody who is not known here yet; the lists say when they are
      if (verdict.do === 'end') { this.note(order, 'ended'); continue; }
      let outcome = await this.unasked(held, verdict.do === 'ask');
      if (this.isOver(order)) continue; // the person said no meanwhile
      if (!outcome && verdict.do === 'ask') { // said once for each order; it stands in Settings until the person answers
        if (rows.note(order)?.stage === 'asks') return;
        this.note(order, 'asks');
        this.deps.notify(askNotice(held, this.installs(order) !== undefined, this.reader()));
        return;
      }
      outcome ??= await this.carryOut(held);
      if (this.stopped || outcome.is === 'later') return;
      if (outcome.is === 'again') { this.again = true; return; }
      if (outcome.is === 'wait') continue;
      if (outcome.is === 'failed') { this.note(order, 'failed', outcome.why); continue; }
      if (outcome.is === 'ended') { this.note(order, 'ended', outcome.why); continue; }
      this.note(order, 'done', outcome.folder !== undefined && this.staysTheirs(order, outcome.folder) ? 'own' : undefined);
      for (const { order: wider } of inTurn.slice(index + 1)) if (!this.isOver(wider)) this.note(wider, 'ended');
      if (verdict.do === 'run' && verdict.tell && outcome.changed) this.deps.notify(doneNotice(held, outcome.changed, outcome.folder, this.reader()));
      return;
    }
  }

  private note(order: Order, stage: 'asks' | 'works' | 'done' | 'failed' | 'ended', why?: Why): void {
    const { rows, now } = this.deps;
    const before = rows.note(order);
    if (before?.stage === stage && before.why === why) return;
    rows.setNote(order, { stage, ...(why ? { why } : {}), at: now() });
    if (stage === 'done' || stage === 'ended') this.settleFirst(order, stage);
  }

  /** Whether an install for the company met what the person here had installed themselves: the CEOs read that, and no more of it. */
  private staysTheirs({ want, orderer, scope }: Order, folder: string): boolean {
    const me = this.self()?.side;
    return want === 'install' && me !== undefined && forCompany({ orderer, on: scope.on }, me) && !forCompany(this.deps.store.cameBy(folder), me);
  }

  /** What stands about how a plugin came here, once this order has brought it or found it here. */
  private cameWith(order: Order): (record: { came?: CameBy } | undefined) => CameBy | undefined {
    return (record) => { const here = this.self(); return here ? cameNow(order, record, here.side) : record?.came; };
  }

  /**
   * The install a pause or a resume stands on is settled with it: the next one must not bring back what was removed here since.
   * It is still a row of its own when only this one PC was told to pause.
   */
  private settleFirst({ first, orderer, plugin }: Order, stage: 'done' | 'ended'): void {
    const install = first && { id: first.id, orderer, plugin };
    if (install && !this.isOver(install)) this.deps.rows.setNote(install, { stage, at: this.deps.now() });
  }

  /** What needs neither doing nor a question: it is so already, whoever did it, or the order does not reach the plugin here. */
  private async unasked(held: HeldOrder, asks: boolean): Promise<Outcome | undefined> {
    const { order } = held;
    if (order.want === 'bar') return undefined;
    const { store, rows } = this.deps;
    const here = await this.folderOf(order.plugin);
    const stands = this.stands(held);
    if (stands !== 'ask' && stands !== 'run') return { is: 'again' };
    const so: Outcome = { is: 'done', changed: undefined };
    if (!here && store.aside(order.plugin)) return { is: 'failed', why: 'other' }; // it comes back by itself, so it is not gone
    if (!here) { // it was here while this order waited: the person here removed it since
      if (order.want === 'remove') return so;
      return this.installs(order) && !rows.met(order) ? undefined : { is: 'ended', why: 'absent' };
    }
    if (order.want === 'install') { // without a question the store does this part
      if (!asks || here.hash !== order.pin?.hash || store.taken(here.name)) return undefined;
      store.alsoOrdered(here.name, this.cameWith(order));
      return { ...so, folder: here.name };
    }
    this.settleFirst(order, 'ended'); // it is here, in whatever version: nothing may hold up a pause
    const me = this.self()?.side;
    if (!me) return { is: 'wait' };
    const came = store.cameBy(here.name);
    if (!reaches(order, came, me)) return { is: 'ended', ...(came && came.orderer !== me.user.ref ? {} : { why: 'own' }) };
    if (order.want === 'remove') return undefined;
    if (this.choice.isPaused(here.name) === (order.want === 'pause')) return so;
    // what the person here paused themselves stays paused until they, on any of their PCs, say otherwise
    return order.want === 'resume' && order.orderer !== me.user.ref && !rows.paused(here.name) ? { is: 'ended', why: 'own' } : undefined;
  }

  // ---- doing it ----

  private async carryOut(held: HeldOrder): Promise<Outcome> {
    const { order } = held;
    const wait = this.tries.get(noteKey(order));
    if (wait && this.deps.now() < wait.at) { this.retryAt(wait.at); return { is: 'later' }; }
    try { return await this.do(held); } catch (error) {
      this.going = undefined;
      const removed = this.deps.rows.met(order) && !await this.folderOf(order.plugin) && !this.deps.store.aside(order.plugin); // under the store's hands
      if (removed || error instanceof CountsNoMore || this.isOver(order)) return { is: 'again' }; // a no takes no other word in its place
      const why = whyOf(error);
      if (why === 'offline') { this.tryLater(order, (wait?.count ?? 0) + 1); return { is: 'later' }; }
      if (why === 'other') this.deps.log?.warn('an order for a plugin could not be carried out', { plugin: order.plugin, want: order.want, error: String(error) });
      return { is: 'failed', why };
    }
  }

  /** Throws unless the order still lies here, unchanged, and this PC still does it by itself. */
  private still(held: HeldOrder): void {
    if (this.stands(held) !== 'run') throw new CountsNoMore('This order no longer counts here.');
  }

  /** The same for the last time: what comes next is the folder itself. */
  private goes(held: HeldOrder): void {
    this.still(held);
    this.going = markOf(held.order);
  }

  private async do(held: HeldOrder): Promise<Outcome> {
    const { order } = held;
    const { rows, store } = this.deps;
    if (order.want === 'bar') return this.choice.setBar(order) ? { is: 'done', changed: undefined } : { is: 'ended' };
    const before = await this.folderOf(order.plugin);
    const installs = this.installs(order);
    if (installs && (order.want === 'install' || !before)) {
      const { pin, access } = installs;
      this.still(held); // before the note: it would take the place of a no
      this.note(order, 'works');
      const pause = (folder: string): void => { if (order.want === 'pause' && !this.choice.isPaused(folder)) this.choice.setPause(order, folder); };
      const cameWith = this.cameWith(order);
      const folder = await store.ordered(order.plugin, {
        ...pin, access, clicked: this.saidYes(order), still: () => this.goes(held), placed: pause,
        came: (record) => { // removed since, also when it came only meanwhile; or installed by the person here, and a pause does not meet their own
          if (record ? !before && order.want !== 'install' : before || rows.met(order)) throw new CountsNoMore('The plugin is not here as it was any more.');
          return cameWith(record);
        },
      });
      pause(folder);
      await this.choice.showOn(order, installs, folder, !before);
      return { is: 'done', changed: !before ? 'installed' : before.hash === pin.hash ? undefined : 'updated', folder };
    }
    const goes = (): void => {
      const me = this.self()?.side;
      if (before && me && !reaches(order, store.cameBy(before.name), me)) throw new CountsNoMore('It is the own plugin of the person here by now.');
      this.goes(held);
    };
    if (before && order.want === 'remove') { // not while the store has the folder in its hands
      await store.inTurn(order.plugin, () => this.deps.plugins.remove(before.name, goes));
      return { is: 'done', changed: 'removed' };
    }
    goes();
    if (!before) return order.want === 'remove' ? { is: 'done', changed: undefined } : { is: 'ended', why: 'absent' };
    return { is: 'done', changed: this.choice.setPause(order, before.name), folder: before.name };
  }

  // ---- the store cannot be reached ----

  private tryLater(order: Order, count: number): void {
    const at = this.deps.now() + Math.min(MAX_RETRY_MS, RETRY_MS * 2 ** (count - 1));
    this.tries.set(noteKey(order), { count, at });
    this.note(order, 'works', 'offline');
    this.retryAt(at);
  }

  /** The pass sets one timer when it is through (pass). */
  private retryAt(at: number): void { this.due = Math.min(this.due ?? at, at); }

  private reader(): Reader { return { me: this.self()?.side.user.ref, person: (ref) => this.deps.numbers()?.userOf(ref)?.name ?? 'Somebody' }; }

  // ---- how this PC is ----

  private async report(): Promise<void> {
    const { rows, store, plugins } = this.deps;
    const infos = await plugins.list();
    const hashes = new Map<string, string>();
    for (const { id, store: from } of infos) {
      const here = from && await store.folderOf(from.id);
      if (here?.name === id) hashes.set(id, here.hash);
    }
    const here = this.self(); // read last: it may be another person's PC by now
    if (!here || this.stopped) return;
    const { device, user } = here.side;
    // also an empty one: it tells a CEO that the Autark here knows orders
    const toCeo = !isCeo(user) || severalCeos(here.numbers);
    const choice = this.deps.choice();
    // also a phone nobody arranged: a plugin may be installed for other devices only
    const phones = here.numbers.devices().filter((one) => one.user === user.n && one.kind !== 'pc').flatMap(({ key }) => this.deps.deviceId(key) ?? []);
    const bars = [...new Set([OWN_BAR, ...phones, ...Object.keys(choice?.bars ?? {})])].flatMap((id) => {
      const key = id === OWN_BAR ? device.key : this.deps.deviceKey(id);
      const bar = { off: barOff(choice, id), order: choice?.bars?.[id]?.order ?? [] };
      return key !== undefined && (bar.off.length || bar.order.length) ? [{ key, bar }] : [];
    });
    const reports = reportsOf({
      self: here.side, plugins: infos, hashes, bars, cameBy: (name) => store.cameBy(name), taken: (name) => store.taken(name),
      orders: rows.held().filter(({ order }) => concerns(order.scope, here.side)).map(({ order }) => ({ order, note: rows.note(order) })),
    });
    for (const side of ['own', 'company'] as const) {
      const key = reportKey(device.key, side);
      if (side === 'own' || toCeo || rows.report(key)) rows.setReport(key, reports[side], this.deps.now(), 'here');
    }
  }
}
