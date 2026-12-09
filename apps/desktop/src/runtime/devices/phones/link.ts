// A phone's link on this PC (identity-sync P8, 30.11.2026; plan §3.7): the same link as PC ↔ PC – the pinned handshake,
// the SecureChannel, the one frame set (shared/link/frames.ts) – over whatever ways the phone runs (a meeting-server
// tunnel or its direct socket; rendezvous/phone.ts accepts them). Per phone:
// - one RPC connection of the runtime's RPC server, with the scope its row gives (scope.ts – the certificate's user, no
//   token): the page's and the app's calls are served there, their answers and the live frames (the events of the topics
//   the phone holds) go to the phone's newest open channel; the page listens on every channel of its link, so a call
//   answered after a way changed still arrives, and an event goes once;
// - calls from this PC to the phone (`call`): phoneUse.request – the phone-use driver's request on the bus becomes a call,
//   its answer the bus's phoneUse.reply (phone/app-driver.ts stays as it is) – and the sync's calls (devices.call routes to
//   a linked phone, mesh.ts setPhones);
// - a beat every BEAT_MS on the newest channel while nothing else went, so the page notices silence (it sees no pings).
// A frame too large for the link (B-087) is answered as an error naming it; the connection and every other call stay.
// When the last channel of a phone ends, its connection ends (the RPC server aborts what it ran for it – phoneUse.attach
// says "detached"), and its calls waiting here end with LINK_DROPPED. A connection the RPC server closes (a removed
// device, a person whose rights changed) ends every channel of that phone: it links again with its new scope or is refused.
// Owns: the phones' links, their connections, calls to them and the beat. Never: decides trust (the handshake did) or a
// scope's rights (scope.ts, the RPC server), or retries a call (an effect must not run twice).

import type { ClientScope } from '../../../shared/api/protocol.ts';
import { WorkforceError, toErrorData } from '../../../shared/errors.ts';
import { pendingCalls, type PendingCalls } from '../../../shared/flow/pending.ts';
import { BEAT, isCall, isReply, type SecureChannel } from '../../../shared/link/index.ts';
import type { Bus } from '../../bus.ts';
import { listsHop, phonePage, type PhonePageState } from './page-state.ts';
import type { Logger } from '../../contracts.ts';
import type { RpcAttach, RpcConnection } from '../../http/types.ts';
import { realTimers, type Timers } from '../../flow/timers.ts';
import { LINK_DROPPED } from '../rpc-peer.ts';
import type { PhoneUseReply, PhoneUseRequest } from '../../../shared/api/methods-phone.ts';
import { RECORD_WAIT_MS } from '../../secrets/input-sequence.ts';

/** The page hears a frame at least this often (its silence rule, shared/api/protocol.ts SILENT_MS, is four of them). */
export const BEAT_MS = 15_000;
/** A call to a phone waits at most this long (phone use has its own, shorter deadlines in its driver). */
const CALL_MS = 120_000;

export interface PhoneLinksDeps {
  rpc: RpcAttach;
  /** The scope of a phone by its row (scope.ts); undefined: no longer accepted – its channel ends. */
  scope(deviceId: string): ClientScope | undefined;
  bus: Pick<Bus, 'on' | 'emit'>;
  log: Logger;
  timers?: Timers;
  beatMs?: number;
}

/** What a waiting call keeps: its method and the channel it went out on (set when it is written). */
interface CallMeta { method: string; channel: SecureChannel | undefined; signal?: AbortSignal; files?: boolean }

class PhoneLink {
  readonly deviceId: string;
  readonly channels: SecureChannel[] = [];
  private readonly paths = new WeakMap<SecureChannel, 'direct' | 'relay'>();
  lastSent = 0;
  private readonly listeners: Array<(data: unknown) => void> = [];
  private readonly closers: Array<() => void> = [];
  private ended = false;
  detach: (() => void) | undefined;
  readonly calls: PendingCalls<CallMeta>;
  private readonly closed: (link: PhoneLink) => void;
  private readonly onPage: (page: PhonePageState) => void;
  private page?: PhonePageState;

  constructor(deviceId: string, timers: Timers, closed: (link: PhoneLink) => void, onPage: (page: PhonePageState) => void) {
    this.deviceId = deviceId;
    this.closed = closed;
    this.onPage = onPage;
    this.calls = pendingCalls<CallMeta>({ timers, deadline: CALL_MS, timeout: () => new WorkforceError('timeout', 'The phone did not answer in time.') });
  }

  /** The newest open channel: answers, live frames, beats and this PC's calls go there. */
  current(preferDirect = false): SecureChannel | undefined {
    if (preferDirect) for (let i = this.channels.length - 1; i >= 0; i--) {
      const channel = this.channels[i];
      if (!channel.closed && this.paths.get(channel) === 'direct') return channel;
    }
    for (let i = this.channels.length - 1; i >= 0; i--) if (!this.channels[i].closed) return this.channels[i];
    return undefined;
  }

  /** Sends one frame on the newest channel; a frame too large for the link is answered as an error naming it (B-087). */
  send(frame: unknown): boolean { return this.sendOn(frame) !== undefined; }

  /** send, naming the channel the frame went out on (undefined: it went nowhere) – a call of this PC belongs to that channel. */
  sendOn(frame: unknown, preferDirect = false): SecureChannel | undefined {
    const channel = this.current(preferDirect);
    if (!channel) return undefined;
    try {
      void channel.send(frame);
    } catch (error) {
      const id = (frame as { id?: unknown } | null)?.id;
      if (error instanceof WorkforceError && typeof id === 'number') {
        try { void channel.send({ id, error: toErrorData(new WorkforceError('bad_request', `The answer did not fit the link. ${error.message}`)) }); } catch { /* closed */ }
      }
      return undefined;
    }
    this.lastSent = Date.now();
    return channel;
  }

  /** The RPC server's side of this phone. */
  connection(): RpcConnection {
    return {
      send: (frame) => { this.send(frame); },
      close: () => { for (const channel of [...this.channels]) channel.close(); }, // removed or new rights: it links again or is refused
      onMessage: (listener) => { this.listeners.push(listener); },
      onClose: (listener) => { if (this.ended) listener(); else this.closers.push(listener); },
    };
  }

  add(channel: SecureChannel, path?: 'direct' | 'relay'): void {
    if (path) this.paths.set(channel, path);
    this.channels.push(channel);
    channel.onMessage((message) => this.receive(channel, message));
    channel.onClose((_code, why) => this.drop(channel, why?.error === 'relay daily limit'));
    if (channel.closed) this.drop(channel);
  }

  private receive(channel: SecureChannel, message: unknown): void {
    if (message && typeof message === 'object' && 't' in message && message.t === 'sync.page') {
      const { gen, front, ready } = message as Partial<PhonePageState>;
      if (channel !== this.current() || typeof gen !== 'number' || !Number.isSafeInteger(gen) || gen < 1 ||
          typeof front !== 'boolean' || typeof ready !== 'boolean' || gen < (this.page?.gen ?? 0)) return;
      if (this.page?.gen === gen && this.page.front === front && this.page.ready === ready) return;
      this.onPage(this.page = { gen, front, ready });
      return;
    }
    if (message && typeof message === 'object' && 't' in message && message.t === 'sync.lists-hop') {
      const { id, phase, gen, front } = message as Record<string, unknown>;
      if (typeof id !== 'number' || (phase !== 'posted' && phase !== 'page') ||
          typeof gen !== 'number' || !Number.isSafeInteger(gen) || gen < 1 || typeof front !== 'boolean') return;
      const call = this.calls.metaOf(id);
      if (call?.channel === channel && call.method === 'sync.lists' && call.signal) listsHop(call.signal, phase, { gen, front });
      return;
    }
    if (isCall(message)) { for (const listener of this.listeners) listener(message); return; }
    if (!isReply(message)) return; // enrol and beats are other parts' (rendezvous/phone.ts); an old app's rtc hello goes unanswered
    if ('error' in message && message.error) this.calls.refuse(message.id, new WorkforceError(message.error.code ?? 'conflict', String(message.error.message ?? 'The phone refused it.'), { details: message.error.details }));
    else this.calls.answer(message.id, (message as { result?: unknown }).result);
  }

  private drop(channel: SecureChannel, quota = false): void {
    const at = this.channels.indexOf(channel);
    if (at >= 0) this.channels.splice(at, 1);
    // A call went out on one channel and its answer comes back on that one: when it closes, its calls end now (not at their
    // deadline) – the other channels' calls stay, and nothing is sent again (an effect must not run twice).
    if (quota) this.calls.close(new WorkforceError('rate_limited', 'The meeting server reached its daily transfer limit.'), (meta) => meta.channel === channel && meta.files === true);
    this.calls.close(new WorkforceError('unavailable', LINK_DROPPED), (meta) => meta.channel === channel);
    if (this.current() || this.ended) return;
    this.ended = true;
    this.calls.close(new WorkforceError('unavailable', LINK_DROPPED));
    for (const closer of this.closers.splice(0)) { try { closer(); } catch { /* the others still run */ } }
    this.detach?.();
    this.closed(this);
  }

  get live(): boolean { return !this.ended && this.current() !== undefined; }
}

export class PhoneLinks {
  private readonly deps: PhoneLinksDeps;
  private readonly timers: Timers;
  private readonly links = new Map<string, PhoneLink>();
  private readonly changes = new Set<(deviceId: string, online: boolean) => void>();
  private readonly offs: Array<() => void>;
  private beat: unknown;

  constructor(deps: PhoneLinksDeps) {
    this.deps = deps;
    this.timers = deps.timers ?? realTimers;
    this.offs = [deps.bus.on('phoneUse.request', (request) => this.phoneUse(request))];
  }

  /** A phone's channel (any way); refused when its row gives no scope any more. True when it serves now. */
  add(channel: SecureChannel, deviceId: string, path?: 'direct' | 'relay'): boolean {
    const scope = this.deps.scope(deviceId);
    if (!scope) { channel.close(); return false; }
    let link = this.links.get(deviceId);
    const fresh = !link?.live;
    if (!link || !link.live) {
      link = new PhoneLink(deviceId, this.timers, (gone) => this.closed(gone), (page) => {
        try { phonePage(this.deps.bus, deviceId, page); } catch { /* a local sync listener cannot break the channel */ }
      });
      this.links.set(deviceId, link);
    }
    link.add(channel, path);
    if (!link.live) return false;
    if (fresh) {
      link.detach = this.deps.rpc.attach(link.connection(), scope);
      this.armBeat();
      this.changed(deviceId, true);
    }
    return true;
  }

  /** Whether the phone's row gives it a scope here – asked in its handshake, so a phone without one (removed, or its person revoked) is refused there. */
  may(deviceId: string): boolean { return this.deps.scope(deviceId) !== undefined; }

  /** True while a phone has an open channel here. */
  online(deviceId: string): boolean { return Boolean(this.links.get(deviceId)?.live); }

  /** The phones linked here now. */
  devices(): string[] { return [...this.links.values()].filter((link) => link.live).map((link) => link.deviceId); }

  /** A call to a linked phone (devices.call for a phone, phone use); 'unavailable' with reachable false when it has no channel. */
  call(deviceId: string, method: string, params: unknown, signal?: AbortSignal, timeoutMs?: number): Promise<unknown> {
    const link = this.links.get(deviceId);
    if (!link?.live) return Promise.reject(new WorkforceError('unavailable', 'The phone is not linked right now.', { details: { reachable: false } }));
    const files = method === 'phoneUse.request' && (params as { op?: unknown } | null)?.op === 'files';
    const meta: CallMeta = { method, channel: undefined, signal, files };
    return link.calls.call((id) => {
      meta.channel = link.sendOn({ id, method, params }, files);
      if (!meta.channel) throw new WorkforceError('unavailable', 'The phone is not linked right now.', { details: { reachable: false } });
    }, { meta, deadline: timeoutMs, signal, stopped: (id, _meta, sent) => { if (sent && meta.channel && !meta.channel.closed) void meta.channel.send({ cancel: id }); return new WorkforceError('cancelled', 'Cancelled.'); } });
  }

  /** Called with a phone's id when its link comes up (true) or its last channel ends (false). */
  onChange(listener: (deviceId: string, online: boolean) => void): () => void {
    this.changes.add(listener);
    return () => { this.changes.delete(listener); };
  }

  /** Every phone's channels end (shutdown). */
  closeAll(): void {
    for (const off of this.offs.splice(0)) off();
    for (const link of [...this.links.values()]) for (const channel of [...link.channels]) channel.close();
    if (this.beat !== undefined) this.timers.clear(this.beat);
    this.beat = undefined;
  }

  /** The phone-use driver's request (bus) as a call to that phone; its answer or refusal goes back as phoneUse.reply. */
  private phoneUse(request: PhoneUseRequest): void {
    if (!request?.deviceId || !this.online(request.deviceId)) return; // not linked here: another PC of the company holds it
    const { deviceId, deadlineMs, ...params } = request;
    const reply = (answer: Omit<PhoneUseReply, 'id'>) => this.deps.bus.emit('phoneUse.reply', { deviceId, id: request.id, ...answer });
    this.call(deviceId, 'phoneUse.request', params, undefined, phoneUseWait(deadlineMs)).then(
      (result) => reply({ result }),
      (error: unknown) => {
        const data = toErrorData(error);
        reply({ error: { code: (error as { code?: string })?.code === 'off' ? 'off' : data.code, message: data.message } });
      },
    );
  }

  private closed(link: PhoneLink): void {
    if (this.links.get(link.deviceId) !== link) return;
    this.links.delete(link.deviceId);
    this.changed(link.deviceId, false);
  }

  private changed(deviceId: string, online: boolean): void {
    for (const listener of [...this.changes]) {
      try { listener(deviceId, online); } catch (error) { this.deps.log.warn('phone link hook failed', { error: String((error as Error)?.message ?? error) }); }
    }
  }

  /** One beat timer for every phone, armed while one is linked. */
  private armBeat(): void {
    if (this.beat !== undefined) return;
    const every = this.deps.beatMs ?? BEAT_MS;
    const tick = () => {
      this.beat = undefined;
      const now = Date.now();
      let any = false;
      for (const link of this.links.values()) {
        if (!link.live) continue;
        any = true;
        if (now - link.lastSent >= every - 50) link.send(BEAT);
      }
      if (any) this.beat = this.timers.set(tick, every);
    };
    this.beat = this.timers.set(tick, every);
  }
}

/** How long a phone-use call may wait: the link's own 120 s, longer only when the request names a real deadline, and never
 *  past the longest phone step (a recording: RECORD_WAIT_MS). A NaN or a huge number falls back to 120 s or the cap, so a
 *  bad value can neither wait forever nor end the call at once (setTimeout turns > 2^31 ms into ~1 ms). */
export function phoneUseWait(deadlineMs: number | undefined): number {
  if (typeof deadlineMs !== 'number' || !Number.isFinite(deadlineMs) || deadlineMs <= 0) return CALL_MS;
  return Math.min(Math.max(CALL_MS, deadlineMs), RECORD_WAIT_MS);
}
