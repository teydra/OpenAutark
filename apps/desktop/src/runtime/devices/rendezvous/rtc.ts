// Guards shared by desktop direct data channels, including incoming mobile links.
// werift runs with exactly the settings' STUN list (iceUseDefaultStunServer false: never Google behind an empty list), UDP
// only. A candidate on loopback, 0/8, link-local, multicast, broadcast/reserved or a port below 1024 is dropped – in an
// SDP, after an mDNS name resolved (pair filter) and as a check's source (no answer, no peer-reflexive pair) – so the far
// end can't aim this PC's checks into its own network. werift hands DTLS every datagram that is not STUN, from any
// address – one forged packet ended a way in the fuzz test – so its sockets take data only from the far end of a checked
// pair (onlyFromPairs), as libwebrtc does; werift's SCTP receive runs without a catch, so one throw there would restart
// the runtime and end every agent's turn – it is caught and ends that try (guardSctp). Without either guard (another
// werift version) a way makes no offer and no answer (Noah's review 16.11.2026: fail-closed).
// Each router lets the other side in only once its own PC has sent something out, and the two start seconds apart: with
// patientChecks a check goes on for as long as the try lasts (29.12.2026; werift gives each up after 1.5 s).
// Through a PC that passes on (pass.ts) a try has a login there, over UDP and TCP; what comes that way meets the same guard.
// Limits (Noah 16.11.2026): ≤ 8 peer connections, ≤ 32 candidates per try, at most 6 failed or pending tries per peer in 10 minutes.
// Owns: these guards and limits. Never: signalling, trust (the handshake on the data channel) or a peer connection's life.

import net from 'node:net';
import type { RTCPeerConnection } from 'werift';
import type { Pass } from '../../../shared/link/find/messages.ts';
import { DEFAULT_STUN } from '../../../shared/model/relay.ts';
import type { DeviceSettings } from '../../../shared/model/system.ts';
import { addressOf, phoneNets } from '../phone-nets.ts';

export const MAX_CANDIDATES = 32;
export const MAX_CONNECTIONS = 8;
/** Seconds the offer waits for the STUN servers' answers. */
const STUN_WAIT_S = 2;
/** Failed or pending tries per peer in a window: a peer that starts again right after every end makes no loop of STUN and check packets. */
export const MAX_TRIES = 6;
export const TRIES_WINDOW_MS = 10 * 60_000;

/** Addresses a candidate never makes this PC send to: its own and its network's special ranges. */
const BLOCKED = new net.BlockList();
for (const [address, prefix] of [['0.0.0.0', 8], ['127.0.0.0', 8], ['169.254.0.0', 16], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) BLOCKED.addSubnet(address, prefix, 'ipv4');
for (const [address, prefix] of [['::', 96], ['64:ff9b::', 96], ['fe80::', 10], ['ff00::', 8]] as const) BLOCKED.addSubnet(address, prefix, 'ipv6');
// (IPv4-mapped IPv6 addresses are checked against the IPv4 ranges by BlockList itself.)

/** An address and port this PC sends ICE checks to: an IP outside the blocked ranges, port 1024 and up. */
export function allowedAddress(host: string, port: number): boolean {
  const family = net.isIP(host);
  return family !== 0 && Number.isInteger(port) && port >= 1024 && port <= 65535 && !BLOCKED.check(host, family === 6 ? 'ipv6' : 'ipv4');
}

/** The type (host, srflx, prflx, relay) of a UDP candidate line this PC takes, else undefined. An mDNS name passes here;
 * the address it resolves to meets allowedAddress in the pair filter. */
export function allowedCandidate(line: string): string | undefined {
  if (line.length > 512) return undefined;
  const parts = line.trim().replace(/^a=/, '').split(/\s+/);
  if (parts.length < 8 || !parts[0].startsWith('candidate:') || parts[2].toLowerCase() !== 'udp' || parts[6] !== 'typ') return undefined;
  const [address, port] = [parts[4], Number(parts[5])];
  const ok = /^[a-z0-9-]{1,64}\.local$/i.test(address) ? Number.isInteger(port) && port >= 1024 && port <= 65535 : allowedAddress(address, port);
  return ok && /^(host|srflx|prflx|relay)$/.test(parts[7]) ? parts[7] : undefined;
}

/** The STUN list this PC uses (settings.devices.stun), or undefined while the WebRTC way is off (devices.rtc false). */
export const rtcStun = (devices: DeviceSettings): readonly string[] | undefined => (devices.rtc === false ? undefined : devices.stun ?? DEFAULT_STUN);

/** This phone's own addresses, which werift cannot see there (phone-nets.ts), without those that lead nowhere; [] on a PC: werift reads them itself. */
const phoneHosts = (): string[] => (phoneNets()?.list() ?? []).flatMap((net) => net.addresses.map((text) => addressOf(text)?.address ?? '').filter((address) => allowedAddress(address, 1024)));

/** werift's settings for one try: exactly these STUN servers, the login at a PC that passes on if there is one, the address filters. */
export function peerConfig(stun: readonly string[], pass?: Pass) {
  if (stun.some((url) => !/^stun:/i.test(url))) throw new Error('Only STUN servers may be used for a direct channel.');
  const hosts = phoneHosts();
  return {
    ...(hosts.length ? { iceAdditionalHostAddresses: hosts } : {}),
    iceServers: [...(stun.length ? [{ urls: [...stun] }] : []), ...(pass ? [{ urls: [...pass.urls], username: pass.user, credential: pass.word }] : [])],
    iceUseDefaultStunServer: false, // werift's default falls back to stun.l.google.com behind an empty list
    iceUseTcp: false,
    iceStunGatherTimeout: STUN_WAIT_S,
    iceFilterCandidatePair: (pair: { remoteCandidate: { host: string; port: number } }) => allowedAddress(pair.remoteCandidate.host, pair.remoteCandidate.port),
    iceFilterStunResponse: (_message: unknown, [host, port]: readonly [string, number]) => allowedAddress(host, port),
  };
}

/** A check is sent again after 50 ms, then after twice as long each time: 8 times are 25 s, longer than a try (pc-rtc.ts DIAL_MS). */
const CHECK_AGAIN = 8;

/** The checks of `pc` go on until its try ends. Called before they start; where werift's insides are elsewhere they stay short. */
export function patientChecks(pc: RTCPeerConnection): void {
  type Options = { retransmissions?: number };
  const ice = pc.iceTransports[0]?.connection as unknown as { checkRequestOptions?(...args: unknown[]): Options } | undefined;
  if (typeof ice?.checkRequestOptions !== 'function') return;
  const own = ice.checkRequestOptions.bind(ice);
  ice.checkRequestOptions = (...args) => { const options = own(...args); return options.retransmissions ? { ...options, retransmissions: CHECK_AGAIN } : options; };
}

/** Most a try with a login waits for its addresses, and how much longer once the PC that passes on has given one. */
const GATHER_MS = 4_000;
const GATHERED_MS = 500;

/** With a login some of its addresses never answer (the PC's home address from outside, UDP where only TCP passes), and
 * werift waits 14 s for each: this ends the wait. An address that comes later is still used, the other side just is not told. */
export function shortGathering(pc: RTCPeerConnection): void {
  type Gathered = Promise<{ type?: string } | undefined>;
  const ice = pc.iceTransports[0]?.connection as unknown as { getCandidatePromises?(...args: unknown[]): Gathered[] } | undefined;
  if (typeof ice?.getCandidatePromises !== 'function') return;
  const own = ice.getCandidatePromises.bind(ice);
  ice.getCandidatePromises = (...args) => {
    const all = own(...args);
    const enough = new Promise<undefined>((resolve) => {
      const stop = (ms: number) => { setTimeout(resolve, ms, undefined).unref?.(); };
      stop(GATHER_MS);
      for (const one of all) one.then((got) => { if (got?.type === 'relay') stop(GATHERED_MS); }, () => undefined);
    });
    return all.map((one) => Promise.race([one, enough]));
  };
}

type Receive = (data: Buffer, addr: [string, number]) => void;
/** A socket of werift: its own one has datagramReceived, a login at a PC that passes on handleStunMessage. */
interface IceProtocol { datagramReceived?: Receive; handleStunMessage?: Receive }
/** The part of werift's ICE connection onlyFromPairs reaches into (werift is pinned exactly; the fuzz test checks it). */
interface IceInternals {
  checkList: Array<{ protocol: unknown; state: number; requestsReceived?: number; remoteCandidate: { host: string; port: number } }>;
  protocols: IceProtocol[];
  /** Every socket passes here once, also one that comes after the gathering. */
  ensureProtocol(protocol: IceProtocol): void;
}
const SUCCEEDED = 3; // werift's CandidatePairState.SUCCEEDED

/** Each ICE socket of `pc` passes on data (DTLS) only from an address that sent an authenticated check or answered one;
 * STUN (first byte 0–3) goes on to werift's own checks. False: werift's insides are not where they were. */
export function onlyFromPairs(pc: RTCPeerConnection): boolean {
  const ice = pc.iceTransports[0]?.connection as unknown as Partial<IceInternals> | undefined;
  if (!Array.isArray(ice?.checkList) || !Array.isArray(ice.protocols) || typeof ice.ensureProtocol !== 'function') return false;
  const pairs = ice.checkList;
  const guard = (protocol: IceProtocol): boolean => {
    const at = (['datagramReceived', 'handleStunMessage'] as const).find((name) => typeof protocol[name] === 'function');
    if (!at) return false;
    const receive = protocol[at]!.bind(protocol);
    protocol[at] = (data, addr) => {
      if (data[0] < 4 || pairs.some((pair) => pair.protocol === protocol && pair.remoteCandidate.host === addr[0] && pair.remoteCandidate.port === addr[1] && (pair.state === SUCCEEDED || (pair.requestsReceived ?? 0) > 0))) receive(data, addr);
    };
    return true;
  };
  const ensure = ice.ensureProtocol.bind(ice);
  ice.ensureProtocol = (protocol) => { if (!guard(protocol)) throw new Error('a socket that could not be guarded'); ensure(protocol); };
  return ice.protocols.every(guard);
}

/** The part of werift's SCTP transport guardSctp reaches into: its association and the call that replaces it. */
interface SctpInternals { sctp?: object; bindAssociation?: (...args: unknown[]) => unknown }
const sctpThrows = new WeakMap<object, (error: unknown) => void>();
const GUARDED = Symbol('autark.sctpGuard');

/** werift's SCTP receive (handleData, called without a catch) answers a throw with `onThrow` instead of a rejection that
 * would end the runtime – on the association of `pc` and on any it binds later. False: werift's insides are elsewhere. */
export function guardSctp(pc: RTCPeerConnection, onThrow: (error: unknown) => void): boolean {
  const transport = (pc as unknown as { sctpTransport?: SctpInternals }).sctpTransport;
  const sctp = transport?.sctp as { handleData?: unknown } | undefined;
  const proto = sctp ? (Object.getPrototypeOf(sctp) as Record<string | symbol, unknown>) : undefined;
  if (!transport || !sctp || !proto || typeof proto.handleData !== 'function' || typeof transport.bindAssociation !== 'function') return false;
  if (!proto[GUARDED]) { // once per process: every SCTP association of werift goes through its class's handleData
    const handle = proto.handleData as (this: object, data: Buffer) => Promise<unknown>;
    proto.handleData = async function guarded(this: object, data: Buffer) {
      try { return await handle.call(this, data); } catch (error) { sctpThrows.get(this)?.(error); return undefined; }
    };
    proto[GUARDED] = true;
  }
  sctpThrows.set(sctp, onThrow);
  const bind = transport.bindAssociation.bind(transport);
  transport.bindAssociation = (...args: unknown[]) => { const result = bind(...args); if (transport.sctp) sctpThrows.set(transport.sctp, onThrow); return result; };
  return true;
}

/** An SDP without its candidate lines, and those lines (they take the same filter as trickled ones). */
export function splitCandidates(sdp: string): { description: string; candidates: string[] } {
  const lines = sdp.split(/\r?\n/);
  const candidates = lines.filter((line) => line.startsWith('a=candidate:')).map((line) => line.slice(2));
  const description = lines.filter((line) => !line.startsWith('a=candidate:') && line !== 'a=end-of-candidates').join('\r\n');
  return { description, candidates };
}
