// The one newline-delimited JSON-RPC client over a child's stdio: the Codex app-server's (codex/rpc.ts RpcClient) and an
// ACP agent's (acp/protocol.ts AcpConnection). They differ only in their wire (LineRpcWire): the error each end of a
// request becomes, the JSON-RPC 2.0 tag and the longest line.
// Owns: the wire (JSON lines, answer matching by id), notification fan-out, peer→client requests (answered by `handler`;
// without one -32601) and connection failure. The waiting requests, their timeouts (0 = none: the request waits until
// answered or closed) and their end at a close are the one request/answer block (shared/flow/pending.ts, Einfach-Runde 2).
// Never: knows threads, sessions or turns, or logs message bodies.

import type { ChildLike } from '../system/supervisor.ts';
import { pendingCalls, type PendingCalls } from '../../shared/flow/pending.ts';
import { realTimers } from '../flow/timers.ts';
import { isRecord, readJsonLines } from './shared.ts';

export interface RpcNote { method: string; params: Record<string, unknown> }
export type PeerRequestHandler = (method: string, params: Record<string, unknown>) => Promise<unknown>;

export interface LineRpcWire {
  /** JSON-RPC 2.0 (ACP): every message carries `jsonrpc: '2.0'` and an empty answer goes as null. */
  jsonrpc2: boolean;
  lineMax?: number;
  /** The connection ended (`reason`: exit, stdin, spawn …). */
  closed(reason?: string): Error;
  /** No answer to `method` in time. */
  timeout(method: string): Error;
  /** The peer answered with this error object. */
  remote(error: Record<string, unknown>): Error;
  /** A handler's error that is the wire's own carries its code back to the peer; any other answers -32603. */
  codeOf(error: unknown): number | undefined;
}

// A peer handler may have awaited a decision. Serialize first; select the
// affirmative bytes only at the synchronous write, never in the promise.
export class GuardedReply {
  readonly result: unknown;
  readonly declined: unknown;
  private readonly current: () => boolean;

  constructor(result: unknown, declined: unknown, current: () => boolean) {
    this.result = result;
    this.declined = declined;
    this.current = current;
  }

  select<T>(yes: T, no: T): T {
    try { return this.current() ? yes : no; } catch { return no; }
  }
}

export class LineRpc {
  private readonly child: ChildLike;
  private readonly wire: LineRpcWire;
  private readonly calls: PendingCalls<string>;
  private readonly listeners = new Set<(note: RpcNote) => void>();
  private readonly closeListeners = new Set<(error: Error) => void>();
  private closed: Error | undefined;
  handler: PeerRequestHandler | undefined;

  constructor(child: ChildLike, wire: LineRpcWire) {
    this.child = child;
    this.wire = wire;
    this.calls = pendingCalls<string>({
      timers: realTimers,
      timeout: (method) => wire.timeout(method),
    });
    if (!child.stdout || !child.stdin) throw wire.closed('no piped stdio');
    const fail = (reason: string) => this.close(wire.closed(reason));
    readJsonLines(child.stdout, (message) => this.receive(message), fail, wire.lineMax);
    child.stdin.on('error', () => fail('stdin'));
    child.once('exit', () => fail('exit'));
    child.once('error', () => fail('spawn'));
  }

  get isClosed(): boolean { return this.closed !== undefined; }

  onNotification(listener: (note: RpcNote) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onClose(listener: (error: Error) => void): () => void {
    if (this.closed) { listener(this.closed); return () => {}; }
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  /** `timeoutMs` 0 = no timer: it waits until answered or closed (a turn's own wait ends it, or an ACP prompt waits for approvals). */
  request<T = unknown>(method: string, params: unknown = {}, timeoutMs = 20_000): Promise<T> {
    if (this.closed) return Promise.reject(this.closed);
    return this.calls.call<T>((id) => this.write({ id, method, params }), { meta: method, deadline: timeoutMs });
  }

  /** Throws when the connection is gone. */
  notify(method: string, params: unknown = {}): void {
    this.write({ method, params });
  }

  close(error: Error = this.wire.closed()): void {
    if (this.closed) return;
    this.closed = error;
    this.calls.close(error);
    for (const listener of this.closeListeners) { try { listener(error); } catch { /* isolate */ } }
    this.closeListeners.clear();
  }

  private write(message: Record<string, unknown>, guard?: GuardedReply, handler?: PeerRequestHandler): void {
    if (this.closed) throw this.closed;
    const stdin = this.child.stdin;
    if (!stdin || stdin.destroyed) throw this.wire.closed('stdin unavailable');
    const encode = (value: Record<string, unknown>) => JSON.stringify(this.wire.jsonrpc2 ? { jsonrpc: '2.0', ...value } : value) + '\n';
    const line = encode(message);
    if (!guard) { stdin.write(line); return; }
    const declined = encode({ id: message.id, result: guard.declined });
    stdin.write(handler === this.handler ? guard.select(line, declined) : declined);
  }

  private receive(message: unknown): void {
    if (!isRecord(message)) return;
    const id = message.id;
    const method = typeof message.method === 'string' && message.method ? message.method : undefined;
    const params = isRecord(message.params) ? message.params : {};
    if (method && id !== undefined && id !== null) { void this.answer(id, method, params); return; }
    if (method) {
      for (const listener of this.listeners) { try { listener({ method, params }); } catch { /* isolate */ } }
      return;
    }
    if (typeof id !== 'number') return;
    if (isRecord(message.error)) this.calls.refuse(id, this.wire.remote(message.error));
    else this.calls.answer(id, message.result); // the answer of a request that timed out is dropped
  }

  private async answer(id: unknown, method: string, params: Record<string, unknown>): Promise<void> {
    let reply: Record<string, unknown>;
    const handler = this.handler;
    let guard: GuardedReply | undefined;
    if (!handler) reply = { id, error: { code: -32601, message: 'This action is not available.' } };
    else {
      try {
        const answer = await handler(method, params);
        if (answer instanceof GuardedReply) guard = answer;
        const result = guard ? guard.result : answer;
        reply = { id, result: this.wire.jsonrpc2 ? result ?? null : result };
      } catch (error) {
        const code = this.wire.codeOf(error);
        reply = { id, error: code === undefined ? { code: -32603, message: 'The request failed.' } : { code, message: (error as Error).message } };
      }
    }
    try { this.write(reply, guard, handler); } catch { /* connection gone */ }
  }
}
