// JSON-RPC over a SecureChannel: request/response with ids, timeouts, abort and handlers.
// A call refused before anything was sent (the channel was already closed, or closed under the
// send) carries details.reachable false – the other PC never saw it, so callers report a plain
// failure, not an unknown effect. B-080 (live 07.11.2026: a shell.exec and a demo on the notebook died with the
// link): a closed link no longer aborts the handlers running here – each runs to its end and its answer is dropped;
// only the caller's own stop (a `cancel` frame) aborts one. The caller's pending calls end with LINK_DROPPED. A link this
// PC ends on purpose – the person removed that PC, or this PC quits or updates (mesh.ts revoke/close) – goes through
// stop(), which aborts the handlers running here first (a shell.exec's process tree ends with them).
// B-087: a message too large for the link (channel.ts) never leaves: a call fails with that error, and an answer too large
// (a long full-page screenshot) goes back as an error naming it, so the link and every other call on it stay.
// 24.12.2026: past its daily budget the meeting server lets a device's bytes through slowly. A sync page of 1 MB then took
// longer than the limit, was thrown away and asked for again without end. So a call waits on while pieces of a longer message
// arrive (channel.movedAt); only a line on which nothing moves ends it at ANSWER_MS. Nothing is asked for twice that way.
// 23.12.2026: `count` hears each frame's kind and size (link-traffic.ts); an answer counts under its question's kind.
// Owns: correlation of calls (the waiting ones, their ids and deadlines: the one request/answer block, shared/flow/pending.ts),
// error mapping to WorkforceError data. Never: transport or handshake (channel.ts) and never retries a call (effects must not
// run twice).

import { WorkforceError, toErrorData, type WorkforceErrorData } from '../../shared/errors.ts';
import { pendingCalls, type RequestId } from '../../shared/flow/pending.ts';
import { realTimers } from '../flow/timers.ts';
import type { SecureChannel } from './channel.ts';
import { trafficKind, type CountFrame, type TrafficKind } from './link-traffic.ts';

export type PeerHandler = (params: unknown, fromDeviceId: string, signal: AbortSignal) => Promise<unknown>;

interface Frame {
  id?: RequestId;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: WorkforceErrorData;
  cancel?: RequestId; // id of a request the caller aborted
}

/** Refused before the request left this PC. */
const unsent = () => new WorkforceError('unavailable', 'The linked device is offline.', { details: { reachable: false } });
/** A sent call whose link closed before its answer came (its effect there is unknown). */
export const LINK_DROPPED = 'The link dropped while the call ran; on that PC it runs on to its end – its answer did not come back.';

/** A call that names no limit of its own ends after this long without its answer ... */
const ANSWER_MS = 120_000;
/** ... unless a piece of a longer message came within this time: over a slow line one answer is on its way for minutes. */
const MOVING_MS = 60_000;
/** However busy the line is, a call nobody answers ends after this (a full 8 MiB frame at 4,000 bytes/s takes 35 min). */
const LONGEST_MS = 60 * 60_000;

/** How long a link that ends waits until the other PC has its last message. */
const LAST_WORD_MS = 5_000;

export class RpcPeer {
  readonly channel: SecureChannel;
  /** This PC's calls waiting for the other's answer (shared/flow/pending.ts). */
  private readonly calls = pendingCalls<TrafficKind>({
    timers: realTimers,
    deadline: ANSWER_MS,
    more: (_method, waited) => {
      const moved = this.channel.movedAt();
      return moved === undefined || waited >= LONGEST_MS ? 0 : moved + MOVING_MS - Date.now();
    },
    timeout: () => new WorkforceError('timeout', 'The linked device did not answer in time.'),
    settled: () => this.settle(),
  });
  private running = new Map<number, AbortController>();
  private readonly waiters: Array<() => void> = []; // whenIdle
  private stopped = false;
  private handlers: (method: string) => PeerHandler | undefined;

  private readonly count?: CountFrame;

  constructor(channel: SecureChannel, handlers: (method: string) => PeerHandler | undefined, count?: CountFrame) {
    this.channel = channel;
    this.handlers = handlers;
    this.count = count;
    channel.onMessage((message, bytes) => this.receive(message as Frame, bytes));
    // B-080: the handlers running here go on (serve drops their answers); a link's end is no one's stop
    channel.onClose(() => { this.calls.close(new WorkforceError('unavailable', LINK_DROPPED)); this.settle(); });
  }

  /**
   * B-080: this PC ends the link on purpose: every handler running here for that PC is aborted, then the channel closes.
   * `last`: what the other PC still hears. The close waits for its answer (at most LAST_WORD_MS), because a channel drops a
   * message that is still being opened when the close arrives; meanwhile nothing of that PC is served here any more, the
   * calls that wait for it end as with a dropped link, and no other call leaves (`call`).
   */
  stop(last?: { method: string; params: unknown }): void {
    this.stopped = true;
    for (const controller of this.running.values()) controller.abort();
    if (!last || this.channel.closed) { this.channel.close(); return; }
    this.calls.close(new WorkforceError('unavailable', LINK_DROPPED));
    void this.send(last.method, last.params, { timeoutMs: LAST_WORD_MS }).catch(() => undefined).finally(() => this.channel.close());
  }

  /** No call in flight either way. */
  idle(): boolean { return this.calls.size === 0 && this.running.size === 0; }

  /** The next moment without a call in flight either way – now, or the channel's end (mesh-direct.ts: when a link that was replaced may go). */
  whenIdle(): Promise<void> {
    return this.idle() || this.channel.closed ? Promise.resolve() : new Promise((resolve) => { this.waiters.push(resolve); });
  }

  private settle(): void { if (this.idle() || this.channel.closed) for (const resolve of this.waiters.splice(0)) resolve(); }

  call(method: string, params: unknown, options: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<unknown> {
    return this.stopped || this.channel.closed ? Promise.reject(unsent()) : this.send(method, params, options);
  }

  private send(method: string, params: unknown, options: { signal?: AbortSignal; timeoutMs?: number }): Promise<unknown> {
    const kind = trafficKind(method, params);
    return this.calls.call((id) => {
      try { this.write({ id, method, params }, kind); } catch (error) {
        throw error instanceof WorkforceError ? error : unsent(); // B-087: too large for the link says so, not "offline"
      }
    }, {
      meta: kind, deadline: options.timeoutMs, signal: options.signal,
      stopped: (id, _kind, sent) => { // the caller's stop reaches the other PC as a cancel frame
        if (sent) try { this.write({ cancel: id }, kind); } catch { /* closed */ }
        return new WorkforceError('cancelled', 'Cancelled.');
      },
    });
  }

  private write(frame: Frame, kind: TrafficKind): void {
    void this.channel.send(frame, (bytes) => this.count?.(kind, bytes, true));
  }

  private receive(frame: Frame, bytes: number): void {
    if (typeof frame !== 'object' || frame === null) return;
    if (typeof frame.cancel === 'number') {
      this.count?.('rest', bytes, false);
      this.running.get(frame.cancel)?.abort();
      return;
    }
    if (typeof frame.method === 'string' && typeof frame.id === 'number') {
      this.count?.(trafficKind(frame.method, frame.params), bytes, false);
      if (!this.stopped) void this.serve(frame.id, frame.method, frame.params);
      return;
    }
    if (typeof frame.id === 'number') {
      this.count?.(this.calls.metaOf(frame.id) ?? 'late', bytes, false);
      if (frame.error) this.calls.refuse(frame.id, new WorkforceError(frame.error.code, frame.error.message, { details: frame.error.details }));
      else this.calls.answer(frame.id, frame.result);
    }
  }

  private async serve(id: number, method: string, params: unknown): Promise<void> {
    const handler = this.handlers(method);
    const controller = new AbortController();
    this.running.set(id, controller);
    let reply: Frame;
    try {
      if (!handler) throw new WorkforceError('not_found', `Unknown peer method ${method}.`);
      reply = { id, result: await handler(params, this.channel.peerId, controller.signal) };
    } catch (error) {
      reply = { id, error: toErrorData(error) };
    } finally {
      this.running.delete(id);
    }
    if (!this.channel.closed && !this.stopped) {
      const kind = trafficKind(method, params);
      try { this.write(reply, kind); } catch (error) {
        // B-087: the answer is too large for the link – the caller hears that instead (the effect here happened)
        const why = error instanceof Error ? error.message : String(error);
        try { this.write({ id, error: toErrorData(new WorkforceError('bad_request', `The call ran on that PC, but its answer did not come back. ${why}`)) }, kind); } catch { /* closed */ }
      }
    }
    this.settle(); // after the answer left
  }
}
