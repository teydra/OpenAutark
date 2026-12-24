// The rig of the device-mesh tests (mesh.test.ts, mesh-b087.test.ts): PCs with a DeviceMesh each, joined by in-process
// socket pairs and manual backoff timers – no network, no real timers (nothing is left scheduled that a test does not
// fire itself; `fire(ms)` fires only those armed for at most ms, so two PCs' timers one close armed fire in their real
// order). A PC can be switched off (`down`), hold its dials (`hold`), give up a handshake right behind its
// welcome (`givesUp`), lose its dialed link the way sleep does (`cut`), have its keepalive cut that link (`silence`, close code 4008), and play a PC from before the version floor (`old`).
// Owns: this rig only. Never: asserts anything.

import { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import { DeviceMesh, type Timers } from '../../../src/runtime/devices/mesh.ts';
import { SILENT_CLOSE, type SocketLike } from '../../../src/runtime/devices/channel.ts';
import { socketPair } from './socket-pair.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { LinkTraffic } from '../../../src/runtime/devices/link-traffic.ts';
import type { Logger } from '../../../src/runtime/contracts.ts';
import { ManualClock, fakeHost, memoryDb, recordingBus, silentLog } from './fakes.ts';

export type ManualTimers = Timers & { fire(upToMs?: number): void; count(): number; delays: number[] };

export interface Node {
  name: string;
  address: string;
  identity: DeviceIdentity;
  mesh: DeviceMesh;
  db: ReturnType<typeof memoryDb>;
  events: Array<{ event: string; data: unknown }>;
  bus: ReturnType<typeof recordingBus>['bus'];
  timers: ManualTimers; clock: ManualClock;
  /** What its links carry, by the way they run over. */
  traffic: LinkTraffic;
  /** What each `accept` of a dial to this PC resolved to ('failed': it threw). */
  accepted: Array<string | undefined>;
  /** Simulates a PC that is switched off: dials to it fail. */
  down: boolean;
  /** Holds this PC's dials until it resolves (a slow network). */
  hold?: Promise<void>;
  /** Closes the next dial to this PC right behind its welcome: it timed out while the dialer stalled. */
  givesUp?: boolean;
  /** Drops this PC's last dialed link the way sleep does: the other end closes, this end never hears. */
  cut?: () => void;
  /** This PC's keepalive cuts its last dialed link (http/keepalive.ts): this end hears 4008, the other end a close. */
  silence?: () => void;
  /** identity-sync P2: this PC plays one from before the floor – its hello and welcome carry no `p` and no `app` (floor.test.ts). */
  old?: boolean;
}

/** Handshakes under way (an `accept` not settled yet) and when a frame last went over a pair: what `settle` waits for. */
const traffic = { handshakes: 0, lastFrame: 0 };

/** `socket` as `node` sends: a PC from before the floor sends its handshake without `p` and `app`. */
function asSentBy(node: () => Node | undefined, socket: SocketLike): SocketLike {
  return {
    ...socket,
    send: (data) => {
      traffic.lastFrame = performance.now();
      if (!node()?.old || typeof data !== 'string') { socket.send(data); return; }
      const { p: _p, app: _app, ...rest } = JSON.parse(data) as Record<string, unknown>;
      socket.send(JSON.stringify(rest));
    },
  };
}

/** A way to `other` that is no dial (the meeting server's tunnel), its end here: `settle` waits for its frames and its handshake too. */
export function tunnelTo(other: Node): SocketLike {
  const [mine, theirs] = socketPair().map((socket) => asSentBy(() => undefined, socket)) as [SocketLike, SocketLike];
  traffic.handshakes++;
  void other.mesh.accept(theirs, undefined, 'tunnel').catch(() => undefined).finally(() => { traffic.handshakes--; });
  return mine;
}

/** Every PC of the current test by the addresses that reach it. */
export const nodes = new Map<string, Node>();
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/**
 * Lets what the last step started run out: at least 20 ms, then until no handshake is under way and no frame went over a
 * pair for 30 ms (≤ 5 s) – a link's handshake and frames are asynchronous WebCrypto (the link core, identity-sync P3).
 */
export async function settle(): Promise<void> {
  await sleep(20);
  for (let i = 0; i < 1_000 && (traffic.handshakes > 0 || performance.now() - traffic.lastFrame < 30); i++) await sleep(5);
}
/** Waits until `done()` (≤ 5 s): a link's handshake and frames are asynchronous WebCrypto (the link core, identity-sync P3). */
export async function until(done: () => boolean, what = 'the condition'): Promise<void> {
  for (let i = 0; i < 1_000 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  if (!done()) throw new Error(`timed out waiting for ${what}`);
}

function manualTimers(): ManualTimers {
  const queue = new Map<number, { fn: () => void; ms: number }>();
  let next = 0;
  const delays: number[] = [];
  return {
    delays,
    set: (fn, ms) => { delays.push(ms); queue.set(++next, { fn, ms }); return next; },
    clear: (handle) => { queue.delete(handle as number); },
    fire: (upToMs = Infinity) => {
      const due = [...queue].filter(([, timer]) => timer.ms <= upToMs);
      for (const [handle] of due) queue.delete(handle);
      for (const [, timer] of due) timer.fn();
    },
    count: () => queue.size,
  };
}

export async function makeNode(name: string, address: string, log: Logger = silentLog): Promise<Node> {
  const db = memoryDb();
  const host = fakeHost();
  const clock = new ManualClock();
  const { bus, events } = recordingBus();
  const timers = manualTimers();
  const counts = new LinkTraffic(silentLog, () => clock.now());
  const identity = await DeviceIdentity.load({ db, host, clock, name });
  const mesh = new DeviceMesh({
    db, identity, clock, log, bus, timers, traffic: counts, random: () => 0.5, // the retries' spread at its middle: exact steps
    dial: async (target) => {
      const self = nodes.get(address)!;
      await self.hold;
      const remote = nodes.get(target);
      if (!remote || remote.down) throw new Error('unreachable');
      const [plain, open] = socketPair();
      const raw = asSentBy(() => nodes.get(address), plain);
      const sent = asSentBy(() => remote, open);
      const gives = remote.givesUp;
      remote.givesUp = false;
      const theirs: SocketLike = gives ? { ...sent, send: (data) => { sent.send(data); queueMicrotask(() => sent.close()); } } : sent;
      let cut = false;
      const hearing: Array<(code?: number) => void> = [];
      self.cut = () => { cut = true; theirs.close(); };
      self.silence = () => { cut = true; theirs.close(); for (const listener of hearing) listener(SILENT_CLOSE); };
      const mine: SocketLike = { ...raw, onClose: (listener) => { hearing.push(listener); raw.onClose((code) => { if (!cut) listener(code); }); } };
      traffic.handshakes++;
      void remote.mesh.accept(theirs).then((id) => { remote.accepted.push(id); }, () => { remote.accepted.push('failed'); }).finally(() => { traffic.handshakes--; });
      return mine;
    },
  });
  mesh.updateSelf({ addresses: [address] });
  const node: Node = { name, address, identity, mesh, db, events, bus, timers, clock, traffic: counts, accepted: [], down: false };
  nodes.set(address, node);
  return node;
}

export const idOf = (node: Node) => node.identity.deviceId;
export const statusOf = (node: Node, other: Node) => node.mesh.list().find((device) => device.id === idOf(other))?.status;
export const linkedBoth = (x: Node, y: Node) => x.mesh.online(idOf(y)) && y.mesh.online(idOf(x));

/** Laptop accepted Tower's connect request (remote/*): both store each other, Tower dials (`connectOnPair: false`: stored only); `low`/`high` order them by device id. */
export async function linkedPair(options: { personOfTower?: string; connectOnPair?: boolean; log?: Logger } = {}) {
  nodes.clear();
  const a = await makeNode('Laptop', 'http://10.0.0.1:47811', options.log);
  const b = await makeNode('Tower', 'http://10.0.0.2:47811', options.log);
  if (options.connectOnPair === false) {
    // Stored, never dialed (as after a restart before start()).
    const store = (node: Node, other: Node) => new DevicesRepo(node.db).upsert({
      id: idOf(other), name: other.name, kind: 'pc', role: 'home', fingerprint: other.identity.fingerprint, publicKey: other.mesh.selfInfo().pub,
      addresses: [other.address], caps: {}, status: 'offline', self: false, pairedAt: 0, lastSeenAt: 0,
    });
    store(a, b);
    store(b, a);
  } else {
    a.mesh.add(b.mesh.selfInfo(), { side: 'inviter', ...(options.personOfTower ? { personId: options.personOfTower } : {}) });
    b.mesh.add(a.mesh.selfInfo(), { side: 'joiner' });
  }
  await settle();
  if (options.connectOnPair !== false) await until(() => linkedBoth(a, b), 'the link');
  for (const node of [a, b]) node.clock.advance(60_000); // an older pairing (its first minute: mesh-race.test.ts)
  const [low, high] = a.identity.deviceId < b.identity.deviceId ? [a, b] : [b, a];
  return { a, b, low, high };
}

/** A handler on `node` that waits until the test ends it and records whether its signal was aborted. */
export function waiting(node: Node, method: string): { signal?: AbortSignal; seen: boolean; finish: () => void } {
  let finish!: () => void;
  const done = new Promise<void>((resolve) => { finish = resolve; });
  const state: { signal?: AbortSignal; seen: boolean; finish: () => void } = { seen: false, finish: () => finish() };
  node.mesh.register(method, async (_params, _from, signal) => { state.seen = true; state.signal = signal; await done; return { ok: true }; });
  return state;
}
