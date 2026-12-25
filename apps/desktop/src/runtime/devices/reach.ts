// How a linked PC is reached: the address list a PC advertises (merge), the first socket of several
// dials, and one handshake over the routes in order (direct addresses at once, then a tunnel).
// Owns: seenText, mergeAddresses with addressesPatch (what a linked PC's device.addresses changes), firstOpen, openChannel, the MeshMeeting and MeshCompany shapes. Never: stores anything, retries, or knows
// the mesh's links – devices/mesh.ts decides what to do with the channel or the refusal.

import { WorkforceError } from '../../shared/errors.ts';
import type { DeviceCaps, DeviceHold } from '../../shared/model/devices.ts';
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
  /** The addresses the server saw that PC on (dialed together with the stored ones). */
  addresses(device: DeviceRecord): string[];
  /** 18.11.2026: a WebRTC data channel straight to that PC, agreed on through the server (rendezvous/pc-rtc.ts);
   * undefined when there is no try now (off, failed lately, not there). */
  rtc?(device: DeviceRecord): Promise<SocketLike> | undefined;
  /** A tunnel through the server – the last fallback; undefined when that PC is not there. */
  tunnel(device: DeviceRecord): Promise<SocketLike> | undefined;
}

/** identity-sync P5: the company's part of a link (runtime/company) – this device's signed rows for the hello, trust by a row, and removals (company/removed.ts). */
export interface MeshCompany {
  rows(): readonly unknown[];
  /** True when the device with this key and id, unknown here, showed a row of a device in my list (now taken). */
  admit(rows: unknown[], key: string, claimedId: string): Promise<boolean>;
  /** What a refused device that claims this key is told; `app`: the version it names. */
  refusal?(key: string, app?: string): object | undefined;
  /** Another device refused this one and said this (unchecked); true: it was believed. */
  refused?(said: unknown): Promise<boolean>;
  /** This device was removed from the company: it links with no PC. */
  removed?(): boolean;
  /** The PC with this key is held here: no link with it, until it is let go (company/held-links.ts). */
  held?(key: string): boolean;
  /** What a person reads of a device that is held here (company/held-view.ts); undefined: it is not. */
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
 * (including a broken tunnel) is retryable. A 'not_found' from the handshake is thrown. `said`: what the routes that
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
    // Only an explicit refusal (4003) stops retries; tunnels without close codes can fail in transit.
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
