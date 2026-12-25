// Does on this PC what the orders for it say, whenever they reach it: an order made while this PC was off is simply one more
// row to look at. One pass goes through all of them, one after the other, and starts again when something changed meanwhile:
// an order, a user or a device, the mode, a pause, a plugin.
// - Each order is done once, by its id. What the person here changes afterwards stays, until somebody orders anew.
// - Of several about one plugin the closest one counts (rules.ts, `ranked`); once it is done, the wider ones that waited with
//   it no longer count here. One that failed leaves the place to the next.
// - Whether an order counts is asked again after every wait, for an install right before the folder gets its place.
// - Somebody else's order is said to the person here, whether it was done or waits for their yes: plain words, no agent wakes.
// Afterwards this PC writes down how it is (report.ts), for the person's other PCs and for the CEOs'.
// Owns: this order of things, the retries and the notices. Never: who may order what (rules.ts), a download or a folder
// (store/service.ts, service.ts), or a yes: that is a click in this PC's own window (rpc/handlers).

import { createHash } from 'node:crypto';
import { WorkforceError } from '../../../shared/errors.ts';
import { barOff, OWN_BAR, setBar, shownAlso, shownOnAll, showsOn, type PluginChoice, type PluginPatch } from '../../../shared/model/plugins.ts';
import type { Bus } from '../../bus.ts';
import { isCeo, severalCeos } from '../../company/rules.ts';
import type { Logger, NotificationInput } from '../../contracts.ts';
import type { Numbers } from '../../numbers/types.ts';
import { readableName } from '../folder.ts';
import type { Plugins } from '../service.ts';
import { nameOf } from '../store/list.ts';
import { NotAsOrdered } from '../store/ordered.ts';
import type { PluginStore } from '../store/service.ts';
import { barIn, orderKey, ORDERS, orderState, reportKey, type First, type Order, type Why } from './order.ts';
import { reportsOf } from './report.ts';
import { cameNow, concerns, decide, ranked, reaches, type Side, type Verdict } from './rules.ts';
import type { HeldOrder, OrderRows, RowChange } from './store.ts';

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
  store: Pick<PluginStore, 'ordered' | 'cameBy' | 'folderOf' | 'taken'>;
  plugins: Pick<Plugins, 'list' | 'remove'>;
  choice(): PluginChoice | undefined;
  choose(patch: PluginPatch): void;
  /** A linked device's row here and its public key, either way round. */
  deviceId(key: string): string | undefined;
  deviceKey(id: string): string | undefined;
  notify(notice: Pick<NotificationInput, 'kind' | 'title' | 'body' | 'route' | 'tag'>): void;
  now(): number;
  log?: Pick<Logger, 'warn'>;
}

/** An order stopped counting while it was being done. */
class CountsNoMore extends Error {}
/** What doing an order changed here; undefined: it was so already. */
type Changed = 'installed' | 'updated' | 'paused' | 'resumed' | 'removed' | undefined;
/** `again`: it stopped counting meanwhile, so all is looked at anew. `later`: the store cannot be reached. `wait`: what it names is not here yet. */
type Outcome = { is: 'done'; changed: Changed; folder?: string } | { is: 'again' | 'later' | 'wait' } | { is: 'ended'; why?: Why } | { is: 'failed'; why: Why };

/** An order that waits for a yes, and the mark a yes to exactly it names. `installs`: what that yes puts on this PC. */
export interface Waiting { order: Order; passer?: string; mark: string; installs?: First }

/** An order as somebody was shown it: the same name with another version or another access has another mark. */
const markOf = (order: Order): string => createHash('sha256').update(JSON.stringify([orderKey(order), orderState(order)])).digest('hex');

export class OrderWorker {
  private readonly deps: OrderWorkerDeps;
  private readonly offs: Array<() => void> = [];
  /** Orders the store could not be reached for: how often, and when the next try is. */
  private readonly tries = new Map<string, { count: number; at: number }>();
  /** Whose yes the orders have that were asked about here, by their marks. A restart forgets it, and the question stands in Settings again. */
  private readonly agreed = new Map<string, string>();
  /** The next try of any of them. */
  private due?: number;
  private running?: Promise<void>;
  private again = false;
  private timer?: NodeJS.Timeout;
  private retry?: NodeJS.Timeout;
  private stopped = false;

  constructor(deps: OrderWorkerDeps) { this.deps = deps; }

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

  // ---- the yes ----

  /** The orders that wait for a yes here. */
  waiting(): Waiting[] {
    const here = this.self();
    if (!here) return [];
    return this.deps.rows.held().filter(({ order }) => concerns(order.scope, here.side) && this.deps.rows.note(order.id)?.stage === 'asks')
      .map(({ order, passer }) => ({ order, passer, mark: markOf(order), installs: this.installs(order) }));
  }

  /** What the person here clicked, for exactly the order they were shown. False: that one waits no more. */
  answer(mark: string, yes: boolean): boolean {
    const me = this.self()?.side.user.ref;
    const one = this.waiting().find((waits) => waits.mark === mark);
    if (!one || me === undefined || this.stopped) return false;
    if (yes) this.agreed.set(mark, me); else this.note(one.order, 'ended', 'no');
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
    this.keepPauses();
    const open = new Map<string, HeldOrder[]>();
    for (const held of rows.held()) {
      if (!concerns(held.order.scope, here.side) || this.isOver(held.order)) continue;
      const { plugin } = held.order;
      open.set(plugin, [...(open.get(plugin) ?? []), held]);
    }
    const now = [...open.values()].flat().map(({ order }) => order);
    const ids = new Set(now.map(({ id }) => id));
    const marks = new Set(now.map(markOf));
    for (const id of [...this.tries.keys()]) if (!ids.has(id)) this.tries.delete(id);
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

  private isOver({ id }: Order): boolean { return this.isSettled(id) || this.deps.rows.note(id)?.stage === 'failed'; }

  private isSettled(id: string): boolean {
    const stage = this.deps.rows.note(id)?.stage;
    return stage === 'done' || stage === 'ended';
  }

  /** What this order still has to install here: its own, or the one its pause or resume stands on, when this PC never came to it. */
  private installs({ id, want, pin, access, show, first }: Order): First | undefined {
    if (want === 'install') return pin && access ? { id, pin, access, ...(show ? { show } : {}) } : undefined;
    return first && !this.isSettled(first.id) ? first : undefined;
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

  /** The open orders about one plugin, or about one bar. */
  private async about(orders: HeldOrder[]): Promise<void> {
    const here = this.self();
    if (!here) return;
    const byKey = new Map(orders.map((held) => [held.key, held]));
    const inTurn = ranked(orders.map(({ key, order }) => ({ ...order, key })), here.side).map(({ key }) => byKey.get(key)!);
    for (const [index, held] of inTurn.entries()) {
      const { order } = held;
      const verdict = this.verdict(held);
      if (verdict.do === 'wait') continue; // it names somebody who is not known here yet; the lists say when they are
      if (verdict.do === 'end') { this.note(order, 'ended'); continue; }
      let outcome = await this.unasked(order, verdict.do === 'ask');
      if (!outcome && verdict.do === 'ask') { this.ask(held); return; }
      outcome ??= await this.carryOut(held);
      if (this.stopped || outcome.is === 'later') return;
      if (outcome.is === 'again') { this.again = true; return; }
      if (outcome.is === 'wait') continue;
      if (outcome.is === 'failed') { this.note(order, 'failed', outcome.why); continue; }
      if (outcome.is === 'ended') { this.note(order, 'ended', outcome.why); continue; }
      this.note(order, 'done');
      for (const { order: wider } of inTurn.slice(index + 1)) this.note(wider, 'ended');
      if (verdict.do === 'run' && verdict.tell && outcome.changed) this.tell(held, outcome.changed, outcome.folder);
      return;
    }
  }

  private note(order: Order, stage: 'asks' | 'works' | 'done' | 'failed' | 'ended', why?: Why): void {
    const { rows, now } = this.deps;
    const before = rows.note(order.id);
    if (before?.stage === stage && before.why === why) return;
    rows.setNote(order.id, { stage, ...(why ? { why } : {}), at: now() });
    if (stage === 'done' || stage === 'ended') this.settleFirst(order, stage);
  }

  /** The install a pause or a resume stands on is settled with it: the next one must not bring back what was removed here since. */
  private settleFirst({ first }: Order, stage: 'done' | 'ended'): void {
    if (first && !this.isSettled(first.id)) this.deps.rows.setNote(first.id, { stage, at: this.deps.now() });
  }

  /** What needs neither doing nor a question: it is so already, whoever did it, or the order does not reach the plugin here. */
  private async unasked(order: Order, asks: boolean): Promise<Outcome | undefined> {
    if (order.want === 'bar') return undefined;
    const { store, rows } = this.deps;
    const here = await store.folderOf(order.plugin);
    const so: Outcome = { is: 'done', changed: undefined };
    // without a question the store does this part: it also keeps by whose order the plugin is here
    if (order.want === 'install') return asks && here && here.hash === order.pin?.hash && !store.taken(here.name) ? so : undefined;
    if (!here) return order.want === 'remove' ? so : this.installs(order) ? undefined : { is: 'ended', why: 'absent' };
    this.settleFirst(order, 'ended'); // it is here, in whatever version: nothing may hold up a pause
    const me = this.self()?.side;
    if (!me) return { is: 'wait' };
    const came = store.cameBy(here.name);
    if (!reaches(order, came, me)) return { is: 'ended', ...(came && came.orderer !== me.user.ref ? {} : { why: 'own' }) };
    if (order.want === 'remove') return undefined;
    if (this.isPaused(here.name) === (order.want === 'pause')) return so;
    // what the person here paused themselves stays paused until they, on any of their PCs, say otherwise
    return order.want === 'resume' && order.orderer !== me.user.ref && !rows.paused(here.name) ? { is: 'ended', why: 'own' } : undefined;
  }

  // ---- doing it ----

  private async carryOut(held: HeldOrder): Promise<Outcome> {
    const { order } = held;
    const wait = this.tries.get(order.id);
    if (wait && this.deps.now() < wait.at) { this.retryAt(wait.at); return { is: 'later' }; }
    try { return await this.do(held); } catch (error) {
      if (error instanceof CountsNoMore) return { is: 'again' };
      const why = whyOf(error);
      if (why === 'offline') { this.tryLater(order, (wait?.count ?? 0) + 1); return { is: 'later' }; }
      if (why === 'other') this.deps.log?.warn('an order for a plugin could not be carried out', { plugin: order.plugin, want: order.want, error: String(error) });
      return { is: 'failed', why };
    }
  }

  /** Throws unless the order still lies here, unchanged, and this PC still does it by itself. */
  private still(held: HeldOrder): void {
    const now = this.stopped ? undefined : this.deps.rows.one(held.key);
    if (now?.order.id !== held.order.id || this.verdict(now).do !== 'run') throw new CountsNoMore('This order no longer counts here.');
  }

  private async do(held: HeldOrder): Promise<Outcome> {
    const { order } = held;
    const { store } = this.deps;
    if (order.want === 'bar') return this.setBar(order);
    const before = await store.folderOf(order.plugin);
    const installs = this.installs(order);
    if (installs && (order.want === 'install' || !before)) {
      const { pin, access } = installs;
      this.note(order, 'works');
      const pause = (folder: string): void => { if (order.want === 'pause' && !this.isPaused(folder)) this.setPause(order, folder); };
      const folder = await store.ordered(order.plugin, {
        ...pin, access, clicked: this.saidYes(order), still: () => this.still(held), placed: pause,
        came: (record) => { const here = this.self(); return here ? cameNow(order, record, here.side) : record?.came; },
      });
      pause(folder);
      await this.showOn(order, installs, folder, !before);
      return { is: 'done', changed: !before ? 'installed' : before.hash === pin.hash ? undefined : 'updated', folder };
    }
    if (!before) return order.want === 'remove' ? { is: 'done', changed: undefined } : { is: 'ended', why: 'absent' };
    this.still(held);
    if (order.want === 'remove') {
      await this.deps.plugins.remove(before.name);
      return { is: 'done', changed: 'removed' };
    }
    return this.setPause(order, before.name);
  }

  /**
   * The devices the person chose, as far as they look through this PC and can show it, or all of theirs (as in desk.ts, show).
   * Whoever else ordered it has no say in that.
   */
  private async showOn({ orderer, scope }: Order, { show }: First, folder: string, fresh: boolean): Promise<void> {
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

  private isPaused(folder: string): boolean { return this.deps.choice()?.paused.includes(folder) === true; }

  /**
   * A pause that somebody else ordered is noted, because only such a one ends by their order again: what the person here
   * paused themselves stays paused until they, on any of their PCs, say otherwise.
   */
  private setPause(order: Order, folder: string): Outcome {
    const { rows } = this.deps;
    const paused = this.deps.choice()?.paused ?? [];
    if (order.want === 'pause') {
      if (order.orderer !== this.self()?.side.user.ref) rows.setPaused(folder, order.id, this.deps.now());
      this.deps.choose({ paused: [...paused, folder] });
      return { is: 'done', changed: 'paused', folder };
    }
    this.deps.choose({ paused: paused.filter((name) => name !== folder) });
    rows.dropPaused(folder);
    return { is: 'done', changed: 'resumed', folder };
  }

  /** Switched on again by hand, an ordered pause is over; paused by hand later, it is the person's own. */
  private keepPauses(): void {
    for (const folder of this.deps.rows.pausedFolders()) if (!this.isPaused(folder)) this.deps.rows.dropPaused(folder);
  }

  private setBar(order: Order): Outcome {
    const key = barIn(order.plugin);
    const device = key === undefined ? undefined : this.barKey(key);
    if (device === undefined || !order.bar) return { is: 'ended' }; // that device was never linked to this PC, so it shows nothing of it
    this.deps.choose(setBar(this.deps.choice(), device, order.bar));
    return { is: 'done', changed: undefined };
  }

  // ---- the store cannot be reached ----

  private tryLater(order: Order, count: number): void {
    const at = this.deps.now() + Math.min(MAX_RETRY_MS, RETRY_MS * 2 ** (count - 1));
    this.tries.set(order.id, { count, at });
    this.note(order, 'works', 'offline');
    this.retryAt(at);
  }

  /** The pass sets one timer when it is through (pass). */
  private retryAt(at: number): void { this.due = Math.min(this.due ?? at, at); }

  // ---- what the person here reads ----

  private nameOf(ref: string): string { return this.deps.numbers()?.userOf(ref)?.name ?? 'Somebody'; }

  private byWhom({ order, passer }: HeldOrder): string {
    const me = this.self()?.side.user.ref;
    const over = passer !== undefined && passer !== order.orderer && passer !== me ? ` It came over a PC of ${this.nameOf(passer)}.` : '';
    const where = order.scope.on === 'company' ? 'for the whole company' : order.scope.on === 'user' ? 'for all your PCs' : 'for this PC';
    return `${this.nameOf(order.orderer)} ordered this ${where}.${over}`;
  }

  private tell(held: HeldOrder, changed: NonNullable<Changed>, folder: string | undefined): void {
    const { order } = held;
    const name = readableName(nameOf(order.plugin)); // never the author's own title: nobody here chose this plugin
    const now: Record<NonNullable<Changed>, string> = {
      installed: `“${name}” was installed on this PC`, updated: `“${name}” was updated on this PC`, paused: `“${name}” was paused on this PC`,
      resumed: `“${name}” runs again on this PC`, removed: `“${name}” was removed from this PC`,
    };
    const then: Record<NonNullable<Changed>, string> = {
      installed: `${this.access(order)} ${order.want === 'pause' ? 'It is paused; you can switch it on' : 'You can pause'} or remove it in Settings, Plugins.`, updated: `${this.access(order)} You can pause or remove it in Settings, Plugins.`,
      paused: 'You can switch it on again in Settings, Plugins.', resumed: 'You can pause or remove it in Settings, Plugins.', removed: 'It is in the Recycle Bin.',
    };
    this.deps.notify({
      kind: 'todo', title: now[changed], body: `${this.byWhom(held)} ${then[changed]}`,
      route: changed === 'removed' || folder === undefined ? '#/settings/plugins' : `#/settings/plugins/${encodeURIComponent(folder)}`, tag: `plugin-order:${order.id}`,
    });
  }

  private access(order: Order): string {
    const { access } = order.first ?? order;
    if (access?.program) return 'It has a program of its own that can do everything on this PC that you can.';
    return access?.internet ? 'Its dashboard can read what is in Autark and uses the internet.' : 'Its dashboard can read what is in Autark.';
  }

  /** Once for each order; it stands in Settings until the person answers. */
  private ask(held: HeldOrder): void {
    const { order } = held;
    if (this.deps.rows.note(order.id)?.stage === 'asks') return;
    this.note(order, 'asks');
    const name = readableName(nameOf(order.plugin));
    const wants = { install: `install “${name}”`, pause: `pause “${name}”`, resume: `switch “${name}” on again`, remove: `remove “${name}”`, bar: '' };
    this.deps.notify({
      kind: 'todo', title: `May Autark ${wants[this.installs(order) ? 'install' : order.want]} on this PC?`,
      body: `${this.byWhom(held)} In the store it is ${order.plugin}. Nothing happens before your yes in Settings, Plugins.`,
      route: '#/settings/plugins', tag: `plugin-order:${order.id}`,
    });
  }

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
      orders: rows.held().filter(({ order }) => concerns(order.scope, here.side)).map(({ order }) => ({ order, note: rows.note(order.id) })),
    });
    for (const side of ['own', 'company'] as const) {
      const key = reportKey(device.key, side);
      if (side === 'own' || toCeo || rows.report(key)) rows.setReport(key, reports[side], this.deps.now(), 'here');
    }
  }
}

/** Why it was not done, in the words a report has. What another PC reads says no more than that; this one's log has the rest. */
function whyOf(error: unknown): Why {
  if (error instanceof NotAsOrdered) return error.why;
  if (!(error instanceof WorkforceError)) return 'other';
  switch (error.code) {
    case 'rate_limited': case 'unavailable': case 'timeout': return 'offline';
    case 'forbidden': return 'out';
    case 'not_found': return 'gone';
    case 'internal': return (error.cause as NodeJS.ErrnoException | undefined)?.code === 'ENOSPC' ? 'space' : 'other';
    default: return 'other';
  }
}
