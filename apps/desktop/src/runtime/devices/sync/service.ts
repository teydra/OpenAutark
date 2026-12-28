// The sync between linked devices, put together once by the runtime's composition root (main.ts): each device keeps one
// change list and the others pull it (feed.ts, pull.ts) – `feed.pull` and `feed.changed` on the mesh, `feed.pull` by RPC for
// a phone or browser (rpc/handlers/receipts.ts). Beside it: the numbers lists (sync.lists), the wakes for agents that run
// elsewhere (on feed.changed), the pieces of files ('sync.file'), another PC's paths, live runs, the side pane's positions,
// and what an agent that runs here has had in a model call, for the ticks on the other PCs ('chat.had', had-ask.ts).
// firstPulled says when a PC that was off has what the person's other PCs changed meanwhile (accounts/monitor.ts waits for it).
// Owns: this wiring and that wait. Never: decides who may have what (access.ts) or logs content.

import type { Lap } from '../../system/laps.ts';
import { followPerson } from './plan-person.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { Numbers } from '../../numbers/types.ts';
import '../../contracts/numbers.ts'; // services.numbers (module augmentation)
import { ROOT_SIDE_TABS } from '../../root/layout.ts';
import { PATH_OPS } from '../../rpc/handlers/files-path.ts';
import type { PeerHandler } from '../rpc-peer.ts';
import { RemotePaths } from './paths.ts';
import { CEO_LINKS, EVERY_LINK, PROBE_MS, type LinkKind } from '../mesh.ts';
import type { MethodOptions } from '../mesh-methods.ts';
import { pingLink } from '../link-quality.ts'; // Fest 22.11.2026 G: a PC link's round trip and clock offset
import { announcePane } from './tabs.ts';
import { CANCEL_METHOD, LiveSync, bindLiveSync } from './live.ts';
import { FOLLOW_METHOD } from './live-wire.ts';
import { chatLiveOf } from '../../chat/live.ts';
import { cancelRunHere } from '../../rpc/handlers/org.ts';
import { UPDATE_METHOD, serveUpdate } from './update.ts';
import { WAKE_NEAR_METHOD, serveWake } from './wake-near.ts';
import { CHANGED_METHOD, DeviceSync, PULL_METHOD, running } from './pull.ts';
import { HAD_METHOD, serveHad } from './had-ask.ts';
import { startLane } from './lane.ts';
import { withFileTransfer } from './lane-activity.ts';
import { syncKinds } from './kinds/index.ts';
import { servePiece, type WatcherTap } from './kinds/files.ts';
import { FOLDER_METHOD, pulledFolders, serveFolders } from './kinds/folders.ts';
import { followLists, PLUGINS_METHOD, pulledPlugins, servePlugins } from './kinds/plugin-orders.ts';
import { WakeHandOver, WAKES_METHOD } from './wakes.ts';
import { LISTS_METHOD, receiveLists } from './lists.ts';
import { isCeoPc } from './home.ts';
import { DevicesRepo } from '../repo.ts';
import { settleAll } from '../../company/rows.ts';
import { errorText, unref } from '../basics.ts';
import { tellRemovals } from '../removals.ts';
import { sayRowsOnce } from './rows-said.ts';

export interface SyncInput {
  s: RuntimeServices;
  /** Where peer methods are registered (the mesh). */
  mesh: { register(method: string, handler: PeerHandler, kinds?: readonly LinkKind[], options?: MethodOptions): void; agreeFirst(agree: (from: string) => Promise<void>): void };
  /** The data folder watcher's tap, when it has one (live file changes; else the owners' events and each link-up's look). */
  tap?: WatcherTap;
  /** Synchronous startup only, never the background scans. */
  lap?: Lap;
}

export interface Sync { stop(): void; core?: DeviceSync }

const FIRST_PULL_MS = 10_000;

/** After a start: until each of the user's own PCs was asked once for what is new, at most `ms` (one may be off); at once without any. */
export function firstPulled(s: Pick<RuntimeServices, 'db'>, core: Pick<DeviceSync, 'onPulled'> | undefined, ms = FIRST_PULL_MS): Promise<void> {
  const waits = new Set(new DevicesRepo(s.db).list().filter((device) => !device.self && device.kind === 'pc' && isCeoPc(s.db, device.id)).map(({ id }) => id));
  if (!core || !waits.size) return Promise.resolve();
  return new Promise((resolve) => {
    const end = () => { clearTimeout(timer); off(); resolve(); };
    const off = core.onPulled((peer) => { if (waits.delete(peer) && !waits.size) end(); }, 'logins');
    const timer = setTimeout(end, ms);
    unref(timer);
  });
}

/** The change list and its peer methods; undefined while the numbers island is not wired. */
export function startCore(s: RuntimeServices, register: SyncInput['mesh']['register'], tap?: WatcherTap, lap?: Lap): { core: DeviceSync; wakes: WakeHandOver; stop(): void } | undefined {
  const numbers = s.numbers;
  if (!numbers) { s.log.warn('sync waits: the numbers island is not wired'); return undefined; }
  const core = new DeviceSync(s, numbers, syncKinds(s, numbers, { files: { tap } }));
  const wakes = new WakeHandOver(s, core);
  // One company: the lists reach every device, a member's too – each device row takes the relation its user has to mine.
  const plans = followPerson(core);
  const settle = () => {
    plans.look();
    try { settleAll(s.db, numbers); } catch (error) { s.log.warn('device relations not settled', { error: errorText(error) }); }
    try { adoptMembers(s, numbers); } catch (error) { s.log.warn('listed members not adopted', { error: errorText(error) }); }
  };
  core.onLists = settle;
  register(PULL_METHOD, (params, from) => core.serve(params, from), EVERY_LINK);
  register(CHANGED_METHOD, async (params, from) => core.notices.changed(params, from), EVERY_LINK);
  register(HAD_METHOD, async (params, from) => { await core.agree(from); return serveHad(s, params, from); }, ['ceo', 'coceo']); // another CEO's PC: only for chats they read
  register(LISTS_METHOD, async (params, from) => receiveLists(core, params, from), EVERY_LINK); // every device of the company (an employee's PC from before is placed there, switch.ts)
  register(WAKES_METHOD, (params, from) => wakes.receive(params, from), EVERY_LINK);
  register('sync.file', (params, from) => withFileTransfer(s, () => servePiece(s, params, from)), CEO_LINKS); // the pieces of data files, stored files, home projects and browser states (kinds/files.ts)
  if (s.paths) register(FOLDER_METHOD, (params, from) => serveFolders(core, params, from), ['ceo']);
  register(PLUGINS_METHOD, (params, from) => servePlugins(core, params, from), EVERY_LINK);
  lap?.('prepare');
  const offs = [plans.stop, core.attach(lap), wakes.attach(), core.onPulled((peer) => { wakes.resume(peer); if (s.paths) void pulledFolders(core, peer); void pulledPlugins(core, peer); })];
  running.set(s, core);
  offs.push(startLane(core));
  lap?.('wakes');
  offs.push(tellRemovals(s, numbers, core));
  offs.push(followLists(s, numbers, core));
  offs.push(sayRowsOnce(core));
  offs.push(s.bus.on('numbers.changed', ({ list, n }) => {
    settle(); // an entry that arrived or changed (a device's user, a user's role): the relations follow
    if (list !== 'devices') return;
    const device = numbers.device(n);
    if (device?.removedAt === undefined) return;
    for (const record of new DevicesRepo(s.db).list({ includeRevoked: true })) if (record.publicKey === device.key) core.offline(record.id);
  }));
  lap?.('lists');
  return { core, wakes, stop: () => { for (const off of offs) off(); running.delete(s); core.stop(); } };
}

export function startSync(input: SyncInput): Sync {
  const { s, mesh } = input;
  const sync = startCore(s, mesh.register.bind(mesh), input.tap, input.lap);
  const core = sync?.core;
  if (core) mesh.agreeFirst((from) => core.agree(from));
  const paths = new RemotePaths(s, core ? { item: (id) => core.itemOf('files', id), take: (item, from) => { const peer = core.peer(from); return peer ? core.apply([item], peer, false) : undefined; } } : undefined, PATH_OPS);
  mesh.register('files.path', async (params, from) => { if (isCeoPc(s.db, from)) await core?.agree(from); return paths.serve(params, from); }, EVERY_LINK); // other people's PCs get only what is shared with them (paths.ts)
  mesh.register(UPDATE_METHOD, (_params, from) => serveUpdate(s, from), ['ceo'], { floor: true }); // Update pressed on another own PC – also over an update-only link (floor.ts)
  mesh.register(WAKE_NEAR_METHOD, (params, from) => serveWake(s, params, from), ['ceo'], { floor: true }); // another own PC asks for a wake-up packet into this network
  const chatLive = chatLiveOf(s.bus);
  const live = chatLive ? new LiveSync(s, chatLive, (runId) => cancelRunHere(s, runId)) : undefined;
  if (live) {
    core?.notices.attachLive(live);
    if (core) mesh.register(FOLLOW_METHOD, (params, from) => core.notices.follow(params, from), ['ceo', 'coceo']); // another CEO's hears only of chats they read
    mesh.register(CANCEL_METHOD, (params, from) => live.cancel(params, from), ['ceo', 'coceo']); // another CEO's: only in a chat they read (live.ts)
    bindLiveSync(s, live);
  }
  const unwatch = s.rootWatcher?.register(ROOT_SIDE_TABS, () => announcePane(s)); // the phones, and the pane's units (kinds/tabs.ts)

  const online = new Set<string>();
  const measure = (peer: string) => { void pingLink(s.devices, peer, { timeoutMs: PROBE_MS }).catch(() => undefined); }; // one mesh ping at link-up (link-quality.ts)
  // What was announced last over the link before may be lost with it, and a pull may still wait there: over a new one this device catches up, though nobody was offline.
  const offLink = s.bus.on('link.up', ({ deviceId }) => { online.delete(deviceId); core?.relinked(deviceId); });
  const off = s.bus.on('device.upserted', (device) => {
    if (device.self) return;
    if (device.kind !== 'pc') { // a phone or browser asks on its own; this device only tells it
      if (device.status === 'online' && s.devices.online(device.id)) core?.online(device.id); else core?.offline(device.id);
      return;
    }
    if (device.status !== 'online') {
      online.delete(device.id);
      core?.offline(device.id);
      return;
    }
    if (online.has(device.id)) return;
    online.add(device.id);
    core?.online(device.id);
    measure(device.id);
  });
  input.lap?.('links');
  return { core, stop: () => { offLink(); off(); online.clear(); unwatch?.(); sync?.stop(); bindLiveSync(s, undefined); } };
}

/** On a CEO user's device: each human member the lists brought without a people row here becomes a person (people/service.ts adopt). */
function adoptMembers(s: RuntimeServices, numbers: Numbers): void {
  const self = numbers.self();
  if (!s.people || !self || numbers.user(self.user)?.role !== 'ceo') return;
  for (const user of numbers.users()) {
    if (user.kind === 'human' && user.role === 'member' && user.status === 'active' && s.people.adopt(user)) s.log.info('a member accepted on a member\'s device is a person here', { user: user.n });
  }
}
