// Puts the plugins together with the rest of Autark: the folders and their pages early (compose/services.ts), their own code
// once the open interface is there to answer it (compose/network.ts), and whatever uses what the code offers.
// Owns: this wiring and its order. Never: how a plugin is read, run or judged.

import { randomBytes } from 'node:crypto';
import path from 'node:path';
import '../../shared/api/methods-plugin-devices.ts';
import { pluginLink, withoutPlugin, type PluginPatch } from '../../shared/model/plugins.ts';
import type { SettingsPatch } from '../../shared/model/system.ts';
import type { NotificationInput, RuntimeServices } from '../contracts.ts';
import '../contracts/plugins.ts';
import { DevicesRepo } from '../devices/repo.ts';
import { sendSignal } from '../library/hub.ts';
import { OwnEvents } from '../rpc/own-events.ts';
import type { RpcServer } from '../rpc/server.ts';
import { modeOf } from '../security/policy.ts';
import { KvRepo } from '../store/kv.ts';
import type { Supervisor } from '../system/supervisor.ts';
import { PluginRunner } from './code.ts';
import { pluginProgram } from './host/process.ts';
import { OrderDesk } from './orders/desk.ts';
import { onOrderRows, OrderRows } from './orders/store.ts';
import { OrderWorker } from './orders/worker.ts';
import { followPluginProviders } from './provider-login.ts';
import { afterRemove } from './removed.ts';
import { Plugins } from './service.ts';
import { PluginSettingsStore } from './settings.ts';
import { nameOf } from './store/list.ts';
import { PluginStore } from './store/service.ts';
import { PluginTools } from './tools.ts';

/** The runner of each store's plugins, once startPluginCode has made it. */
const runners = new WeakMap<PluginStore, PluginRunner>();

/** The store switched a plugin off. A to-do's kind: it always arrives, and waits for the morning in quiet hours, as one with a tag of its own would not. */
export const offNotice = ({ id, title, body }: { id: string; title: string; body: string }): NotificationInput =>
  ({ kind: 'todo', title, body, route: pluginLink(id) });

/** No device report can say that a key is unused: even a different plugin may use it on a PC we cannot see.
 * And an order for all PCs includes the next one. Without a store record use the folder names settle() can give it. */
function otherPcs(s: RuntimeServices, id: string, storeId?: string): boolean {
  try {
    if (s.devices.list().some(({ kind, self, status }) => kind === 'pc' && !self && status !== 'revoked' && status !== 'pairing')) return true;
    const numbers = s.numbers;
    const me = numbers?.self();
    if (me && numbers?.devices().some((d) => d.kind === 'pc' && d.user === me.user && d.n !== me.device && d.removedAt === undefined && d.key !== '')) return true;
    const ref = me && numbers?.user(me.user)?.ref;
    return new OrderRows(s.db).held().some(({ order: { scope, plugin, want, first } }) => {
      if (scope.on === 'device' || (scope.on === 'user' && ref && scope.ref !== ref) || (want !== 'install' && !first)) return false;
      if (storeId) return storeId === plugin;
      const name = nameOf(plugin);
      return name === id || (id.startsWith(name + '-') && /^\d+$/.test(id.slice(name.length + 1)));
    });
  } catch { return true; }
}

/** <data>/plugins: one folder each, read where it lies, and the store some of them come from. Stop step 'plugins'. */
export function createPlugins(s: RuntimeServices): Plugins {
  const forgetChoice = (id: string): void => {
    const patch = withoutPlugin(s.settings.get().plugins, id);
    if (patch) s.settings.update({ plugins: patch } as unknown as SettingsPatch); // a null in it is no value of the setting
  };
  const trash = () => s.host.trash?.bind(s.host);
  const store: PluginStore = new PluginStore({
    dataDir: s.paths.data, kv: new KvRepo(s.db), now: () => s.clock.now(), plugins: () => plugins, code: () => runners.get(store),
    trusts: () => modeOf(s.security) === 'trust', trash, forgetChoice, signal: (row) => sendSignal(s, row), log: s.log,
    listed: () => s.bus.emit('plugins.devices', {}), // what is behind on other devices is behind that list
    tell: (notice) => s.notifications?.notify(offNotice(notice)),
  });
  const settings = new PluginSettingsStore({
    kv: new KvRepo(s.db), get secrets() { return s.secrets; }, clock: s.clock, log: s.log, plugin: (id) => plugins.asks(id), here: () => plugins.notGone(),
    elsewhere: (id, storeId) => otherPcs(s, id, storeId), restart: (id) => runners.get(store)?.restart(id), updated: () => plugins.touched(),
  });
  s.pluginSettings = settings;
  const plugins: Plugins = new Plugins({
    dataDir: s.paths.data, root: s.rootWatcher, bus: s.bus, log: s.log, paused: () => s.settings.get().plugins?.paused ?? [],
    webHeld: () => modeOf(s.security) !== 'trust', trash, forgetChoice, store, afterRemove: afterRemove(s.db, s.paths),
    settings: () => (s.secrets ? settings : undefined), // the catalog of keys is made after the plugins (compose/services.ts)
  });
  store.start(); // first: it ends what a crash cut off, before anyone reads a folder
  s.pluginStore = store;
  plugins.start();
  return plugins;
}

/** Their own code. stop() is the step 'plugin code': it waits until every process of theirs is gone. */
export function startPluginCode(s: RuntimeServices, by: { supervisor: Supervisor; rpc: Pick<RpcServer, 'attach'> }): { stop(): Promise<void> } | undefined {
  const { plugins, pluginSettings } = s;
  if (!plugins) return undefined;
  const code = new PluginRunner({
    dataDir: s.paths.data, logDir: path.join(s.paths.logs, 'plugins'), bus: s.bus, kv: new KvRepo(s.db), now: () => s.clock.now(), log: s.log,
    supervisor: by.supervisor, attach: by.rpc.attach.bind(by.rpc), own: () => new OwnEvents(() => s),
    trusts: () => modeOf(s.security) === 'trust', paused: () => s.settings.get().plugins?.paused ?? [],
    title: (id) => plugins.title(id), changed: () => plugins.changed(), taken: (id) => s.pluginStore?.taken(id) === true,
    settings: pluginSettings,
  });
  if (s.pluginStore) runners.set(s.pluginStore, code);
  if (pluginProgram() !== undefined) s.pluginCode = code;
  const tools = new PluginTools(code, s.tools, (message, details) => s.log.warn(message, details));
  plugins.follow(code, tools);
  const endLogins = followPluginProviders(s, code);
  const endSettings = pluginSettings?.follow();
  void code.start().catch((error: unknown) => s.log.warn('the plugins\' code could not be started', { error: String(error) }));
  const orders = s.pluginStore && ordersFor(s, plugins, s.pluginStore); // now, so that what one installs or removes meets the runner
  orders?.start();
  return { stop: () => { orders?.stop(); endLogins(); endSettings?.(); return code.stop(); } };
}

/** Carries out here what another PC ordered, and is where the person here orders for their other devices (s.pluginOrders). */
function ordersFor(s: RuntimeServices, plugins: Plugins, store: PluginStore): Pick<OrderWorker, 'start' | 'stop'> {
  const devices = new DevicesRepo(s.db);
  const shared = {
    rows: new OrderRows(s.db), listen: (listener: Parameters<typeof onOrderRows>[1]) => onOrderRows(s.db, listener), numbers: () => s.numbers, now: () => s.clock.now(),
    store, plugins, choice: () => s.settings.get().plugins,
    choose: (patch: PluginPatch) => { s.settings.update({ plugins: patch } as unknown as SettingsPatch); },
    deviceId: (key: string) => devices.list().find(({ publicKey }) => publicKey === key)?.id,
  };
  const worker = new OrderWorker({
    ...shared, bus: s.bus, log: s.log, secure: () => modeOf(s.security) !== 'trust', deviceKey: (id) => devices.get(id)?.publicKey,
    notify: (notice) => s.notifications?.notify(notice),
  });
  const desk = new OrderDesk({
    ...shared, worker, notify: (notice) => s.notifications?.notify(notice), online: (id) => s.devices?.online(id) === true, changed: () => s.bus.emit('plugins.devices', {}), newId: () => randomBytes(8).toString('hex'),
  });
  s.pluginOrders = desk;
  return { start: () => { desk.start(); worker.start(); }, stop: () => { worker.stop(); desk.stop(); } };
}
