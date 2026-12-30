// Owns: Pairing and My ID over a connected, ordered data channel, never over the introduction service.
// An introduction tells us which key to match and a source tag to count. Neither admits a device:
// the existing pairing code and My ID desk still check the proofs and decide.
import { WorkforceError } from '../../../shared/errors.ts';
import { PAIR_INFO, answerTalk, openJson, sealJson, toBox, type Box } from '../../../shared/link/index.ts';
import { realTimers, type Timers } from '../../flow/timers.ts';
import { DirectWire, only, record, refused, word, type Frame } from './direct-wire.ts';
import { pairIn } from './relay-pair.ts';
import type { RelayClientDeps, RelayEvents, RelayPeer } from './relay-shapes.ts';
import { FINGERPRINT, MAX_INCOMING, OPEN_TIMEOUT_MS, SOURCE_TAG, keyOf } from './relay-wire.ts';
import { MAX_EARLY, type RtcSocket } from './rtc-socket.ts';
import type { Talk } from './talk.ts';

interface Deps {
  events: RelayEvents;
  log: RelayClientDeps['log'];
  box(): Promise<Box>;
  take(e: string): boolean;
  dial(fp: string, pub: string, signal?: AbortSignal): Promise<RtcSocket>;
  timers?: Timers;
}
interface Meta { from: string; pub: string; src?: string }
interface First { e: string; c: string; scanned?: true }
const PAIR_MS = 75_000;
const DIAL_MS = 15_000;
const cancelled = () => new WorkforceError('cancelled', 'Cancelled.');
const isFirst = (frame: Frame): frame is Frame & First => typeof frame.e === 'string' && /^[\w-]{43}$/.test(frame.e)
  && (frame.t === 'pair' ? typeof frame.c === 'string' && /^[\w-]+$/.test(frame.c) : word(frame.c))
  && (frame.scanned === undefined || frame.scanned === true) && Buffer.byteLength(JSON.stringify(frame)) <= MAX_EARLY;

export class DirectExchanges {
  readonly #deps: Deps;
  readonly #active = new Map<DirectWire, Meta | undefined>();
  readonly #typed = new Set<DirectWire>();
  #stopped = false;

  constructor(deps: Deps) { this.#deps = deps; }

  stop(): void {
    this.#stopped = true;
    for (const wire of this.#active.keys()) wire.close();
  }

  #new(ms: number, meta?: Meta): DirectWire {
    const wire = new DirectWire(this.#deps.timers ?? realTimers, ms, () => { this.#active.delete(wire); this.#typed.delete(wire); });
    this.#active.set(wire, meta);
    return wire;
  }

  #out<T>({ fp, pub }: RelayPeer, ms: number, signal: AbortSignal | undefined,
    opened: (wire: DirectWire, resolve: (value: T) => void) => void): Promise<T> {
    if (signal?.aborted || this.#stopped) return Promise.reject(cancelled());
    if (!FINGERPRINT.test(fp) || this.#active.size >= MAX_INCOMING || !Number.isFinite(ms) || ms <= 0)
      return Promise.reject(new WorkforceError('unavailable', 'No direct connection is available.'));
    const wire = this.#new(ms);
    const abort = () => wire.close(cancelled());
    signal?.addEventListener('abort', abort, { once: true });
    const result = new Promise<T>((resolve, reject) => {
      wire.onFailure = reject;
      void this.#deps.dial(fp, pub, wire.controller.signal).then((socket) => {
        if (wire.attach(socket)) opened(wire, resolve);
      }).catch((error) => wire.close(error));
    });
    return result.finally(() => { wire.onFailure = undefined; signal?.removeEventListener('abort', abort); });
  }

  async request(peer: RelayPeer, box: string, body: unknown, options: { timeoutMs: number; signal?: AbortSignal }): Promise<unknown> {
    if (options.signal?.aborted || this.#stopped) throw cancelled();
    const { e, cipher } = await toBox(box, PAIR_INFO);
    const c = await sealJson(cipher, body);
    const reply = await this.#out<string>(peer, Math.min(options.timeoutMs, PAIR_MS), options.signal, (wire, resolve) => {
      wire.receive = (frame) => {
        if (frame.t === 'pairReply' && only(frame, 'c') && typeof frame.c === 'string') {
          wire.onFailure = undefined;
          resolve(frame.c);
        } else if (frame.t === 'pairReply' && frame.error === 'stale') {
          return wire.close(new WorkforceError('unavailable', 'The pairing request expired (stale).'));
        }
        wire.close();
      };
      wire.send({ t: 'pair', e, c });
    });
    const value = await openJson(cipher, reply);
    if (value === undefined) throw new WorkforceError('unavailable', 'The reply could not be opened.');
    return value;
  }

  askPerson(peer: RelayPeer, { e, c, scanned }: First): Promise<Talk> {
    return this.#out<Talk>(peer, DIAL_MS + OPEN_TIMEOUT_MS, undefined, (wire, resolve) => {
      wire.receive = (frame) => {
        if (frame.t !== 'asked' || !only(frame)) return wire.close(refused(frame));
        const talk = wire.talk(true);
        wire.onFailure = undefined;
        resolve(talk);
      };
      wire.send({ t: 'ask', e, c, scanned });
    });
  }

  /** The router has consumed the first bounded text. Until admission even a second text ends the exchange. */
  incoming(socket: RtcSocket, first: Frame, meta: Meta): void {
    const { from, src, pub } = meta;
    const pair = first.t === 'pair';
    if (this.#stopped || this.#active.size >= MAX_INCOMING || !src || !SOURCE_TAG.test(src) || !keyOf(pub, from)
      || !(pair ? only(first, 'e', 'c') : first.t === 'ask' && only(first, 'e', 'c', 'scanned')) || !isFirst(first)) return socket.close();
    const peers = [...this.#active].filter(([wire, who]) => wire.active && who).map(([, who]) => who!);
    if (peers.filter((peer) => peer.src === src).length >= 4 || peers.filter((peer) => peer.from === from).length >= 2) return socket.close();
    const wire = this.#new(pair ? PAIR_MS : OPEN_TIMEOUT_MS, meta);
    if (!wire.attach(socket)) return;
    const box = this.#deps.box();
    // Never consume an old box's ephemeral key in the replacement box's replay guard.
    const take = (e: string) => wire.active && this.#deps.box() === box && this.#deps.take(e);
    const work = pair ? pairIn({ ...first, from, src }, {
      box, take, log: this.#deps.log, pair: (...args) => this.#deps.events.pair(...args),
      send: (reply) => wire.last(reply),
    }) : this.#admit(wire, first, meta, box, take);
    void work.catch(() => wire.close());
  }

  /** Check the identity inside the envelope before counting a typed place or acknowledging a scan.
   * The desk opens it afresh, validates the scan mark / signature and owns all subsequent counters.
   * The preflight cipher is receive-only and discarded; no reply is sealed with it. */
  async #admit(wire: DirectWire, first: First, meta: Meta, box: Promise<Box>, take: Deps['take']): Promise<void> {
    const { e, c, scanned } = first;
    const events = this.#deps.events;
    if (!events.ask) return wire.close();
    const cipher = await answerTalk(await box, e);
    const opened = cipher && await openJson(cipher, c);
    const proof = record(opened) && (opened.again ?? opened.ask);
    if (!record(proof) || proof.key !== meta.pub || (scanned === true) !== (proof.mark !== undefined)
      || !take(e)) return wire.close();
    if (!scanned) {
      const held = [...this.#typed].filter((other) => other.active);
      if (held.length >= 2) {
        events.full?.();
        wire.last({ t: 'end', code: 'full' });
        return;
      }
      if (held.some((other) => this.#active.get(other)?.src === meta.src)) {
        wire.last({ t: 'end', code: 'same_address' });
        return;
      }
      this.#typed.add(wire);
    }
    const talk = wire.talk(false);
    if (wire.send({ t: 'asked' })) events.ask({ talk, e, c, scanned: scanned === true });
  }
}
