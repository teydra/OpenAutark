// How a linked PC is reached: the address list a PC advertises (merge), the first socket of several
// dials, and one handshake over the routes in order (direct addresses at once, then direct WebRTC).
// Owns: seenText, mergeAddresses with addressesPatch (what a linked PC's device.addresses changes), waysTo (the routes to a linked PC, and what came of each), firstOpen, openChannel, the MeshMeeting and MeshCompany shapes. Never: stores anything, retries, or knows
// the mesh's links – devices/mesh.ts decides what to do with the channel or the refusal.

import { WorkforceError } from '../../shared/errors.ts';
import { isHomeHost } from '../../shared/home-address.ts';
import type { Device, DeviceCaps, DeviceHold } from '../../shared/model/devices.ts';
import { ageText } from '../knowledge/age.ts';
import { REFUSED_CLOSE, connectSecure, type SecureChannel, type SocketLike } from './channel.ts';
import { RefusedError, type Signer } from '../../shared/link/index.ts';
import { validAddress } from './pair-proof.ts';
import type { DeviceRecord } from './repo.ts';
import { staggerWays } from '../flow/stagger.ts';
import { NoWay } from '../flow/ways.ts';

export const MAX_ADDRESSES = 8;
/** How long one address dials alone before the next one starts too (a LAN or a direct tailnet path opens well within it). */
export const STAGGER_MS = 250;

/** The meeting server's ways to a linked PC (devices/rendezvous/service.ts; the mesh dials them). */
export interface MeshMeeting {
  /** 18.11.2026: a WebRTC data channel straight to that PC, agreed on through the server (rendezvous/pc-rtc.ts);
   * undefined when there is no try now (off, failed lately, not there). */
  rtc?(device: DeviceRecord): Promise<SocketLike> | undefined;
  /** Deprecated; ignored even if a legacy hook is supplied. */
  tunnel?(device: DeviceRecord): Promise<SocketLike> | undefined;
  /** 16.1.4: that PC has other addresses, or (no device) the network here changed: a WebRTC try that failed may work now. */
  fresh?(device?: DeviceRecord): void;
}

/** The public relays (rendezvous/meet.ts). They open links to a linked PC by themselves; a dial only waits for what comes of it. */
export interface MeshRelays {
  /** Both have heard each other there once. From then on our server is asked only after the relays failed. */
  known(device: DeviceRecord): boolean;
  /** 'linked', or why no link came up. */
  reach(device: DeviceRecord): Promise<string>;
  /** A person or an agent does something that needs that PC now (NEEDS_PC), and no link stands. */
  needed(device: DeviceRecord): void;
  /** That PC answered on the relays a short time ago, but no way to it opens: it is on, and the networks are in the way. */
  blocked(device: DeviceRecord): boolean;
}

/** What a person or an agent does on another PC. Everything else (sync, marks, cards) waits for the next link and starts no PC. */
export const NEEDS_PC: ReadonlySet<string> = new Set([
  'tools.call', 'files.put', 'computer.preview', 'phoneUse.request', 'calls.peer', 'pane.relay', 'side.pull', 'browser.pull', 'browser.takeover', 'files.path',
]);

/** identity-sync P5: the company's part of a link (runtime/company) – this device's signed rows for the hello, trust by a row, and removals (company/removed.ts). */
export interface MeshCompany {
  rows(): readonly unknown[];
  /** True when the device with this key and id, unknown here, showed a row of a device in my list (now taken). */
  admit(rows: unknown[], key: string, claimedId: string): Promise<boolean>;
  /** What a refused device that claims this key is told; `app`: the version it names. */
  refusal?(key: string, app?: string): object | undefined;
  /** Another device refused this one and said this (unchecked); true: it was believed. */
  refused?(said: unknown): Promise<boolean>;
  /** A legacy add with peer addresses, still waiting for its own signed row. */
  awaitingRow?(): boolean;
  /** This device was removed from the company: it links with no PC. */
  removed?(): boolean;
  /** The PC with this key is held here: no link with it, until it is let go (company/held-links.ts). */
  held?(key: string): boolean;
  /** The signed removals this device shows in its hello. */
  told?(): readonly unknown[];
  /** A PC that is not let in here showed these removals in its hello (unchecked). */
  contrary?(removed: readonly unknown[]): Promise<void>;
  /** What a person reads of a device that is held here, or that they are asked about (company/held-view.ts); undefined: neither. */
  hold?(key: string): DeviceHold | undefined;
}

/** "last seen 5 min ago" for the not-reachable message (agents and the status line read it). */
export function seenText(lastSeenAt: number | undefined, now: number): string {
  if (!lastSeenAt) return 'not seen yet';
  const minutes = Math.floor(Math.max(0, now - lastSeenAt) / 60_000);
  if (minutes < 1) return 'last seen just now';
  if (minutes < 60) return `last seen ${minutes} min ago`;
  return `last seen ${ageText(lastSeenAt, now)}`;
}

/** The sender's own list, then at most one older known address (http(s) only, ≤ 8); an empty list keeps what is known. */
export function mergeAddresses(received: readonly string[], known: readonly string[]): string[] {
  const fresh = [...new Set(received.filter(validAddress))];
  if (!fresh.length) return [...new Set(known.filter(validAddress))].slice(0, MAX_ADDRESSES);
  const older = known.filter((address) => validAddress(address) && !fresh.includes(address)).slice(0, 1);
  return [...fresh, ...older].slice(0, MAX_ADDRESSES);
}

/**
 * What `device.addresses` from a linked PC changes on its row (only what differs): its own list becomes the truth plus at
 * most one older address, and its caps as it sends them (a phone attached to that PC shows in every PC's prompt).
 */
export function addressesPatch(record: Pick<DeviceRecord, 'addresses' | 'caps'>, params: unknown): { addresses?: string[]; caps?: DeviceCaps } {
  const sent = (params ?? {}) as { addresses?: unknown; caps?: unknown };
  const list = Array.isArray(sent.addresses) ? sent.addresses.filter((item): item is string => typeof item === 'string' && validAddress(item)).slice(0, MAX_ADDRESSES) : [];
  const next = mergeAddresses(list, record.addresses);
  const caps = sent.caps && typeof sent.caps === 'object' && !Array.isArray(sent.caps) ? (sent.caps as DeviceCaps) : undefined;
  return {
    ...(JSON.stringify(next) !== JSON.stringify(record.addresses) ? { addresses: next } : {}),
    ...(caps && JSON.stringify(caps) !== JSON.stringify(record.caps) ? { caps } : {}),
  };
}

/** The route a link came over (7-2.4): straight to an address or a direct WebRTC channel. */
export type Via = NonNullable<Device['via']>;

/** The routes to a linked PC in the order they are tried (openChannel), and what came of them. */
export interface Ways {
  routes: Array<() => Promise<SocketLike>>;
  /** The route opened last – the link's. */
  way(): Via;
  /** False: there was nothing to dial (no address, no WebRTC try now). */
  dialed(): boolean;
  /** Each straight way tried and what came of it, for a log line: "home: timeout, router: linked" – kinds and reasons, never an address. */
  tried(linked: boolean): string;
}

/** What a dial to a (valid) address reaches: scheme, host and port (compose/peer-dial.ts sets the path itself). */
const originOf = (address: string): string => new URL(address).origin;

/** The kind of an address: the home network (Tailscale too), IPv6, a public IPv4 (an opening in a router), or a name. */
function kindOf(address: string): 'home' | 'ipv6' | 'router' | 'name' {
  const { hostname } = new URL(address);
  return isHomeHost(hostname) ? 'home' : hostname.startsWith('[') ? 'ipv6' : /^[\d.]+$/.test(hostname) ? 'router' : 'name';
}

/** Why a dial failed, in one word: its message may name the address, so only a system code or a word of mine leaves here. */
function whyOf(error: unknown): string {
  const { code, message = '' } = (error ?? {}) as { code?: unknown; message?: string };
  if (typeof code === 'string' && /^E[A-Z_]+$/.test(code)) return code;
  const [, status] = /server response: (\d{3})/.exec(message) ?? [], [, outcome] = /^no direct path \(([a-z]{1,12})\)$/.exec(message) ?? []; // ws, pc-rtc.ts
  return status ? `http ${status}` : outcome ?? (/time[d-]? ?out/i.test(message) ? 'timeout' : 'failed');
}

/**
 * Direct first: every address that PC told, in its pairing or over a link (one after the other in quick steps, firstOpen), then
 * WebRTC agreed on over the public relays or through the meeting server, without any server data path. Our server is only what
 * the relays fall back on: before the two have heard each other there it is asked at once (that PC may run an older version),
 * later only when the relays failed (`fellBack`). B-087: never this PC's `own`
 * addresses – the same adapter address on both PCs (VirtualBox, a hotspot) or the router's mapped address would reach this
 * PC itself first, and the real socket would close as the loser.
 */
export function waysTo(record: DeviceRecord, own: readonly string[], dial: (address: string, to: string) => Promise<SocketLike>, meeting: MeshMeeting | undefined, relays?: MeshRelays, fellBack?: (reason: string) => void): Ways {
  const mine = new Set(own.filter(validAddress).map(originOf));
  const direct = [...new Set(record.addresses)].filter((address) => validAddress(address) && !mine.has(originOf(address)));
  const routes: Ways['routes'] = [], lost: string[] = [];
  let way: Via = 'direct', dialed = false, opened: string | undefined; // opened: the kind whose socket runs the handshake now
  const trying = async (kind: string, open: () => Promise<SocketLike>): Promise<SocketLike> => {
    dialed = true;
    try { const socket = await open(); opened ??= kind; return socket; } catch (error) { lost.push(`${kind}: ${whyOf(error)}`); throw error; }
  };
  const next = (route: Via) => { way = route; if (opened) lost.push(`${opened}: not taken`); opened = undefined; }; // the handshake over the one before failed
  if (direct.length) routes.push(() => firstOpen(direct.map((address) => () => trying(kindOf(address), () => dial(address, record.fingerprint)))));
  let reason: string | undefined; // why the relays brought no link
  const server = () => {
    next('rtc');
    const open = meeting?.rtc?.(record);
    if (open) { if (reason) fellBack?.(reason); return trying('webrtc', () => open); }
    lost.push('webrtc: not now');
    return Promise.reject(new Error('no direct path'));
  };
  // A link that comes up over the relays ends the whole dial (mesh-dial.ts arrived), so this route never gives a socket.
  const wait = async (): Promise<never> => {
    dialed = true;
    reason = await relays!.reach(record);
    lost.push(`relays: ${reason}`);
    throw new Error(`no link over the relays (${reason})`);
  };
  routes.push(...(!relays ? [server] : relays.known(record) ? [wait, server] : [server, wait]));
  return { routes, way: () => way, dialed: () => dialed, tried: (linked) => [...lost, ...(opened ? [`${opened}: ${linked ? 'linked' : 'not taken'}`] : [])].join(', ') };
}

/** The first socket of several dials that opens (the others close as they open); rejects when all fail. */
export async function firstOpen(opens: Array<() => Promise<SocketLike>>): Promise<SocketLike> {
  // Einfach-Runde 2, point 6: in their order, not all at once – the next dial starts when the one before failed or after
  // STAGGER_MS without a socket (flow/stagger.ts), dials not started yet never start, and the error is the last dial's.
  const ways = opens.map((open, index) => ({ name: `address ${index + 1}`, run: () => open() }));
  try { return (await staggerWays(ways, { staggerMs: STAGGER_MS, drop: (socket) => socket.close() })).value; }
  catch (error) { throw error instanceof NoWay && error.cause !== undefined ? error.cause : error; }
}

/**
 * Opens the routes in order and runs the handshake on the first socket that opens. `refused`: a
 * socket closed with an explicit refusal before answering the handshake. A close without a code
 * (including a broken channel) is retryable. A 'not_found' from the handshake is thrown. `said`: what the routes that
 * refused with a reason said (RefusedError), at most one each, in their order. Nobody has checked it, so it does not count
 * as `refused` by itself, and every other route is still tried: a wrong device may answer at an old address.
 */
export async function openChannel(
  routes: Array<() => Promise<SocketLike>>, signer: Signer, fingerprint: string, stale?: () => boolean,
): Promise<{ channel: SecureChannel } | { stale: true } | { refused: boolean; error: unknown; said: unknown[] }> {
  let error: unknown;
  let refused = false;
  const said: unknown[] = [];
  for (const open of routes) {
    let socket: SocketLike;
    try { socket = await open(); } catch (failure) { error = failure; continue; }
    // B-087: a link came up meanwhile (the other PC dialed in while this slow dial was on its way): no second
    // handshake – it would only replace that link and cut the calls it carries.
    if (stale?.()) { socket.close(); return { stale: true }; }
    let answered = false;
    let closedUnanswered = false;
    socket.onMessage(() => { answered = true; });
    // Only an explicit refusal (4003) stops retries; connections without close codes can fail in transit.
    socket.onClose((code) => { if (!answered && code === REFUSED_CLOSE) closedUnanswered = true; });
    try {
      const channel = await connectSecure(socket, signer, fingerprint);
      (socket as { trusted?: () => void }).trusted?.(); // a data channel (rtc-socket.ts) lifts its pre-handshake caps
      return { channel };
    } catch (failure) {
      if (failure instanceof WorkforceError && failure.code === 'not_found') throw failure;
      socket.close();
      refused ||= closedUnanswered;
      if (failure instanceof RefusedError) said.push(failure.said);
      error = failure;
    }
  }
  return { refused, error, said };
}
