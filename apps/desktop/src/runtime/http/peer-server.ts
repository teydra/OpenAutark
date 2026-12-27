// The dedicated listener linked PCs reach this PC on: a second node:http server (port
// settings.devices.peerPort, default 47812) that serves ONLY `GET /.well-known/workforce`,
// `POST /peer/pair`, the `/peer` WebSocket upgrade and (F29) the phone app's `/peer/phone` (peer.ts); every other path
// answers 404.
// It is open while something needs it – this PC's own connect request in flight (`hold`), at
// least one linked PC or (F29, 16.11.2026) phone app – its direct socket `/peer/phone` –, or a short linking window
// (`holdFor`: the person looks at this PC's codes) – and closed otherwise. 11.12.2026: accepting requests alone
// (settings.devices.findable) no longer opens it – a PC with nothing linked opens no socket other devices could
// reach, so a fresh install meets no Windows Firewall question; a request from another network comes through the
// meeting server. Triggers: holds, device and settings events, host resume (`refresh`); the linking window's end is
// the one timer. 'lan' binds 0.0.0.0 (and '::' IPv6-only while this PC has a global IPv6 address –
// B-078: such an address needs no NAT, only the router's firewall open), 'tailscale' only this PC's
// tailnet addresses (re-read on every trigger), 'off' never opens. A PC behind a router is reached
// from outside when this port is forwarded: B-078 maps it itself while open in 'lan' mode (NAT-PMP or
// UPnP, http/portmap.ts) and advertises the outside address first; b7 G1 (20.12.2026) closes its one gap: when that
// gives no public IPv4 address (DS-Lite, carrier NAT), it asks the router for an IPv6 pinhole the same way (PCP or UPnP
// IGDv2, http/pinhole.ts), so a phone on mobile data still dials this PC directly – only while this listener itself is
// bound on IPv6; an IPv6 address that comes later gets its '::' at the next refresh (a network change), then its pinhole.
// A forward set by hand on a router that opens no port itself: this PC asks a STUN server for its public IPv4 address
// (http/outside-address.ts) and names it last. A refresh asks the router and that server again.
// Nothing here adds rules to this PC's own firewall.
// Owns: when and where it listens (remembered fallback → configured port → any free port) and
// its state. Never: client routes (/rpc, /ws, /mcp, /files, the UI), or cutting established peer
// sockets when the listener closes (only shutdown closes them).

import type { Server } from 'node:http';
import { isIPv6 } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import type { Device } from '../../shared/model/devices.ts';
import type { PeerListenerState } from '../../shared/model/system.ts';
import type { Bus } from '../bus.ts';
import type { Logger, RuntimeServices } from '../contracts.ts';
import { globalIpv6, lanAddresses, MAX_PEER_ADDRESSES, peerAddresses, type InterfacesFn } from '../pwa/urls.ts';
import { KvRepo } from '../store/kv.ts';
import type { OutsideAddress } from './outside-address.ts';
import { isBusy, listenOn, reportPort, validPort } from './listen.ts';
import { PeerRoutes, type PeerListenMode, type PhoneAccept } from './peer.ts';
import type { Pinhole } from './pinhole.ts';
import { PortKeeper, type PortMap } from './portmap.ts';
import { closeServers, errorText } from './request.ts';
import type { MeshAccept, PairingHttp } from './types.ts';

export type PeerMode = PeerListenerState['mode'];

/** Default port of the peer listener (the runtime HTTP server uses 47811). */
export const DEFAULT_PEER_PORT = 47812;

/** How long the listener stays open after the person last looked at this PC's codes: time to walk to the other device and type one. */
export const LINKING_WINDOW_MS = 15 * 60_000;

export interface PeerServerDeps {
  pairing: PairingHttp;
  mesh: MeshAccept;
  /** F29: the phone app's direct sockets on /peer/phone (devices/rendezvous/phone.ts). */
  phones?: PhoneAccept;
  log: () => Logger;
  /** Mode and port (settings.devices; the headless CLI may override the mode). Read on every check. */
  config: () => { mode: PeerMode; port: number };
  /** True while at least one PC or phone app is linked (see hasLinkedPc, rendezvous/phone.ts hasRelayPhone). */
  linked: () => boolean;
  /** device.upserted / settings.updated re-check whether the listener is needed. */
  bus?: Pick<Bus, 'on'>;
  /** The port chosen when `configured` was taken (other PCs and phones stored it); it comes first from then on. */
  remember?: { get(configured: number): number | undefined; set(port: number, configured: number): void };
  /** Listen addresses per mode (default 0.0.0.0, or this PC's tailnet IPv4 addresses). Tests: 127.0.0.1. */
  hosts?: (mode: PeerListenMode) => string[];
  interfaces?: InterfacesFn;
  /** Extra Host names to accept (the MagicDNS name). */
  allowedHosts?: () => string[];
  /** The addresses to advertise while open instead of this PC's interfaces (a test profile's loopback-only listener). */
  advertise?: (port: number) => string[];
  /** Peer addresses to advertise while this listener is not open (the runtime server on the LAN). */
  fallbackAddresses?: () => string[];
  /** B-078: maps the port on the home router while open in 'lan' mode (http/portmap.ts); none in tests. */
  portmap?: Pick<PortMap, 'map'>;
  /** b7 G1: the router's IPv6 pinhole for the port while open in 'lan' mode (http/pinhole.ts); none in tests. */
  pinhole?: Pick<Pinhole, 'map'>;
  /** This PC's public IPv4 address while the router names none, for a forward set by hand (http/outside-address.ts); none in tests. */
  outside?: Pick<OutsideAddress, 'map'>;
}

/** `six`: this PC listens on IPv6 too, on the same port (only then may the router let IPv6 through to it). */
interface Open { mode: PeerListenMode; port: number; key: string; servers: Server[]; six: boolean }

const codeOf = (error: unknown): string => {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code) ? code : 'UNKNOWN';
};

const linkedNow = (deps: PeerServerDeps): boolean => { try { return deps.linked(); } catch { return false; } };

/** A PC this one is linked with (revoked ones not). */
export function hasLinkedPc(devices: readonly Device[]): boolean {
  return devices.some((device) => device.kind === 'pc' && !device.self && device.status !== 'revoked');
}

/**
 * The remembered fallback port in kv, for the configured port it stands in for: `{ port, configured }` (a plain number,
 * as before 0.3.24, stood in for the default port). Another configured port (the person changed it) remembers nothing.
 */
export function readPeerFallback(value: unknown, configured: number): number | undefined {
  if (validPort(value)) return configured === DEFAULT_PEER_PORT ? value : undefined;
  const entry = value as { port?: unknown; configured?: unknown } | null;
  return entry && typeof entry === 'object' && validPort(entry.port) && entry.configured === configured ? entry.port : undefined;
}

/** The fallback peer port kept in kv, so linked PCs and phones find this company again after a restart. */
export function rememberedPeerPort(services: () => RuntimeServices): NonNullable<PeerServerDeps['remember']> {
  return {
    get: (configured) => {
      try { return readPeerFallback(new KvRepo(services().db).get<unknown>('http', 'peerFallbackPort'), configured); } catch { return undefined; }
    },
    set: (port, configured) => {
      try { const s = services(); new KvRepo(s.db).set('http', 'peerFallbackPort', { port, configured }, s.clock.now()); } catch { /* best effort */ }
    },
  };
}

export class PeerServer {
  private readonly deps: PeerServerDeps;
  private readonly routes: PeerRoutes;
  private readonly draining = new Set<Server>();
  private readonly changeListeners = new Set<(state: PeerListenerState) => void>();
  private readonly openListeners = new Set<() => void>();
  private open?: Open;
  private current: Omit<PeerListenerState, 'addresses'> = { status: 'closed', mode: 'lan' };
  /** Config whose listen failed: retried on refresh() or a config change, not on every event. */
  private failedKey?: string;
  private lastPort = 0;
  private holds = 0;
  /** The linking window's end (holdFor): it holds one of `holds` until then. */
  private window?: ReturnType<typeof setTimeout>;
  private queue: Promise<void> = Promise.resolve();
  private subscriptions: Array<() => void> = [];
  private closed = false;

  private readonly keeper?: PortKeeper;
  private readonly holes?: PortKeeper;
  private readonly seen?: PortKeeper;

  constructor(deps: PeerServerDeps) {
    this.deps = deps;
    this.routes = new PeerRoutes({ pairing: deps.pairing, mesh: deps.mesh, phones: deps.phones, log: deps.log, interfaces: deps.interfaces, allowedHosts: deps.allowedHosts });
    // The router's outside address joins the addresses when it maps (or leaves them): the linked PCs hear it at once.
    this.keeper = deps.portmap ? new PortKeeper(deps.portmap, (url) => { this.deps.log().info('peer port mapping', { mapped: Boolean(url) }); this.announce(); this.fillGap(); }) : undefined;
    // The IPv6 addresses are advertised anyway (peerAddresses): the pinhole only lets them through the router.
    this.holes = deps.pinhole ? new PortKeeper(deps.pinhole, () => undefined) : undefined;
    this.seen = deps.outside ? new PortKeeper(deps.outside, () => { this.announce(); }) : undefined;
  }

  /** Subscribes to device/settings events and opens the listener if it is needed now. */
  start(): Promise<void> {
    const bus = this.deps.bus;
    if (bus && !this.subscriptions.length) {
      const check = () => { void this.update(); };
      this.subscriptions.push(bus.on('device.upserted', check), bus.on('settings.updated', check));
    }
    return this.update();
  }

  /** Re-checks whether the listener is needed and opens/closes it (serialized). */
  update(): Promise<void> { return this.enqueue(false); }

  /** Like update(), and tries again after a failed listen (host resume, a new pairing). */
  refresh(): Promise<void> { return this.enqueue(true); }

  /** A joiner or a linking window needs this listener right now. */
  get held(): boolean { return this.holds > 0; }

  /** Keeps the listener open until the returned release runs; resolves once it listens (or could not). */
  async hold(): Promise<() => void> {
    this.holds++;
    await this.refresh();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.holds--;
      void this.update();
    };
  }

  /**
   * The linking window: keeps the listener open for `ms` from now – a later call starts the time again. The person looks
   * at this PC's codes, so a PC on this network may soon ask here (remote/service.ts codesShown).
   */
  holdFor(ms: number): void {
    if (this.closed) return;
    if (this.window) clearTimeout(this.window);
    else { this.holds++; void this.refresh(); }
    const window = setTimeout(() => {
      if (this.window !== window) return;
      this.window = undefined;
      this.holds--;
      void this.update();
    }, ms);
    window.unref?.();
    this.window = window;
  }

  /** The port this listener accepts on (undefined while closed). */
  port(): number | undefined { return this.open?.port; }

  /** The port it is reached on over IPv4 from outside this home: the one the router gave, else its own (a forward set by hand). */
  outsidePort(): number | undefined {
    const mapped = this.open && this.keeper?.url();
    return mapped ? Number(new URL(mapped).port || 80) : this.port();
  }

  /** Base URLs other PCs dial – read now (DHCP and VPNs change them); the fallback while closed. */
  addresses(): string[] {
    if (this.open) {
      const mapped = this.keeper?.url();
      const own = [...(mapped ? [mapped] : []), ...(this.deps.advertise?.(this.open.port) ?? peerAddresses(this.open.port, this.deps.interfaces, this.open.mode))];
      const seen = mapped ? undefined : this.seen?.url();
      return seen && !own.includes(seen) ? [...own.slice(0, MAX_PEER_ADDRESSES - 1), seen] : own.slice(0, MAX_PEER_ADDRESSES);
    }
    try { return this.deps.fallbackAddresses?.() ?? []; } catch { return []; }
  }

  /** What Settings › Devices shows (addresses only while this listener is open). */
  state(): PeerListenerState {
    return { ...this.current, addresses: this.open ? this.addresses() : [] };
  }

  /** Called when status, mode, port or error change (the self device row follows). */
  onChange(listener: (state: PeerListenerState) => void): () => void {
    this.changeListeners.add(listener);
    return () => { this.changeListeners.delete(listener); };
  }

  /** Called every time a listener starts (linked PCs may reach this PC again: dial them). */
  onOpened(listener: () => void): () => void {
    this.openListeners.add(listener);
    return () => { this.openListeners.delete(listener); };
  }

  /** Shutdown: stops listening and closes the peer sockets accepted here (bounded wait). */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.window) clearTimeout(this.window);
    this.window = undefined;
    for (const off of this.subscriptions.splice(0)) off();
    await this.queue;
    this.stopListening();
    await this.routes.closeSockets();
    await closeServers(this.draining);
    this.draining.clear();
  }

  // ---------------------------------------------------------------- lifecycle

  private enqueue(force: boolean): Promise<void> {
    this.queue = this.queue.then(() => this.apply(force)).catch((error: unknown) => {
      this.deps.log().error('peer listener update failed', { error: errorText(error) });
    });
    return this.queue;
  }

  private async apply(force: boolean): Promise<void> {
    if (this.closed) return;
    const { mode, port } = this.config();
    const needed = mode !== 'off' && (this.holds > 0 || linkedNow(this.deps));
    // 'tailscale' binds this PC's tailnet addresses: read on every check, so a changed tailnet IP
    // re-opens the listener on the new one (and a tailnet that appears ends NO_TAILNET).
    const tailnet = needed && mode === 'tailscale' ? this.hostsFor(mode) : undefined;
    const key = `${mode}:${port}${tailnet ? `:${[...tailnet].sort().join(',')}` : ''}`;
    if (this.open && (!needed || this.open.key !== key)) this.stopListening();
    if (mode === 'off' || !needed) {
      this.failedKey = undefined;
      this.set({ status: mode === 'off' ? 'off' : 'closed', mode });
      return;
    }
    if (this.open && force) { void this.keeper?.again(); void this.seen?.again(); }
    if (this.open) return force ? this.addSix(this.open) : undefined;
    if (this.failedKey === key && !force) return;
    await this.listen(mode, port, key, tailnet ?? this.hostsFor(mode));
  }

  /** IPv6 that came after the listener opened (or whose port was taken then): refresh(), as on a network change, adds it on the same port. */
  private async addSix(open: Open): Promise<void> {
    const host = open.mode === 'lan' && !open.six ? this.hostsFor(open.mode).find(isIPv6) : undefined;
    const server = host ? await this.beside(host, open.port, open.mode) : undefined;
    if (!server) return;
    if (this.closed || this.open !== open) { server.close(); return; }
    open.servers.push(server);
    open.six = true;
    this.deps.log().info('peer listener open on IPv6 too', { port: open.port });
    this.fillGap();
  }

  /** Listen addresses: 0.0.0.0 (and '::' while this PC has a global IPv6 address) for 'lan', this PC's tailnet IPv4 addresses for 'tailscale'. */
  private hostsFor(mode: PeerListenMode): string[] {
    try {
      if (this.deps.hosts) return this.deps.hosts(mode);
      return mode === 'lan' ? ['0.0.0.0', ...(globalIpv6(this.deps.interfaces).length ? ['::'] : [])] : lanAddresses(this.deps.interfaces).tailnet;
    } catch { return []; }
  }

  private async listen(mode: PeerListenMode, configured: number, key: string, hosts: string[]): Promise<void> {
    if (!hosts.length) return this.fail(mode, key, 'NO_TAILNET');
    const log = this.deps.log();
    try {
      const { servers, port, busy, six } = await this.bind(hosts, configured, mode);
      if (this.closed) { for (const server of servers) server.close(); return; }
      this.open = { mode, port, key, servers, six };
      this.lastPort = port;
      this.failedKey = undefined;
      reportPort(log, 'peer listener', configured, { port, busy });
      log.info('peer listener open', { hosts, port });
      this.set({ status: 'open', mode, port });
      if (mode === 'lan') void (this.keeper?.start(port) ?? Promise.resolve()).then(() => { if (!this.keeper?.url() && this.open?.port === port) this.fillGap(); });
      for (const listener of this.openListeners) {
        try { listener(); } catch (error) { log.warn('peer listener open hook failed', { error: errorText(error) }); }
      }
    } catch (error) {
      log.warn('peer listener could not open', { port: configured, code: codeOf(error) });
      this.fail(mode, key, codeOf(error));
    }
  }

  /**
   * The pinhole only while the mapping leaves its gap: no public IPv4 (DS-Lite, carrier NAT, no NAT-PMP/UPnP, or a router
   * that just lost it) leaves the IPv6 way; once the router maps again it goes. Never without a listener of this PC on
   * IPv6: the router would let the internet in to whatever else answers on that port. The same gap has this PC ask for its
   * public IPv4 address: the person may have set the forward by hand.
   */
  private fillGap(): void {
    const open = this.open?.mode === 'lan' && !this.keeper?.url() ? this.open : undefined;
    if (open?.six) void this.holes?.start(open.port);
    else void this.holes?.stop();
    if (open) void this.seen?.start(open.port);
    else void this.seen?.stop();
  }

  /**
   * The remembered fallback first, then the configured port, then any free port; further hosts share it. 29.11.2026: the
   * fallback first – like the runtime port (listen.ts) –, so each company on one PC keeps its own port whichever starts
   * first; configured first had the companies swap 47812 and their fallbacks on every restart, and a phone or PC dialing
   * the port it stored reached another company's listener.
   */
  private async bind(hosts: string[], configured: number, mode: PeerListenMode): Promise<{ servers: Server[]; port: number; busy: number[]; six: boolean }> {
    const remembered = configured > 0 ? this.deps.remember?.get(configured) : undefined;
    const ports = [...new Set([remembered ?? configured, configured, configured > 0 ? 0 : configured])];
    let first: { server: Server; port: number } | undefined;
    let lastError: unknown;
    const busy: number[] = [];
    for (const port of ports) {
      try { first = await this.listenRetrying(hosts[0], port, mode); break; } catch (error) {
        if (!isBusy(error)) throw error;
        lastError = error;
        busy.push(port);
      }
    }
    if (!first) throw lastError;
    if (configured > 0 && first.port !== configured && first.port !== remembered) this.deps.remember?.set(first.port, configured);
    const servers = [first.server];
    let six = isIPv6(hosts[0]);
    for (const host of hosts.slice(1)) {
      const server = await this.beside(host, first.port, mode);
      if (!server) continue;
      servers.push(server);
      six ||= isIPv6(host);
    }
    return { servers, port: first.port, busy, six };
  }

  /** A further address on the port that is already open; undefined when it cannot listen there. */
  private async beside(host: string, port: number, mode: PeerListenMode): Promise<Server | undefined> {
    const server = this.routes.createServer(mode);
    // '::' beside 0.0.0.0 on the same port: IPv6 only, so it never collides with the IPv4 socket (B-078).
    try { await listenOn(server, host, port, host === '::'); return server; } catch (error) {
      server.close();
      this.deps.log().warn('peer listener skipped an address', { host, code: codeOf(error) });
      return undefined;
    }
  }

  /** One port; the port this listener just gave up gets a few short retries (it is still closing). */
  private async listenRetrying(host: string, port: number, mode: PeerListenMode): Promise<{ server: Server; port: number }> {
    const waits = port > 0 && port === this.lastPort ? [0, 50, 250, 1_000] : [0];
    let lastError: unknown;
    for (const wait of waits) {
      if (wait) await delay(wait, undefined, { ref: false });
      const server = this.routes.createServer(mode);
      try { return { server, port: await listenOn(server, host, port) }; } catch (error) {
        server.close();
        if (!isBusy(error)) throw error;
        lastError = error;
      }
    }
    throw lastError;
  }

  /** Stops accepting; established peer sockets and requests in flight stay until they end. */
  private stopListening(): void {
    const open = this.open;
    if (!open) return;
    this.open = undefined;
    void this.keeper?.stop();
    void this.holes?.stop();
    void this.seen?.stop();
    for (const server of open.servers) {
      this.draining.add(server);
      server.once('close', () => this.draining.delete(server));
      server.close();
    }
    this.deps.log().info('peer listener closed', { port: open.port });
  }

  private fail(mode: PeerListenMode, key: string, code: string): void {
    this.failedKey = key;
    this.set({ status: 'error', mode, error: code });
  }

  private set(next: Omit<PeerListenerState, 'addresses'>): void {
    const before = this.current;
    this.current = next;
    if (before.status === next.status && before.mode === next.mode && before.port === next.port && before.error === next.error) return;
    this.announce();
  }

  /** Tells the change listeners the current state (the self device row and the linked PCs follow). */
  private announce(): void {
    const state = this.state();
    for (const listener of this.changeListeners) {
      try { listener(state); } catch (error) { this.deps.log().warn('peer listener change hook failed', { error: errorText(error) }); }
    }
  }

  private config(): { mode: PeerMode; port: number } {
    try {
      const { mode, port } = this.deps.config();
      const valid = mode === 'lan' || mode === 'tailscale' || mode === 'off';
      return { mode: valid ? mode : 'lan', port: Number.isInteger(port) && port >= 0 && port < 65536 ? port : DEFAULT_PEER_PORT };
    } catch {
      return { mode: 'off', port: DEFAULT_PEER_PORT }; // settings unreadable: stay closed
    }
  }
}
