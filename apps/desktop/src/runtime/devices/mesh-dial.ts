// One dial to a linked PC: its routes in their order (reach.ts), the handshake, and what a person reads when nothing opened.
// Beside the mesh's own dials the relays open sockets to the same PC (`linkOver`, rendezvous/meet.ts). Whoever waits for a
// slow dial gets the link that comes up meanwhile, whichever side or way it came from (`arrived`).
// Owns: MeshDial (dial, linkOver, answers, arrived), the 'unavailable' error of a dial and its sentence, the log line 'peer
// dialed'. Never: retries (mesh.ts connect, mesh-retry.ts), or decides which of two links stays (mesh-direct.ts meet).

import { WorkforceError } from '../../shared/errors.ts';
import type { Signer } from '../../shared/link/index.ts';
import type { Logger } from '../contracts.ts';
import type { SecureChannel, SocketLike } from './channel.ts';
import { openChannel, type Via, type Ways } from './reach.ts';
import type { DeviceRecord } from './repo.ts';
import type { RpcPeer } from './rpc-peer.ts';

/** The mesh as this file sees it. */
export interface DialHost {
  /** This PC's device id. */
  me: string;
  log: Logger;
  signer(): Signer;
  /** The row of a PC the mesh links with; it throws for any other. */
  wanted(deviceId: string): DeviceRecord;
  ways(record: DeviceRecord): Ways;
  /** The peer of the link that is up. */
  live(deviceId: string): RpcPeer | undefined;
  peerOf(deviceId: string, channel: SecureChannel, via: Via): RpcPeer;
  /** Makes `peer` the link and returns the one that stays (mesh.ts attach). */
  attach(deviceId: string, peer: RpcPeer, dialer: string, via?: Via): RpcPeer;
  /** That PC refused this one and said this (unchecked); true: it was believed. */
  refused(said: unknown): Promise<boolean>;
  /** It answers on the relays, but no way to it opened. */
  blocked(record: DeviceRecord): boolean;
}

export class MeshDial {
  private readonly host: DialHost;
  private readonly waiting = new Map<string, (peer: RpcPeer) => void>();

  constructor(host: DialHost) { this.host = host; }

  /** Every route once; the link that comes up meanwhile ends the wait. One dial per PC at a time (mesh.ts connect). */
  dial(record: DeviceRecord): Promise<RpcPeer> {
    const { id } = record, ways = this.host.ways(record);
    const arrival = new Promise<RpcPeer>((resolve) => { this.waiting.set(id, resolve); });
    return Promise.race([arrival, this.over(record, ways.routes, ways.way, () => Boolean(this.host.live(id)))]).finally(() => this.waiting.delete(id));
  }

  /** A link to that PC is up (mesh.ts attach). */
  arrived(deviceId: string, peer: RpcPeer): void { this.waiting.get(deviceId)?.(peer); }

  /** One try over a way opened beside the dials. It may take over from the link that stood as the try began; one that came up since stays. */
  async linkOver(deviceId: string, open: () => Promise<SocketLike & { way?: Via }>, via: Via = 'rtc'): Promise<RpcPeer> {
    const before = this.host.live(deviceId);
    let way = via; // a data channel says whether it runs through a PC (rtc-socket.ts)
    return this.over(this.host.wanted(deviceId), [async () => { const socket = await open(); way = socket.way ?? via; return socket; }], () => way, () => { const now = this.host.live(deviceId); return Boolean(now && now !== before); });
  }

  /** Whether that PC answers over the link that stands; false: none does. */
  async answers(deviceId: string, timeoutMs: number): Promise<boolean> {
    const peer = this.host.live(deviceId);
    return Boolean(peer && await peer.call('ping', null, { timeoutMs }).then(() => true, () => false));
  }

  /** `refused`: a socket opened and the other PC closed it before answering the handshake – it does not accept this PC. */
  private async over(record: DeviceRecord, routes: Ways['routes'], wayOf: () => Via, stale: () => boolean): Promise<RpcPeer> {
    const { host } = this, deviceId = record.id;
    const result = await openChannel(routes, host.signer(), record.fingerprint, stale);
    if ('stale' in result) {
      const peer = host.live(deviceId);
      if (peer) return peer; // the link that came up meanwhile stays
    } else if ('channel' in result) {
      const way = wayOf(), peer = host.attach(deviceId, host.peerOf(deviceId, result.channel, way), host.me, way);
      if (peer.channel === result.channel) host.log.info('peer dialed', { deviceId, way }); // accepted links log 'peer connected' (http/peer.ts)
      return peer;
    }
    const { error, said, ...ended } = 'stale' in result ? { refused: false, error: new Error('the link that came up meanwhile closed again'), said: [] } : result;
    let { refused } = ended;
    for (const text of said) if (await host.refused(text)) { refused = true; break; } // each until one is believed: a wrong device may have said the first
    const message = host.blocked(record) ? `Can't reach ${record.name}. It is on, but the two networks block each other.` : `${record.name} is off or offline.`;
    throw new WorkforceError('unavailable', message, { cause: error, details: { deviceId, reachable: false, ...(refused ? { refused } : {}) } }); // connect logs it
  }
}
