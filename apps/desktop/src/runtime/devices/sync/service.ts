// The sync between linked devices, put together once by the runtime's composition root (main.ts).
// identity-sync P6 (30.11.2026): users, devices and the rows of the shared tables go through the version-vector sync –
// one mechanism for every unit (engine.ts: stamps, the links' queues, link-up from the vectors; apply.ts: what arrives;
// digest.ts: key ranges compared before states; access.ts: who may have and change what; kinds/*: what a unit is;
// wakes.ts: wakes after the rows they name; tombstones.ts; receipts.ts) – on the mesh methods sync.have, sync.units,
// sync.digest, sync.seen and sync.wakes, open to every link
// (access decides by user, never by link). It runs while the numbers island knows this device and at least one other;
// before (no numbers yet) it waits and says so once.
// P6b: secrets, settings, the side pane, plan readings and logins, the data files' manifest, an agent's home projects and
// browser sign-ins (02.12.2026, sync.share is gone) and the push subscriptions with their keys are units too (kinds/*, one
// list in kinds/index.ts); 'sync.file' serves the files' pieces. Not units: files.path (paths.ts) and tabs.position
// (positions.ts) – asked or light, never stored –, sync.live and sync.live.cancel (live.ts, presence) and sync.ledger
// (ledger.ts: originals and forgets; the agents' records are units, kinds/record.ts). The roster went with identity-sync
// P5: the devices list is a unit (kinds/numbers.ts, lists-first); the company key, the rows signed about a device and the
// signed removals stay runtime/company's 'company.state'.
// What they owe goes after a device's link-up of the units (`afterLinkUp`) – no rhythm, no cursor; the waiting wakes go
// after the units' link-up (wakes.ts). A phone (identity-sync P8) links for the units alone, with its window (access.ts,
// ui/pwa/units.ts answers). A PC back within minutes (back-soon.ts, Einfach-Runde 2 point 7) skips the heavy look of a
// link-up – the rescan of the data files and the home projects.
// Owns: this wiring and the remaining catch-up order. Never: decides what a link carries (access.ts) or logs content.

import type { RuntimeServices } from '../../contracts.ts';
import type { Numbers } from '../../numbers/types.ts';
import '../../contracts/numbers.ts'; // services.numbers (module augmentation)
import { same } from './access.ts';
import { ROOT_SIDE_TABS } from '../../root/layout.ts';
import { PATH_OPS } from '../../rpc/handlers/files-path.ts';
import type { PeerHandler } from '../rpc-peer.ts';
import { onPhonePage } from '../phones/page-state.ts';
import { links } from './home.ts';
import { RemotePaths } from './paths.ts';
import { tabPositions } from './positions.ts';
import { placeSchedules } from './tables.ts';
import { EVERY_LINK, PROBE_MS, type LinkKind } from '../mesh.ts';
import type { MethodOptions } from '../mesh-methods.ts';
import { pingLink } from '../link-quality.ts'; // Fest 22.11.2026 G: a PC link's round trip and clock offset
import { announcePane } from './tabs.ts';
import { CANCEL_METHOD, LIVE_METHOD, LiveSync, bindLiveSync } from './live.ts';
import { chatLiveOf } from '../../chat/live.ts';
import { cancelRunHere } from '../../rpc/handlers/org.ts';
import { UPDATE_METHOD, serveUpdate } from './update.ts';
import { flushers, receiveLedger } from './ledger.ts';
import { LEDGER_METHOD } from './ledger-fetch.ts';
import { dropForgets, owedForgets } from './ledger-forget.ts';
import { noteMove } from '../../agents/move.ts';
import { backSoon } from './back-soon.ts';
import { HAVE_METHOD, SEEN_METHOD, SyncEngine, UNITS_METHOD } from './engine.ts';
import { receiveHave, receiveSeen, receiveUnits } from './apply.ts';
import { answerDigest, DIGEST_METHOD } from './digest.ts';
import { syncKinds } from './kinds/index.ts';
import { servePiece, type WatcherTap } from './kinds/files.ts';
import { WakeHandOver, WAKES_METHOD } from './wakes.ts';
import { LISTS_METHOD, receiveLists } from './lists.ts';
import { sweepTombstones } from './tombstones.ts';
import { DevicesRepo } from '../repo.ts';
import { settleAll } from '../../company/rows.ts';

export interface SyncInput {
  s: RuntimeServices;
  /** Where peer methods are registered (the mesh). */
  mesh: { register(method: string, handler: PeerHandler, kinds?: readonly LinkKind[], options?: MethodOptions): void };
  /** The data folder watcher's tap, when it has one (live file changes; else the owners' events and each link-up's look). */
  tap?: WatcherTap;
}

export interface Sync { stop(): void; engine?: SyncEngine }

const errorText = (error: unknown) => String((error as Error)?.message ?? error);

/** What follows a device's link-up of the units (startSync's parts; a test stands them in) – the parts that are no units. */
export interface AfterParts {
  /** The prints of a "Forget permanently" owed to that PC (ledger-forget.ts; the records themselves are units, kinds/record.ts). */
  forgets?: { catchUp(peer: string): Promise<unknown> };
  /** The wakes that wait for that device (wakes.ts). */
  wakes?: { resume(peer: string): void };
}

/**
 * What follows a device's link-up of the units (engine onSteady), one run per device at a time: the forgets owed, then the
 * wakes that wait for that device (an agent's home project and sign-ins came with the units – a woken turn may open a
 * page). A link that becomes steady again while one runs (a link swap) runs it once more after it; a run whose link is
 * gone ends before its next step. No rhythm and no cursor: each part sends what it owes from its own state, and anything
 * that missed comes with the next link-up or its own live path. `done(peer)`: a run went to its end (back-soon.ts).
 */
export function afterLinkUp(s: Pick<RuntimeServices, 'log'>, parts: AfterParts, linked: (peer: string) => boolean, done: (peer: string) => void = () => {}): (peer: string) => void {
  const running = new Map<string, boolean>(); // peer → it became steady again while its run was on its way
  const run = (peer: string): void => {
    if (running.has(peer)) { running.set(peer, true); return; }
    running.set(peer, false);
    const steps: Array<() => Promise<unknown> | unknown> = [
      () => parts.forgets?.catchUp(peer),
      () => parts.wakes?.resume(peer),
    ];
    void (async () => {
      for (const step of steps) {
        if (!linked(peer)) return; // no dial per step: the next link-up runs it again
        await step();
      }
      if (linked(peer)) done(peer);
    })()
      .catch((error: unknown) => s.log.warn('link-up parts not done', { peer, error: errorText(error) }))
      .finally(() => {
        const again = running.get(peer);
        running.delete(peer);
        if (again && linked(peer)) run(peer);
      });
  };
  return run;
}

/** The version-vector sync on the mesh (see the header); undefined while the numbers island is not wired. */
export function startEngine(s: RuntimeServices, register: SyncInput['mesh']['register'], tap?: WatcherTap): { engine: SyncEngine; wakes: WakeHandOver; refresh(): void; stop(): void } | undefined {
  const numbers = s.numbers;
  if (!numbers) { s.log.warn('sync waits: the numbers island is not wired'); return undefined; }
  const engine = new SyncEngine(s, numbers, syncKinds(s, numbers, { files: { tap }, note: noteMove }));
  flushers.set(s.db, () => engine.flush()); // a leave: what changed in a record goes now (ledger.ts flushLedger)
  const wakes = new WakeHandOver(s, engine);
  engine.onSeen = () => { try { sweepTombstones(engine.units, engine.vectors, numbers, (kind, key) => engine.kinds.get(kind)?.forget?.(key)); } catch (error) { s.log.warn('tombstones not swept', { error: errorText(error) }); } };
  // One company: the lists reach every device, a member's too – each device row takes the relation its user has to mine.
  const settle = () => {
    try { settleAll(s.db, numbers); } catch (error) { s.log.warn('device relations not settled', { error: errorText(error) }); }
    try { adoptMembers(s, numbers); } catch (error) { s.log.warn('listed members not adopted', { error: errorText(error) }); }
  };
  engine.onLists = settle;
  register(HAVE_METHOD, async (params, from) => receiveHave(engine, params, from), EVERY_LINK);
  register(UNITS_METHOD, async (params, from) => receiveUnits(engine, params, from), EVERY_LINK);
  register(SEEN_METHOD, async (params, from) => receiveSeen(engine, params, from), EVERY_LINK);
  register(DIGEST_METHOD, (params, from) => answerDigest(engine, params, from), EVERY_LINK); // ranges before states (digest.ts; whole links only, it decides)
  register(LISTS_METHOD, async (params, from) => receiveLists(engine, params, from), EVERY_LINK); // every device of the company (an employee's PC from before is placed there, switch.ts)
  register(WAKES_METHOD, async (params, from) => wakes.receive(params, from), EVERY_LINK);
  register('sync.file', (params, from) => servePiece(s, params, from,
    (id) => {
      if (!engine.drafts.has('files', id)) return false;
      const self = engine.self(), peer = engine.peer(from);
      return !self || !peer || !same(self, peer) || !engine.drafts.local('files', id) || engine.links.get(from)?.draftLines !== true;
    }));
  let detach: (() => void) | undefined;
  /** Attached while another device is in the numbers list: every change stamped from then on (the rest at attach). */
  const refresh = () => {
    const me = numbers.self();
    const others = me ? numbers.devices().some((device) => device.n !== me.device) : false;
    if (others && !detach) {
      const offs = [engine.attach(), wakes.attach()];
      detach = () => { for (const off of offs) off(); };
    } else if (!others && detach) {
      detach();
      detach = undefined;
    }
  };
  const offNumbers = s.bus.on('numbers.changed', ({ list, n }) => {
    settle(); // an entry that arrived or changed (a device's user, a user's role): the relations follow
    if (list !== 'devices') return;
    refresh();
    const device = numbers.device(n);
    if (device?.removedAt === undefined) return;
    engine.vectors.drop(n); // a removed device holds nothing back (tombstones.ts)
    for (const record of new DevicesRepo(s.db).list({ includeRevoked: true })) if (record.publicKey === device.key) engine.offline(record.id);
  });
  refresh();
  return { engine, wakes, refresh, stop: () => { offNumbers(); detach?.(); detach = undefined; engine.stop(); } };
}

export function startSync(input: SyncInput): Sync {
  const { s, mesh } = input;
  const units = startEngine(s, mesh.register.bind(mesh), input.tap);
  const paths = new RemotePaths(s, units ? { item: (id) => units.engine.unitOf('files', id), take: (item, from) => receiveUnits(units.engine, { units: [item] }, from) } : undefined, PATH_OPS);
  mesh.register(LEDGER_METHOD, (params, from) => receiveLedger(s, params, from), ['ceo']); // originals fetched and forgets – the records are units (kinds/record.ts)
  mesh.register('files.path', (params, from) => paths.serve(params, from), EVERY_LINK); // other people's PCs get only what is shared with them (paths.ts)
  mesh.register(UPDATE_METHOD, (_params, from) => serveUpdate(s, from), ['ceo'], { floor: true }); // Update pressed on another own PC – also over an update-only link (floor.ts)
  mesh.register('tabs.position', (params, from) => tabPositions(s).receive(params, from));
  const chatLive = chatLiveOf(s.bus);
  const live = chatLive ? new LiveSync(s, chatLive, (runId) => cancelRunHere(s, runId)) : undefined;
  if (live) {
    mesh.register(LIVE_METHOD, async (params, from) => live.receive(params, from), ['ceo']);
    mesh.register(CANCEL_METHOD, (params, from) => live.cancel(params, from), ['ceo']);
    bindLiveSync(s, live);
  }
  const unwatch = s.rootWatcher?.register(ROOT_SIDE_TABS, () => announcePane(s)); // the phones, and the pane's units (kinds/tabs.ts)

  let detach: (() => void) | undefined;
  const online = new Set<string>();
  const refresh = () => {
    const linked = links(s.db).length > 0;
    if (linked && !detach) {
      const offs = live ? [live.attach()] : [];
      detach = () => { for (const off of offs) off(); };
    } else if (!linked && detach) {
      detach();
      detach = undefined;
    }
  };
  const back = backSoon(s);
  const backNow = new Map<string, { soon: boolean; at: number }>(); // per PC: whether its link that came up is back soon, and when it came up
  const after = afterLinkUp(s, { forgets: { catchUp: (peer) => owedForgets(s, peer) }, wakes: units?.wakes }, (peer) => online.has(peer),
    (peer) => { const at = backNow.get(peer)?.at; if (at !== undefined) back.done(peer, at); });
  if (units) units.engine.onSteady = after; // what follows a device's link-up of the units
  const measure = (peer: string) => { void pingLink(s.devices, peer, { timeoutMs: PROBE_MS }).catch(() => undefined); }; // one mesh ping at link-up (link-quality.ts)
  // Which PC fires a schedule follows the links (tables.ts placeSchedules).
  const place = () => { try { placeSchedules(s); } catch (error) { s.log.warn('schedules not placed', { error: errorText(error) }); } };
  const offPhones = followPhones(s, units);
  const off = s.bus.on('device.upserted', (device) => {
    if (device.self || device.kind !== 'pc') return; // a phone: followPhones
    refresh();
    units?.refresh();
    if (device.status !== 'online') {
      online.delete(device.id);
      units?.engine.offline(device.id);
      live?.linkDown(device.id);
      if (device.status === 'revoked') { dropForgets(s, device.id); place(); }
      return;
    }
    if (online.has(device.id)) return;
    online.add(device.id);
    const soon = back.soon(device.id); // Einfach-Runde 2, point 7: gone briefly and back is no new PC
    backNow.set(device.id, { soon, at: s.clock.now() });
    place();
    live?.linkUp(device.id);
    if (units) units.engine.online(device.id, !soon); else after(device.id); // without the numbers island the units wait (startEngine)
    measure(device.id);
  });
  refresh();
  return { engine: units?.engine, stop: () => { off(); offPhones(); back.stop(); online.clear(); unwatch?.(); detach?.(); detach = undefined; units?.stop(); bindLiveSync(s, undefined); } }; // a run still on its way ends at its next step
}

/**
 * identity-sync P8: the phones' rows (device.upserted) drive their units' link-up – the units with their window, no
 * after-parts. It follows the phone's link here (`devices.online`), not its row: pairing writes the row as 'online' before
 * the phone's channel exists (pwa/service.ts), a link-up started then broke at once with 'link gone', its one retry a
 * second later found no channel yet, and the row's 'online' when the channel came was no change – the phone got no units
 * until it went away and came back (iOS E2E run 47101474379, 03.12.2026: the agent's answer never reached the page). Now
 * that link-up starts when the channel comes (connect.ts emits the row then). A row with its channel starts one whenever the
 * engine holds no live link to that phone – not once per 'online': a link-up that broke ("The page on this phone is not
 * open.", the app's answer while its page has no port) tries again once after a pause, and when its channel was gone for
 * that moment and came back without an 'offline' row between (a new channel before the old one's close, phones/link.ts),
 * nothing else started it (iOS Store E2E run 47117894459, 03.12.2026). Returns the unsubscribe.
 */
export function followPhones(s: Pick<RuntimeServices, 'bus' | 'devices'>, units: { engine: Pick<SyncEngine, 'online' | 'offline' | 'linked' | 'linkRetry'>; refresh(): void } | undefined): () => void {
  const offPage = onPhonePage(s.bus, (id, page) => {
    if (s.devices.online(id)) units?.engine.linkRetry.page(id, page);
  });
  const off = s.bus.on('device.upserted', (device) => {
    if (device.self || device.kind !== 'phone') return;
    units?.refresh();
    if (device.status !== 'online' || !s.devices.online(device.id)) { units?.engine.offline(device.id); return; }
    if (units?.engine.linked(device.id)) return; // its link-up runs or ran: a row sent again changes nothing
    units?.engine.online(device.id);
  });
  return () => { off(); offPage(); };
}

/** On a CEO user's device: each human member the lists brought without a people row here becomes a person (people/service.ts adopt). */
function adoptMembers(s: RuntimeServices, numbers: Numbers): void {
  const self = numbers.self();
  if (!s.people || !self || numbers.user(self.user)?.role !== 'ceo') return;
  for (const user of numbers.users()) {
    if (user.kind === 'human' && user.role === 'member' && user.status === 'active' && s.people.adopt(user)) s.log.info('a member accepted on a member\'s device is a person here', { user: user.n });
  }
}