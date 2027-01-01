// Owns: a single direct, ordered autark channel. The meeting server gets a complete
// data-only offer and answer; it never sees the channel, its handshake or its data.
// The channel alone proves nothing. Its user must check the pinned key or sealed exchange.
// With a `pass` it may also run through a company PC that passes on (pass.ts).
import type { RTCPeerConnection, RTCDataChannel } from 'werift';
import type { Pass } from '../../../shared/link/find/messages.ts';
import type { Logger } from '../../contracts.ts';
import type { JoinDoor, OpenJoinDoor } from './join-door.ts';
import { RtcSocket } from './rtc-socket.ts';
import { allowedCandidate, guardSctp, MAX_CANDIDATES, MAX_CONNECTIONS, MAX_TRIES, onlyFromPairs, patientChecks, peerConfig, shortGathering, splitCandidates, TRIES_WINDOW_MS } from './rtc.ts';

export const MAX_PC_SDP = 14 * 1024;
export const DIAL_MS = 15_000;
const LOST_MS = 5_000;
export interface PcRtcDeps {
  log: Logger;
  stun(): readonly string[] | undefined;
  now?: () => number;
  dialMs?: number;
  /** Only devices of a list reach this one (meet.ts), each with one try at a time: so many tries at once, however many links stand; their starts are not counted. */
  listed?: number;
}
type Offer = (sdp: string, signal: AbortSignal) => Promise<string>;
interface Answer {
  sdp: string;
  reply(sdp?: string): boolean;
  accept(socket: RtcSocket): void;
  pass?: Pass;
  /** For a device that joins: a port at this PC's router, open while the try or its channel stands (join-door.ts). */
  door?: OpenJoinDoor;
}

export class PcRtc {
  private readonly deps: PcRtcDeps;
  private readonly live = new Set<RTCPeerConnection>();
  /** Those of `live` that have not opened yet. */
  private readonly tries = new Set<RTCPeerConnection>();
  private readonly doors = new Map<RTCPeerConnection, JoinDoor>();
  private readonly starts = new RtcStarts();
  private readonly stopAll = new AbortController();
  private loading = 0;

  constructor(deps: PcRtcDeps) { this.deps = deps; }
  stop(): void { this.stopAll.abort(); for (const pc of this.live) this.end(pc); }

  dial(offer: Offer, signal?: AbortSignal, pass?: Pass): Promise<RtcSocket> {
    return this.connect(offer, signal, pass);
  }

  answer(fp: string, answer: Answer): void {
    const connected = this.deps.listed ? () => undefined : this.starts.take(fp, this.now());
    if (!connected) { answer.reply(); return; }
    let replied = false;
    void this.connect({ ...answer, reply: (sdp) => { replied = true; return answer.reply(sdp); } }, undefined, answer.pass)
      .then(connected, () => { if (!replied) answer.reply(); });
  }

  private async connect(side: Offer | Answer, signal?: AbortSignal, pass?: Pass): Promise<RtcSocket> {
    const started = this.now();
    const stun = this.deps.stun(), most = this.deps.listed ?? MAX_CONNECTIONS, counted = this.deps.listed ? this.tries : this.live;
    if (stun === undefined || this.loading + counted.size >= most) throw new Error('no direct path (unavailable)');
    this.loading++;
    const { RTCPeerConnection } = await import('werift').finally(() => { this.loading--; });
    const stopped = this.stopAll.signal;
    if (signal?.aborted || stopped.aborted || counted.size >= most) throw new Error('no direct path (cancelled)');
    const pc = new RTCPeerConnection(peerConfig(stun, pass));
    this.live.add(pc);
    this.tries.add(pc);
    return new Promise<RtcSocket>((resolve, reject) => {
      const asking = new AbortController();
      let socket: RtcSocket | undefined;
      let ended = false;
      const clean = () => {
        this.tries.delete(pc);
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        stopped.removeEventListener('abort', abort);
        asking.abort();
      };
      const fail = (why: string, error?: unknown) => {
        if (socket) { socket.close(1006); return; }
        if (ended) return;
        ended = true;
        clean();
        this.end(pc);
        this.deps.log.info('direct rtc', { outcome: why, ms: this.now() - started });
        reject(error ?? new Error(`no direct path (${why})`));
      };
      const abort = () => fail('cancelled');
      const timer = setTimeout(() => fail('timeout'), this.deps.dialMs ?? DIAL_MS);
      timer.unref?.();
      signal?.addEventListener('abort', abort, { once: true });
      stopped.addEventListener('abort', abort, { once: true });
      pc.connectionStateChange.subscribe((state) => { if (!socket && (state === 'failed' || state === 'closed')) fail('failed'); });
      let received = false;
      const channel = (dc: RTCDataChannel) => {
        if (received || dc.label !== 'autark' || !dc.ordered || dc.maxPacketLifeTime != null || dc.maxRetransmits != null) {
          dc.close();
          return fail('channel');
        }
        received = true;
        const open = () => {
          if (ended || socket) return;
          clean();
          socket = new RtcSocket(dc);
          this.keep(pc, socket);
          if (this.opened(pc, 'direct rtc', started)) socket.way = 'pc';
          if (typeof side !== 'function') {
            try { side.accept(socket); } catch { socket.close(); }
          }
          resolve(socket);
        };
        if (dc.readyState === 'open') open(); else dc.stateChanged.subscribe((state) => { if (state === 'open') open(); });
      };
      void (async () => {
        if (typeof side === 'function') channel(pc.createDataChannel('autark', { ordered: true }));
        else {
          pc.onDataChannel.subscribe(channel);
          await this.remote(pc, side.sdp, 'offer', pass);
        }
        if (ended) return;
        const local = typeof side === 'function' ? await pc.createOffer() : await pc.createAnswer();
        if (ended) return;
        patientChecks(pc);
        if (pass) shortGathering(pc);
        // Without STUN nobody can say whether the router's address is the one the internet sees.
        const door = typeof side === 'function' || !stun.length ? undefined : side.door?.(pc);
        if (door) this.doors.set(pc, door);
        await pc.setLocalDescription(local);
        if (ended) return;
        if (!onlyFromPairs(pc) || !guardSctp(pc, () => fail('failed'))) {
          this.deps.log.warn('direct rtc: werift could not be guarded');
          return fail('guard');
        }
        const own = pc.localDescription?.sdp;
        const sdp = own && door ? await door.told(own) : own;
        if (ended) return;
        if (!sdp || Buffer.byteLength(sdp) > MAX_PC_SDP) return fail('description');
        if (typeof side === 'function') {
          const answer = await side(sdp, asking.signal);
          if (!ended) await this.remote(pc, answer, 'answer', pass);
        } else if (!side.reply(sdp)) fail('closed');
      })().catch((error: unknown) => fail('failed', error));
    });
  }

  /** The other side's description: candidates in it pass the same filter as the phone's, at most MAX_CANDIDATES. */
  private async remote(pc: RTCPeerConnection, sdp: unknown, type: 'offer' | 'answer', pass?: Pass): Promise<void> {
    if (typeof sdp !== 'string' || Buffer.byteLength(sdp) > MAX_PC_SDP) throw new Error('bad description');
    const { description, candidates } = splitCandidates(sdp);
    await pc.setRemoteDescription({ type, sdp: description });
    for (const line of candidates.slice(0, MAX_CANDIDATES)) {
      if (['host', 'srflx', ...(pass ? ['relay'] : [])].includes(allowedCandidate(line) ?? '')) await pc.addIceCandidate({ candidate: line, sdpMLineIndex: 0 }).catch(() => undefined);
    }
    await pc.addIceCandidate().catch(() => undefined);
  }

  /** The way stands: the link's socket ends with the peer connection, and the peer connection with the socket. */
  private keep(pc: RTCPeerConnection, socket: RtcSocket): void {
    let lost: ReturnType<typeof setTimeout> | undefined;
    socket.onClose(() => { clearTimeout(lost); this.end(pc); });
    pc.connectionStateChange.subscribe((state) => {
      if (state === 'failed' || state === 'closed') socket.close(1006);
      else if (state === 'disconnected') { lost ??= setTimeout(() => socket.close(1006), LOST_MS); lost.unref?.(); }
      else if (state === 'connected') { clearTimeout(lost); lost = undefined; }
    });
  }

  /** True: it runs through a PC that passes on. */
  private opened(pc: RTCPeerConnection, line: string, started: number): boolean {
    const pair = pc.iceTransports[0]?.getSelectedCandidatePair();
    this.deps.log.info(line, { outcome: 'ok', ms: this.now() - started, local: pair?.local.type ?? undefined, remote: pair?.remote.type ?? undefined });
    return pair?.local.type === 'relay' || pair?.remote.type === 'relay';
  }

  private end(pc: RTCPeerConnection): void {
    if (!this.live.delete(pc)) return;
    this.doors.get(pc)?.close();
    this.doors.delete(pc);
    void pc.close().catch(() => undefined);
  }

  private now(): number { return this.deps.now?.() ?? Date.now(); }
}

// A successful direct pairing needs one new channel per step, up to 37 grant pieces alone.
// Keep the original cap on failed and in-flight starts and bound even successful ones.
const STARTS_PER_MINUTE = 12;
interface Start { at: number; connected: boolean }

export class RtcStarts {
  private readonly peers = new Map<string, Start[]>();

  take(fp: string, now: number): (() => void) | undefined {
    for (const [peer, starts] of this.peers) {
      const live = starts.filter((s) => now - s.at < (s.connected ? 60_000 : TRIES_WINDOW_MS));
      if (live.length) this.peers.set(peer, live); else this.peers.delete(peer);
    }
    const starts = this.peers.get(fp) ?? [];
    if ((!starts.length && this.peers.size >= 256)
      || starts.filter((s) => !s.connected).length >= MAX_TRIES
      || starts.filter((s) => now - s.at < 60_000).length >= STARTS_PER_MINUTE) return;
    const start = { at: now, connected: false };
    starts.push(start);
    this.peers.set(fp, starts);
    return () => { start.connected = true; };
  }
}
