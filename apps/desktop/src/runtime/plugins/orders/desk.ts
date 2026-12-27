// Where the person here, or one of their agents, says what other devices do with a plugin, and reads how far that is. It turns
// "all of mine", "the whole company" or a list of devices into orders (order.ts), and what lies here of orders and reports
// into one list.
// - What is meant for this PC too happens here at once and in the same step: whoever clicked is not asked a second time. The
//   worker then finds it done.
// - The newest word counts, also at a PC that was off: an order for more of a person's PCs takes back their own narrower ones
//   about the same plugin, which would count before it there (rules.ts, `ranked`).
// - A pause takes the row of the install it is about, so it carries that install on: a PC that was off meanwhile still gets the
//   plugin, paused. A narrower row that carries one stays for the same reason and says what the wide one says.
// - A phone or a browser holds no plugin. Chosen, it means the PC it looks through, and that the dashboard shows on it.
// - Other people's PCs and the whole company are a CEO's own click, never an agent's.
// Owns: who can be meant, placing and taking back, and the list. Never: who may call (rpc/handlers/plugin-devices.ts), what a PC
// does with an order (rules.ts, worker.ts), or a download (store/service.ts).

import type { PluginDevice, PluginDeviceList, PluginOrderStage, PluginTargets, PluginWant } from '../../../shared/api/methods-plugin-devices.ts';
import type { StoreDone, StoreLook, StoreOrdered } from '../../../shared/api/methods-plugin-store.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { needsTick } from '../../../shared/model/plugin-access.ts';
import { barOff, OWN_BAR, setBar, shownAlso, shownOnAll, showsOn, type PluginChoice, type PluginPatch } from '../../../shared/model/plugins.ts';
import { isCeo } from '../../company/rules.ts';
import type { DeviceEntry, Numbers, UserEntry } from '../../numbers/types.ts';
import { readableName } from '../folder.ts';
import type { Plugins } from '../service.ts';
import { nameOf } from '../store/list.ts';
import type { PluginStore, StoreCaller } from '../store/service.ts';
import { removalNotice, type OrderNotice } from './notices.ts';
import { barIn, barOf, orderKey, orderState, readOrder, reportKey, type Bar, type First, type Order, type Report, type Scope } from './order.ts';
import { concerns, decide, ranked, type Side } from './rules.ts';
import type { HeldOrder, OrderRows, RowChange } from './store.ts';
import type { OrderWorker } from './worker.ts';

/** Rows of one sync round are one word to the windows. */
const GATHER_MS = 150;

export interface OrderDeskDeps {
  rows: OrderRows;
  listen(listener: (change: RowChange) => void): () => void;
  worker: Pick<OrderWorker, 'waiting' | 'answer'>;
  store: Pick<PluginStore, 'install' | 'forOthers' | 'folderOf' | 'newest'>;
  plugins: Pick<Plugins, 'list' | 'remove'>;
  numbers(): Numbers | undefined;
  choice(): PluginChoice | undefined;
  choose(patch: PluginPatch): void;
  /** A linked device's row here. */
  deviceId(key: string): string | undefined;
  /** By its row here. */
  online(id: string): boolean;
  /** Something in the list changed. */
  changed(): void;
  notify(notice: OrderNotice): void;
  newId(): string;
  now(): number;
}

/** Who orders: `click` is the person's own (security/rpc-guard.ts, isPersonClick), and only that reaches beyond their own devices. */
export interface Orderer { click: boolean }

type Aim = { scope: Scope; whose?: string };
/** Everything one word means: this PC, the PCs that get an order, and the devices the person named one by one. */
interface Aims { here: boolean; aims: Aim[]; show?: string[] }

const refuse = (message: string): never => { throw new WorkforceError('forbidden', message); };

export class OrderDesk {
  private readonly deps: OrderDeskDeps;
  private off?: () => void;
  private timer?: NodeJS.Timeout;

  constructor(deps: OrderDeskDeps) { this.deps = deps; }

  start(): void {
    this.off = this.deps.listen(() => {
      this.timer ??= setTimeout(() => { this.timer = undefined; this.deps.changed(); }, GATHER_MS);
      this.timer.unref?.();
    });
  }

  stop(): void { this.off?.(); clearTimeout(this.timer); }

  // ---- ordering ----

  /**
   * Installs from the store: without `on` here, and its dashboard then stands on the one device it was installed `from` (a key
   * of the bars; none for an agent, whose install shows on every device). With `on` where that says.
   */
  async install(id: string, caller: StoreCaller, said: { shown?: string; agreed?: boolean }, { on, from }: { on?: PluginTargets; from?: string }): Promise<StoreLook | StoreDone | StoreOrdered> {
    const { store } = this.deps;
    const fresh = await store.folderOf(id) === undefined;
    if (on === undefined) {
      const answer = await store.install(id, caller, said);
      if (answer.step === 'done' && fresh && from !== undefined) await this.show(answer.plugin, [from], true);
      return answer;
    }
    const orderer = { click: caller.person && caller.click };
    const { here } = this.aimsOf(on, orderer);
    // an agent that names other devices the second time gets the first answer again
    const answer = await store.forOthers(id, caller.person ? caller : { ...caller, key: `${caller.key} on ${wordOf(on)}` }, said, here);
    if (answer.step === 'look') return answer;
    const aims = this.aimsOf(on, orderer); // the lists may have changed during the download
    if (answer.plugin !== undefined) await this.show(answer.plugin, aims.show?.flatMap((key) => this.barKey(key) ?? []), fresh);
    this.place(aims.aims, id, 'install', { pin: answer.pin, access: answer.access }, aims.show);
    return { step: 'ordered', ...(answer.plugin === undefined ? {} : { plugin: answer.plugin }) };
  }

  /** Pauses, continues or removes: here at once when this PC is meant, elsewhere by an order. */
  async order(id: string, want: 'pause' | 'resume' | 'remove', on: PluginTargets, orderer: Orderer): Promise<void> {
    const { here, aims, show } = this.aimsOf(on, orderer);
    const numbers = this.deps.numbers();
    if (show?.some((key) => numbers?.deviceByKey(key)?.kind !== 'pc')) refuse('A phone or a browser only shows the dashboard of a plugin: untick it in the bar of that device instead.');
    const folder = here ? (await this.deps.store.folderOf(id))?.name : undefined;
    if (folder !== undefined) {
      if (want === 'remove') {
        const { kept } = await this.deps.plugins.remove(folder);
        if (kept.length) this.deps.notify(removalNotice(id, 'keys'));
      } else this.pause(folder, want === 'pause');
    }
    // what a CEO installed on their own PCs themselves, an order for the company leaves alone (rules.ts, `reaches`)
    const own: Aim[] = on === 'company' ? [{ scope: { on: 'user', ref: this.self().user.ref } }] : [];
    this.place([...aims, ...own], id, want);
  }

  /** The bar of one of the person's own devices. A phone's goes to all their PCs, because it may look through any of them. */
  bar(key: string, bar: Bar): void {
    const me = this.self();
    const device = this.deviceOf(key);
    if (device.user !== me.user.n) refuse('Only the person whose device it is sets its icon bar.');
    if (device.key === me.device.key) { this.deps.choose(setBar(this.deps.choice(), OWN_BAR, bar)); return; }
    const id = this.deps.deviceId(key);
    if (device.kind === 'pc') { this.place([{ scope: { on: 'device', key }, whose: me.user.ref }], barOf(key), 'bar', { bar }); return; }
    if (id !== undefined) this.deps.choose(setBar(this.deps.choice(), id, bar));
    this.place([{ scope: { on: 'user', ref: me.user.ref } }], barOf(key), 'bar', { bar });
  }

  /** Takes back an order of the person here. What was done by it stays. One that reaches other people's PCs is their own click too. */
  cancel(key: string, { click }: Orderer): void {
    const { user: me } = this.self();
    const held = this.deps.rows.one(key);
    if (!held || held.order.orderer !== me.ref) throw new WorkforceError('not_found', 'This order is not there any more.');
    const { scope, whose } = held.order;
    if (!click && (scope.on === 'company' || (scope.on === 'device' && whose !== me.ref))) refuse("What was ordered for other people's PCs only the CEO takes back, with their own click.");
    this.deps.rows.drop(key, 'here');
  }

  /** The yes or no of the person here to exactly the order that `mark` names. */
  answer(mark: string, yes: boolean, agreed: boolean): void {
    const one = this.deps.worker.waiting().find((waits) => waits.mark === mark);
    if (one?.installs && yes && needsTick(one.installs.access) && !agreed) throw new WorkforceError('conflict', 'Tick first what this plugin may do.');
    if (!one || !this.deps.worker.answer(mark, yes)) throw new WorkforceError('conflict', 'This order changed meanwhile or does not wait any more. Please look again.');
  }

  // ---- who is meant ----

  private self(): Side & { numbers: Numbers } {
    const numbers = this.deps.numbers();
    const me = numbers?.self();
    const device = me && numbers?.device(me.device);
    const user = me && numbers?.user(me.user);
    if (!numbers || !device || !user) throw new WorkforceError('conflict', 'This PC does not know its own place in the company yet. Please try again in a moment.');
    return { numbers, device, user };
  }

  private deviceOf(key: string): DeviceEntry {
    const device = key ? this.self().numbers.deviceByKey(key) : undefined;
    if (!device || device.removedAt !== undefined) throw new WorkforceError('not_found', 'This device is not linked any more. Please look at the list again.');
    return device;
  }

  /** How the settings here name the bar of a device; undefined: it never looked through this PC. */
  private barKey(key: string): string | undefined { return key === this.self().device.key ? OWN_BAR : this.deps.deviceId(key); }

  private aimsOf(on: PluginTargets, { click }: Orderer): Aims {
    const { numbers, device: own, user: me } = this.self();
    if (on === 'mine') return { here: true, aims: [{ scope: { on: 'user', ref: me.ref } }] };
    const wide = (): void => {
      if (!isCeo(me)) refuse('Only a CEO of the company installs, pauses or removes a plugin on the PCs of others.');
      if (!click) refuse("On other people's PCs only the CEO does this, with their own click in Autark's window or on their phone.");
    };
    if (on === 'company') { wide(); return { here: true, aims: [{ scope: { on: 'company' } }] }; }
    const aims: Aim[] = [];
    const show: string[] = [];
    let here = false;
    let beyond: string | undefined;
    for (const key of new Set(on)) {
      const device = this.deviceOf(key);
      const user = numbers.user(device.user);
      const mine = device.user === me.n;
      if (!mine) wide();
      if (mine) show.push(key);
      if (device.key === own.key) here = true;
      else if (device.kind === 'pc') {
        if (user?.kind !== 'human' || user.status !== 'active') throw new WorkforceError('not_found', `“${device.name}” belongs to nobody in the company now.`);
        aims.push({ scope: { on: 'device', key }, whose: user.ref });
      } else if (!mine) refuse(`“${device.name}” holds no plugins: choose the PC it looks through.`);
      else if (this.deps.deviceId(key) !== undefined) here = true;
      else beyond = device.name;
    }
    if (beyond !== undefined && !aims.some(({ whose }) => whose === me.ref)) throw new WorkforceError('conflict', `“${beyond}” looks through another PC of yours: choose that PC too.`);
    if (!here && !aims.length) throw new WorkforceError('conflict', 'Choose at least one device.');
    return { here, aims, ...(show.length ? { show } : {}) };
  }

  // ---- doing it ----

  private place(aims: readonly Aim[], plugin: string, want: Order['want'], more: Pick<Order, 'pin' | 'access' | 'bar'> = {}, show?: string[]): void {
    const { rows, now, newId } = this.deps;
    const { device, user: me } = this.self();
    const mine = rows.held().filter(({ order }) => order.orderer === me.ref && order.plugin === plugin);
    const goesOn = want === 'pause' || want === 'resume';
    const orders = aims.map(({ scope, whose }): Order => {
      const first = goesOn ? standsOn({ scope, whose, plugin, orderer: me.ref }, mine.map(({ order }) => order), me) : undefined;
      return {
        scope, plugin, orderer: me.ref, id: newId(), want, device: device.key, ...(whose === undefined ? {} : { whose }), ...more,
        ...(show && whose === me.ref ? { show } : {}), ...(first ? { first } : {}), // where a dashboard shows is its own person's matter
      };
    });
    // the other PC would leave it out without a word
    if (orders.some((order) => !readOrder(orderKey(order), orderState(order)))) throw new WorkforceError('bad_request', 'No other device could read this order: one of its names is not possible there.');
    const placed = new Set(orders.map(orderKey));
    for (const { key, order } of mine) {
      if (placed.has(key) || !aims.some(({ scope }) => isWider(scope, order, me))) continue;
      const first = goesOn ? installOf(order) : undefined;
      if (first) orders.push({ scope: order.scope, plugin, orderer: me.ref, id: newId(), want, device: device.key, ...(order.whose === undefined ? {} : { whose: order.whose }), first });
      else if (!goesOn || order.want !== 'remove') rows.drop(key, 'here'); // what is removed on one PC is not paused there
    }
    const at = Math.max(now(), ...mine.map((held) => held.at + 1)); // later than this person's earlier word, also when the clock here is behind
    for (const order of orders) rows.place(order, at);
  }

  private pause(folder: string, on: boolean): void {
    const paused = this.deps.choice()?.paused ?? [];
    if (paused.includes(folder) !== on) this.deps.choose({ paused: on ? [...paused, folder] : paused.filter((name) => name !== folder) });
  }

  /**
   * Without `bars` every device was chosen. A dashboard that none of the chosen devices can show, a phone's installed on a PC,
   * is limited to none of them: it would show nowhere.
   */
  private async show(folder: string, bars: string[] | undefined, fresh: boolean): Promise<void> {
    const devices = bars && (await this.deps.plugins.list()).find(({ id }) => id === folder)?.devices;
    const choice = this.deps.choice();
    const patch = bars ? shownAlso(choice, folder, bars.filter((bar) => showsOn(devices, this.kindAt(bar))), fresh) : shownOnAll(choice, folder);
    if (patch) this.deps.choose(patch);
  }

  /** What kind of device a bar here belongs to. */
  private kindAt(bar: string): DeviceEntry['kind'] {
    return bar === OWN_BAR ? 'pc' : this.self().numbers.devices().find(({ key }) => this.barKey(key) === bar)?.kind ?? 'phone';
  }

  // ---- the list ----

  /** `person`: the authors' own titles are in it; an agent gets none of their words. */
  list(person: boolean): PluginDeviceList {
    const me = this.self();
    const ceo = isCeo(me.user);
    const mine = this.deps.rows.held().filter(({ order }) => order.orderer === me.user.ref);
    const place = (device: DeviceEntry): number => (device.key === me.device.key ? 0 : device.user === me.user.n ? 1 : 2);
    const devices = me.numbers.devices()
      .filter((device) => device.key !== '' && device.removedAt === undefined && (device.user === me.user.n || (ceo && device.kind === 'pc')))
      .flatMap((device) => { const user = me.numbers.user(device.user); return user?.kind === 'human' && user.status === 'active' ? [{ device, user }] : []; })
      .sort((a, b) => place(a.device) - place(b.device) || a.user.n - b.user.n || a.device.n - b.device.n)
      .map((side) => this.device(side, me, mine, person));
    return { company: ceo, devices, asks: this.asks(me), orders: standing(mine, devices, me.numbers) };
  }

  private device(side: Side, me: Side & { numbers: Numbers }, orders: readonly HeldOrder[], person: boolean): PluginDevice {
    const { device, user } = side;
    const self = device.key === me.device.key;
    const own = user.n === me.user.n;
    const id = this.deps.deviceId(device.key);
    const report = device.kind === 'pc' ? this.deps.rows.report(reportKey(device.key, own ? 'own' : 'company')) : undefined;
    return {
      key: device.key, ...(id === undefined ? {} : { id }), n: device.n, name: device.name, kind: device.kind, ...(self ? { self } : {}),
      online: self || (id !== undefined && this.deps.online(id)), ...(own ? {} : { user: user.name }), install: self ? 'run' : installOn(side, me),
      knows: self || device.kind !== 'pc' || report !== undefined,
      plugins: (report?.plugins ?? []).map(({ order: _order, title, ...line }) => ({ ...line, ...(person && title ? { title } : {}), ...(this.isBehind(line) ? { newer: true as const } : {}) })),
      bars: this.barsAt(side, self, report, orders),
      orders: this.ordersAt(side, self, report, orders),
    };
  }

  private isBehind({ store, is, hash }: Report['plugins'][number]): boolean {
    const newest = store === undefined || is === 'absent' || hash === undefined ? undefined : this.deps.store.newest(store);
    return newest !== undefined && newest !== hash;
  }

  /** The bars that PC says it keeps, and over them what this person set for it and it has not done yet, as it will do it. */
  private barsAt(side: Side, self: boolean, report: Report | undefined, orders: readonly HeldOrder[]): PluginDevice['bars'] {
    if (self) return this.barsHere();
    const bars = new Map<string, PluginDevice['bars'][number]>(Object.entries(report?.bars ?? {}).map(([key, bar]) => [key, { key, ...bar }]));
    if (side.device.kind !== 'pc') return [];
    for (const { order: { id, plugin, scope, whose, bar } } of orders) {
      const key = barIn(plugin);
      if (key === undefined || !bar || report?.did?.includes(id) || !concerns(scope, side) || (scope.on === 'device' && whose !== side.user.ref)) continue;
      const named = new Set([...bar.off, ...bar.order]);
      const rest = (names: readonly string[] = []): string[] => names.filter((name) => !named.has(name)); // as setBar leaves them
      bars.set(key, { key, off: [...bar.off, ...rest(bars.get(key)?.off)], order: [...bar.order, ...rest(bars.get(key)?.order)], waits: true });
    }
    return [...bars.values()];
  }

  /** The bars this PC keeps, as they are now: its own report follows a moment later, and a tick would jump back until then. */
  private barsHere(): PluginDevice['bars'] {
    const { numbers, user } = this.self();
    const choice = this.deps.choice();
    return numbers.devices().filter((device) => device.key !== '' && device.user === user.n && device.removedAt === undefined).flatMap(({ key }) => {
      const id = this.barKey(key);
      if (id === undefined) return [];
      const bar = { off: barOff(choice, id), order: choice?.bars?.[id]?.order ?? [] };
      return bar.off.length || bar.order.length ? [{ key, ...bar }] : [];
    });
  }

  /**
   * Of each plugin the one order of this person that counts at that PC, and how far it says it is. A PC names one order for a
   * plugin: it went past an older one that ranks higher, and a newer one has not reached it yet.
   */
  private ordersAt(side: Side, self: boolean, report: Report | undefined, orders: readonly HeldOrder[]): PluginDevice['orders'] {
    const there = orders.map(({ order, at }) => ({ ...order, at }))
      .filter(({ scope, whose, want }) => want !== 'bar' && concerns(scope, side) && (scope.on !== 'device' || whose === side.user.ref));
    const byPlugin = Map.groupBy(ranked(there, side), ({ plugin }) => plugin);
    return [...byPlugin].map(([plugin, [top, ...wider]]) => {
      const line = report?.plugins.find(({ store }) => store === plugin);
      const saidOf = (order: Order) => (self ? this.deps.rows.note(order) : line?.order?.id === order.id ? line.order : undefined);
      const past = saidOf(top!);
      const next = past && (past.stage !== 'ended' || past.why) ? undefined
        : wider.find((one) => (past !== undefined || one.at >= top!.at) && (saidOf(one)?.stage ?? 'ended') !== 'ended');
      const counts = next ?? top!;
      const { want } = counts;
      const said = saidOf(counts);
      const hidden = said?.why === 'own' && side.user.ref !== this.self().user.ref; // theirs: a CEO is not told how it is there
      const now = !self && !hidden && said?.stage === 'done' && line && line.is !== LEFT[want as PluginWant] ? line.is : undefined;
      return { plugin, want: want as PluginWant, stage: said?.stage ?? 'waits', ...(said?.why ? { why: said.why } : {}), ...(now ? { now } : {}) };
    });
  }

  private asks({ numbers, user }: Side & { numbers: Numbers }): PluginDeviceList['asks'] {
    const who = (ref: string): string => numbers.userOf(ref)?.name ?? 'Somebody';
    return this.deps.worker.waiting().map(({ order, passer, mark, installs, agreed }) => ({
      mark, plugin: order.plugin, name: readableName(nameOf(order.plugin)), want: order.want as PluginWant, ...(installs ? { shown: installs.pin.hash } : {}),
      ask: installs !== undefined && needsTick(installs.access), by: who(order.orderer), ...(order.orderer === user.ref ? { own: true as const } : {}),
      ...(passer !== undefined && passer !== order.orderer && passer !== user.ref ? { over: who(passer) } : {}), on: wideness(order.scope),
      ...(agreed ? { agreed } : {}),
    }));
  }
}

const wideness = ({ on }: Scope): 'device' | 'mine' | 'company' => (on === 'user' ? 'mine' : on);
const wordOf = (on: PluginTargets): string => (typeof on === 'string' ? on : [...new Set(on)].sort().join(' '));

/** Whether an order for `scope` takes back this older one of the same person: it holds for the same PCs and more. */
const isWider = (scope: Scope, { scope: old, whose }: Pick<Order, 'scope' | 'whose'>, me: UserEntry): boolean => (scope.on === 'company' ? old.on !== 'company'
  : scope.on === 'user' && old.on === 'device' && whose === me.ref);

/** The install an order says itself, or the one it hands on. */
const installOf = ({ id, want, pin, access, show, first }: Order): First | undefined => (want === 'install' && pin && access
  ? { id, pin, access, ...(show ? { show } : {}) } : first);

/** The install a pause or a resume there is about: the nearest of the person's own orders that hold for that place has it. */
function standsOn(there: Pick<Order, 'scope' | 'whose' | 'plugin' | 'orderer'>, mine: readonly Order[], me: UserEntry): First | undefined {
  const near = mine.filter((order) => orderKey(order) === orderKey(there) || isWider(order.scope, there, me)).sort((a, b) => (isWider(a.scope, b, me) ? 1 : -1));
  for (const order of near) {
    if (order.want === 'remove') return undefined;
    const install = installOf(order);
    if (install) return install;
  }
  return undefined;
}

/** What an install by this person comes to there, by the very rule that PC asks. Not said how safe it is: then as in Secure mode. */
function installOn({ device, user }: Side, me: Side & { numbers: Numbers }): PluginDevice['install'] {
  if (device.kind !== 'pc') return 'no';
  const order: Order = { scope: { on: 'device', key: device.key }, plugin: '', orderer: me.user.ref, id: '', want: 'install', device: me.device.key, whose: user.ref };
  const verdict = decide(order, me.user.ref, { self: { device, user }, secure: device.security?.mode !== 'trust' }, me.numbers);
  return verdict.do === 'run' || verdict.do === 'ask' ? verdict.do : 'no';
}

/** How a plugin stands at a PC that did an order. */
const LEFT: Record<PluginWant, PluginDevice['plugins'][number]['is']> = { install: 'on', resume: 'on', pause: 'paused', remove: 'absent' };

const OPEN: readonly PluginOrderStage[] = ['waits', 'works', 'asks', 'failed'];
/** The person still has something to read or to do there: it is not done, or that PC says why it will not do it. */
const isOpen = ({ stage, why }: PluginDevice['orders'][number]): boolean => OPEN.includes(stage) || (stage === 'ended' && why !== undefined);

/**
 * What still counts. An order for several PCs stands until it is taken back, because a new PC follows it too, and a pause has
 * its Resume there. A removal, and what one PC was told, is through once every PC did it; one that failed stays to be read.
 */
function standing(orders: readonly HeldOrder[], devices: readonly PluginDevice[], numbers: Numbers): PluginDeviceList['orders'] {
  return orders.filter(({ order }) => barIn(order.plugin) === undefined).map(({ key, order, at }) => {
    const from = numbers.deviceByKey(order.device);
    const gone = !from || from.removedAt !== undefined || numbers.user(from.user)?.ref !== order.orderer;
    return {
      key, plugin: order.plugin, name: readableName(nameOf(order.plugin)), want: order.want as PluginWant, on: wideness(order.scope),
      ...(order.scope.on === 'device' ? { device: order.scope.key } : {}), at, ...(gone ? { gone: true as const } : {}),
    };
  }).filter(({ plugin, want, on, device }) => (on !== 'device' && want !== 'remove')
    || devices.some(({ key, orders: there }) => (device === undefined || device === key) && there.some((one) => one.plugin === plugin && one.want === want && isOpen(one))))
    .sort((a, b) => b.at - a.at);
}
