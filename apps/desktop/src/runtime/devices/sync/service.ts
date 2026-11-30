// The sync between linked devices, put together once by the runtime's composition root (main.ts).
// identity-sync P6 (30.11.2026): users, devices and the rows of the shared tables go through the version-vector sync –
// one mechanism for every unit (engine.ts: stamps, the links' queues, link-up from the vectors; apply.ts: what arrives;
// access.ts: who may have and change what; kinds/*: what a unit is; wakes.ts: wakes after the rows they name;
// tombstones.ts; receipts.ts) – on the mesh methods sync.have, sync.units, sync.seen and sync.wakes, open to every link
// (access decides by user, never by link). It runs while the numbers island knows this device and at least one other;
// before (no numbers yet) it waits and says so once.
// P6b: secrets, settings, the side pane, plan readings and logins, the data files' manifest and the push subscriptions
// with their keys are units too (kinds/*, one list in kinds/index.ts); 'sync.file' serves the files' pieces. Not units:
// files.path (paths.ts) and tabs.position (positions.ts) – asked or light, never stored –, sync.roster and device.sibling
// (roster.ts, P5 removes them), sync.live and sync.live.cancel (live.ts, presence), sync.ledger (ledger.ts) and
// sync.share (share.ts). Their catch-up still runs at link-up and every REFRESH_MS (`linkUps`, `rhythm`, 'sync.round');
// the waiting wakes go after the units' link-up (wakes.ts).
// Owns: this wiring and the remaining catch-up order. Never: decides what a link carries (access.ts) or logs content.

import type { RuntimeServices } from '../../contracts.ts';
import '../../contracts/numbers.ts'; // services.numbers (module augmentation)
import { ROOT_SIDE_TABS } from '../../root/layout.ts';
import { PATH_OPS } from '../../rpc/handlers/files-path.ts';
import type { PeerHandler } from '../rpc-peer.ts';
import { linkOf, links } from './home.ts';
import { RemotePaths } from './paths.ts';
import { tabPositions } from './positions.ts';
import { Stamps } from './stamps.ts';
import { RosterSync, type RosterMesh } from './roster.ts';
import { placeSchedules } from './tables.ts';
import { EVERY_LINK, PROBE_MS, type LinkKind } from '../mesh.ts';
import type { MethodOptions } from '../mesh-methods.ts';
import { pingLink } from '../link-quality.ts'; // Fest 22.11.2026 G: a PC link's round trip and clock offset
import { announcePane } from './tabs.ts';
import { CANCEL_METHOD, LIVE_METHOD, LiveSync, bindLiveSync } from './live.ts';
import { chatLiveOf } from '../../chat/live.ts';
import { cancelRunHere } from '../../rpc/handlers/org.ts';
import { UPDATE_METHOD, serveUpdate } from './update.ts';
import { LedgerSync } from './ledger.ts';
import { LEDGER_METHOD } from './ledger-fetch.ts';
import { noteMove } from '../../agents/move.ts';
import { SHARE_METHOD, ShareSync } from './share.ts';
import { HAVE_METHOD, SEEN_METHOD, SyncEngine, UNITS_METHOD } from './engine.ts';
import { receiveHave, receiveSeen, receiveUnits } from './apply.ts';
import { syncKinds } from './kinds/index.ts';
import { servePiece, type WatcherTap } from './kinds/files.ts';
import { WakeHandOver, WAKES_METHOD } from './wakes.ts';
import { LISTS_METHOD, receiveLists } from './lists.ts';
import { sweepTombstones } from './tombstones.ts';
import { DevicesRepo } from '../repo.ts';

/** How often a link that stays up runs the catch-up of the parts that are no units yet (6b removes it). */
export const REFRESH_MS = 2 * 60_000;

declare module '../../../shared/api/events.ts' {
  interface EventMap {
    /** 22.11.2026: a round of the rhythm for one linked PC (every REFRESH_MS while its link stays up) – a module that follows the rhythm listens here instead of a timer of its own. Topic: system. */
    'sync.round': { peer: string };
  }
}

export interface SyncInput {
  s: RuntimeServices;
  /** Where peer methods are registered (the mesh); with add/revoke/selfInfo the roster runs too (roster.ts). */
  mesh: { register(method: string, handler: PeerHandler, kinds?: readonly LinkKind[], options?: MethodOptions): void } & Partial<Omit<RosterMesh, 'register'>>;
  /** The data folder watcher's tap, when it has one (live file changes; else the owners' events and link-ups). */
  tap?: WatcherTap;
}

export interface Sync { stop(): void; engine?: SyncEngine }

const errorText = (error: unknown) => String((error as Error)?.message ?? error);

/** What a catch-up runs (startSync's syncs; a test stands them in). `again`: a run of a link that stays up. */
export interface LinkUpParts {
  roster?: Pick<RosterSync, 'linkUp'>;
  /** The wakes that wait for that PC (wakes.ts; they also wait for its units' link-up). */
  wakes?: { resume(peer: string): void };
  /** The agents' records (their own cursor and tick: at link-up only). */
  ledger?: Pick<LedgerSync, 'catchUp'>;
  /** What an agent's home PCs keep the same (browser sign-ins awaited, home projects in the background). */
  share?: Pick<ShareSync, 'catchUp'>;
}

/**
 * The catch-ups of the parts that are no units yet, one per PC at a time: `run(peer)` at link-up, `run(peer, true)` again
 * in rhythm (skipped while a run of that PC is on its way). An 'online' that comes while that PC's run is on its way (a
 * link swap cut the calls in flight) ends that run before its next step and runs it once more at once.
 * `linked`: whether the PC's link is still up; a run whose link is gone ends before its next step.
 */
export function linkUps(s: Pick<RuntimeServices, 'clock' | 'log'>, stamps: Pick<Stamps, 'pair' | 'cursor' | 'setCursor'>, parts: LinkUpParts, linked: (peer: string) => boolean): (peer: string, again?: boolean) => void {
  const running = new Map<string, boolean>(); // peer → an 'online' came while its run was on its way
  const woke = new Set<string>(); // peers whose running catch-up already released its waiting wakes (its last step)
  const linkUp = async (peer: string, again: boolean) => {
    const pair = stamps.pair(peer);
    const since = stamps.cursor(peer, 'rows', pair);
    const started = s.clock.now();
    const steps: Array<() => Promise<unknown>> = [
      async () => parts.roster?.linkUp(peer, again).catch((error: unknown) => s.log.warn('roster not exchanged', { peer, error: errorText(error) })), // small, first: my devices know each other at once
      async () => { if (!again) await parts.ledger?.catchUp(peer); }, // before the wakes
      async () => parts.share?.catchUp(peer, again).catch((error: unknown) => s.log.warn('homes not shared', { peer, error: errorText(error) })), // before the wakes: a woken turn may open a page
      async () => { woke.add(peer); parts.wakes?.resume(peer); },
    ];
    for (const step of steps) {
      if (!linked(peer)) { s.log.info('link-up ended, link gone', { peer }); return; } // no dial per step; the cursors stay
      if (running.get(peer)) { s.log.info('link-up again after a link swap', { peer }); return; } // the rerun starts at once
      await step();
    }
    stamps.setCursor(peer, started, 'rows', pair);
    if (!again) s.log.info('linked PC caught up', { peer, first: since === undefined });
  };
  const run = (peer: string, again = false): void => {
    if (running.has(peer)) {
      if (again) return; // the run on its way brings the same
      running.set(peer, true);
      // A swap during the last step (the files) may have cut the wakes' hand-over: release them again on the new link
      // right after the cut call has settled, not only after the files and the rerun.
      if (woke.delete(peer)) setTimeout(() => { if (linked(peer)) parts.wakes?.resume(peer); }, 0); // once per run
      return;
    }
    running.set(peer, false);
    void linkUp(peer, again)
      .catch((error: unknown) => s.log.warn('linked PC not caught up', { peer, error: errorText(error) }))
      .finally(() => {
        const swapped = running.get(peer);
        running.delete(peer);
        woke.delete(peer);
        if (swapped && linked(peer)) run(peer);
      });
  };
  return run;
}

/** `each` runs for every PC `peers` names, every `everyMs` – one unref'd timer, armed only while there is one (`check` after each change). */
export function rhythm(peers: () => readonly string[], each: (peer: string) => void, everyMs = REFRESH_MS): { check(): void; stop(): void } {
  let timer: ReturnType<typeof setInterval> | undefined;
  const stop = () => { if (timer) clearInterval(timer); timer = undefined; };
  return {
    check: () => {
      if (!peers().length) { stop(); return; }
      if (timer) return;
      timer = setInterval(() => { for (const peer of peers()) each(peer); }, everyMs);
      (timer as { unref?: () => void }).unref?.();
    },
    stop,
  };
}

/** One round of the rhythm for a PC: its catch-up again, then 'sync.round' on the bus. */
export function round(s: Pick<RuntimeServices, 'bus' | 'log'>, run: (peer: string, again?: boolean) => void): (peer: string) => void {
  return (peer) => {
    run(peer, true);
    try { s.bus.emit('sync.round', { peer }); } catch (error) { s.log.warn('sync round not announced', { peer, error: errorText(error) }); }
  };
}

/** The version-vector sync on the mesh (see the header); undefined while the numbers island is not wired. */
export function startEngine(s: RuntimeServices, register: SyncInput['mesh']['register'], tap?: WatcherTap): { engine: SyncEngine; wakes: WakeHandOver; refresh(): void; stop(): void } | undefined {
  const numbers = s.numbers;
  if (!numbers) { s.log.warn('sync waits: the numbers island is not wired'); return undefined; }
  const engine = new SyncEngine(s, numbers, syncKinds(s, numbers, { files: { tap } }));
  const wakes = new WakeHandOver(s, engine);
  engine.onSeen = () => { try { sweepTombstones(engine.units, engine.vectors, numbers, (device) => { const kind = device.ref ? linkOf(new DevicesRepo(s.db).get(device.ref))?.kind : undefined; return kind !== 'employee' && kind !== 'employer'; }); } catch (error) { s.log.warn('tombstones not swept', { error: errorText(error) }); } };
  register(HAVE_METHOD, async (params, from) => receiveHave(engine, params, from), EVERY_LINK);
  register(UNITS_METHOD, async (params, from) => receiveUnits(engine, params, from), EVERY_LINK);
  register(SEEN_METHOD, async (params, from) => receiveSeen(engine, params, from), EVERY_LINK);
  register(LISTS_METHOD, async (params, from) => receiveLists(engine, params, from), ['ceo']); // one company's devices only
  register(WAKES_METHOD, async (params, from) => wakes.receive(params, from), EVERY_LINK);
  register('sync.file', (params, from) => servePiece(s, params, from)); // the data files' and stored files' pieces (kinds/files.ts)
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
  const stamps = new Stamps(s.db, s.clock, s.host?.app?.version);
  const units = startEngine(s, mesh.register.bind(mesh), input.tap);
  const ledger = new LedgerSync(s, noteMove);
  const share = new ShareSync(s);
  const paths = new RemotePaths(s, units ? { item: (id) => units.engine.unitOf('files', id), take: (item, from) => receiveUnits(units.engine, { units: [item] }, from) } : undefined, PATH_OPS);
  const { add, revoke, selfInfo } = mesh;
  const roster = add && revoke && selfInfo ? new RosterSync(s, { register: mesh.register.bind(mesh), add: add.bind(mesh), revoke: revoke.bind(mesh), selfInfo: selfInfo.bind(mesh) }) : undefined;
  mesh.register(LEDGER_METHOD, (params, from) => ledger.receive(params, from), ['ceo', 'employer']); // Konrad 26.11.2026: from my employer only its moved agents' records (ledger.ts)
  mesh.register(SHARE_METHOD, (params, from) => share.receive(params, from), ['ceo']);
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
      const offs = [ledger.attach(), share.attach(), ...(roster ? [roster.attach()] : []), ...(live ? [live.attach()] : [])];
      detach = () => { for (const off of offs) off(); };
    } else if (!linked && detach) {
      detach();
      detach = undefined;
    }
  };
  const run = linkUps(s, stamps, { roster, wakes: units?.wakes, ledger, share }, (peer) => online.has(peer));
  const measure = (peer: string) => { void pingLink(s.devices, peer, { timeoutMs: PROBE_MS }).catch(() => undefined); }; // one mesh ping (link-quality.ts)
  const each = round(s, run);
  const beat = rhythm(() => [...online], (peer) => { measure(peer); each(peer); });
  // Which PC fires a schedule follows the links (tables.ts placeSchedules).
  const place = () => { try { placeSchedules(s); } catch (error) { s.log.warn('schedules not placed', { error: errorText(error) }); } };
  const off = s.bus.on('device.upserted', (device) => {
    if (device.kind !== 'pc' || device.self) return;
    refresh();
    units?.refresh();
    if (device.status !== 'online') {
      online.delete(device.id);
      units?.engine.offline(device.id);
      beat.check();
      live?.linkDown(device.id);
      if (device.status === 'revoked') { stamps.dropCursor(device.id); ledger.dropCursor(device.id); place(); }
      return;
    }
    if (online.has(device.id)) return;
    online.add(device.id);
    beat.check();
    place();
    live?.linkUp(device.id);
    units?.engine.online(device.id);
    run(device.id);
    measure(device.id);
  });
  refresh();
  return { engine: units?.engine, stop: () => { off(); online.clear(); beat.stop(); unwatch?.(); detach?.(); detach = undefined; units?.stop(); bindLiveSync(s, undefined); } }; // a run still on its way ends at its next step
}
