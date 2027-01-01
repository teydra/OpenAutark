// A new device joins from a network that shows every destination another outside port (many mobile and company networks):
// its packets come from a port this PC never sent to, so the router here drops them and no direct way forms. A port the
// router keeps open for the try's own UDP socket lets them in; ICE still answers only who knows this try's password.
// Only the device that asks to join needs it: each of its tries gets a port of its own, which closes when the try or its
// channel ends. After a crash or a power cut the router closes it by itself, within LEASE_S.
// The other side is told the port only if the router's outside address is one STUN saw as well. A PC behind a VPN would
// otherwise give away the address its VPN hides; behind a second router the port would lead nowhere.
// Owns: when such a port opens and closes, and the line about it in the answer. The router itself: http/portmap.ts.
// Never: opens a port for a device this PC knows, or while `on` says no; writes an address into the log.
import { isIPv4 } from 'node:net';
import type { RTCPeerConnection } from 'werift';
import type { Logger } from '../../contracts.ts';
import { PortKeeper, PortMap, type FoundRouter } from '../../http/portmap.ts';

/** How long the router keeps a port nobody renews, in seconds. */
export const LEASE_S = 120;
/** An answer waits this long for the router, counted from the request to it; meanwhile STUN is asked anyway. */
const WAIT_MS = 800;
/** After a router that opened nothing, this long no try asks it again. */
const REST_MS = 60_000;
const LONGEST_MS = 10 * 60_000;
/** Open at once. A device that tries again has given up its try before, so the oldest makes room. */
const MOST = 2;

export interface JoinDoor {
  /** The answer as the other side gets it: with the router's port once that is known. */
  told(sdp: string): Promise<string>;
  close(): void;
}
/** Asked before the connection gathers its addresses. */
export type OpenJoinDoor = (pc: Pick<RTCPeerConnection, 'onIceCandidate'>) => JoinDoor | undefined;

interface JoinDoorsDeps {
  log: Logger;
  /** Other devices may reach this PC. */
  on(): boolean;
  map: Pick<PortMap, 'map'>;
  now?: () => number;
  waitMs?: number;
}

export const joinPortMap = (log: () => Logger, found: FoundRouter): PortMap => new PortMap({ log, found, protocol: 'UDP', lease: LEASE_S, title: 'Autark join' });

export class JoinDoors {
  private readonly deps: JoinDoorsDeps;
  private readonly doors = new Set<JoinDoor>();
  private restUntil = 0;

  constructor(deps: JoinDoorsDeps) { this.deps = deps; }

  readonly open: OpenJoinDoor = (pc) => {
    if (!this.deps.on() || this.now() < this.restUntil) return undefined;
    if (this.doors.size >= MOST) this.doors.values().next().value!.close();
    const { log, map, waitMs = WAIT_MS } = this.deps;
    let opening: Promise<void> | undefined;
    let late: Promise<unknown> | undefined;
    let seen: ReadonlySet<string> | undefined;
    let closed = false;
    const keeper = new PortKeeper(map, () => fits());
    const close = () => {
      if (closed) return;
      closed = true;
      clearTimeout(longest);
      this.doors.delete(door);
      void keeper.stop();
    };
    /** The router's address and port, once both it and STUN have spoken and agree. */
    const fits = (): URL | undefined => {
      const url = keeper.url();
      if (closed || !url || !seen) return undefined;
      const outside = new URL(url);
      if (seen.has(outside.hostname)) return outside;
      log.info('join door', { result: 'the internet sees another address' });
      close();
      return undefined;
    };
    pc.onIceCandidate.subscribe((candidate) => {
      const own = OWN.exec(candidate?.candidate ?? '');
      if (closed || opening || !own || !isIPv4(own[1])) return;
      const asked = this.now();
      late = new Promise((resolve) => { setTimeout(resolve, waitMs).unref?.(); });
      opening = keeper.start(Number(own[2])).then(() => {
        if (closed) return;
        const open = keeper.url() !== undefined;
        log.info('join door', { result: open ? 'open' : 'no router opened one', ms: this.now() - asked });
        if (open) return;
        this.restUntil = this.now() + REST_MS;
        close();
      });
    });
    const longest = setTimeout(close, LONGEST_MS);
    longest.unref?.();
    const door: JoinDoor = {
      close,
      told: async (sdp) => {
        seen = new Set(outsideLines(sdp).map(({ ip }) => ip));
        await Promise.race([opening, late]);
        const outside = fits();
        return outside ? withPort(sdp, outside.hostname, Number(outside.port)) : sdp;
      },
    };
    this.doors.add(door);
    return door;
  };

  private now(): number { return this.deps.now?.() ?? Date.now(); }
}

/** An address of this PC itself. werift 0.27 fills only the line; the fields its types promise are null. */
const OWN = /^(?:candidate:)?\S+ 1 udp \d+ (\S+) (\d+) typ host\b/i;
const OUTSIDE = /^a=candidate:(\S+) (\d+) udp (\d+) (\S+) (\d+) typ srflx\b/i;
interface OutsideLine { line: string; foundation: string; component: string; priority: number; ip: string; port: number }

function outsideLines(sdp: string): OutsideLine[] {
  return sdp.split('\r\n').flatMap((line) => {
    const found = OUTSIDE.exec(line);
    return found && isIPv4(found[4]) ? [{ line, foundation: found[1], component: found[2], priority: Number(found[3]), ip: found[4], port: Number(found[5]) }] : [];
  });
}

/** One more candidate beside the one STUN gave. Its foundation is its own, so its check does not wait for the other's. */
function withPort(sdp: string, ip: string, port: number): string {
  const same = outsideLines(sdp).filter((each) => each.ip === ip);
  if (!same.length || same.some((each) => each.port === port)) return sdp;
  const { line, foundation, component, priority } = same[0];
  const own = `${foundation.startsWith('0') ? '1' : '0'}${foundation.slice(1)}`;
  const added = line.replace(OUTSIDE, `a=candidate:${own} ${component} udp ${priority - 1} ${ip} ${port} typ srflx`);
  return sdp.replace(line, `${added}\r\n${line}`);
}
