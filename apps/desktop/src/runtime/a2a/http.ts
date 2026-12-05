// A2A over HTTP, the JSON-RPC binding: `GET /.well-known/agent-card.json` (the Card, no secret in it) and `POST /a2a` (one JSON-RPC 2.0
// request: SendMessage, GetTask, ListTasks, CancelTask as a JSON answer; SendStreamingMessage and SubscribeToTask as Server-Sent
// Events, one `data: {"jsonrpc","id","result":<StreamResponse>}` per event, a comment line as heartbeat, the stream ends with the
// task's end or its question back). Both routes exist only while settings a2a.inbound is on – off, they answer 404 like any
// unknown path. Auth is a seam: `authenticate(token, request)` turns a bearer token into a Principal (or 'revoked' or nothing) – the
// runtime server passes the key check with the transport rule of external agents (this PC, the tailnet, https); a later door from
// the open internet brings its own check and the core stays as it is. The A2A-Version header is required: a call without it is a
// 0.3 client and is refused with VersionNotSupported (spec §3.6.2).
// Owns: routing, limits (size, rate, streams), JSON-RPC framing, SSE framing and heartbeat. Never: knows a task, a chat or a key's store.

import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Logger } from '../contracts.ts';
import { BASE_HEADERS, HttpError, readJson, sendError, sendJson } from '../http/body.ts';
import { header } from '../http/request.ts';
import { bearerToken, type RateLimiter } from '../http/security.ts';
import type { RequestInfo } from '../http/types.ts';
import { agentCard, type A2aConfig } from './config.ts';
import type { A2aCore } from './core.ts';
import { A2A_LIMITS, type Principal } from './keys.ts';
import { A2A_VERSION, A2aError, errorObject, invalidRequest, versionNotSupported, type A2aEvent } from './protocol.ts';

export const CARD_PATH = '/.well-known/agent-card.json';
export const A2A_PATH = '/a2a';
export const MAX_STREAMS = 16;
const HEARTBEAT_MS = 15_000;
const MAX_BUFFERED = 1024 * 1024;
const STREAMING = new Set(['SendStreamingMessage', 'SubscribeToTask']);

/** Bearer token → who it is: a Principal, 'revoked' for a key that was taken back, undefined for none. The transport rule is part of it. */
export type A2aAuthenticator = (token: string, info: RequestInfo & { local?: string }) => Principal | 'revoked' | undefined;

export interface A2aHttpDeps {
  core: A2aCore;
  config: () => A2aConfig;
  authenticate: A2aAuthenticator;
  /** settings a2a.inbound */
  enabled: () => boolean;
  /** Per remote address, counted before the token check (a wrong token costs lookups too). */
  limiter: RateLimiter;
  log: () => Logger;
  heartbeatMs?: number;
}

const rpcError = (id: unknown, error: A2aError) => ({ jsonrpc: '2.0', id: id ?? null, error: errorObject(error) });

export class A2aHttp {
  private readonly deps: A2aHttpDeps;
  private readonly live = new Set<AbortController>();

  constructor(deps: A2aHttpDeps) {
    this.deps = deps;
  }

  /** Is this path one of A2A's – and is it on? (The server asks first so an off switch leaves no trace of the routes.) */
  handles(path: string): boolean {
    return (path === CARD_PATH || path === A2A_PATH) && this.deps.enabled();
  }

  closeAll(): void {
    for (const stream of [...this.live]) stream.abort();
  }

  card(req: IncomingMessage, res: ServerResponse): void {
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendError(res, 405, 'bad_request', 'Use GET.', { Allow: 'GET, HEAD' });
    const host = header(req.headers.host) ?? 'localhost';
    const scheme = header(req.headers['x-forwarded-proto']) === 'https' ? 'https' : 'http';
    const card = agentCard(this.deps.config(), `${scheme}://${host}${A2A_PATH}`);
    const caching = { 'Cache-Control': 'public, max-age=60', ETag: `"${createHash('sha256').update(JSON.stringify(card)).digest('hex').slice(0, 32)}"` }; // spec §8.6.1: a client revalidates cheaply
    if (header(req.headers['if-none-match']) === caching.ETag) { res.writeHead(304, { ...BASE_HEADERS, ...caching }); return void res.end(); }
    sendJson(res, 200, card, caching);
  }

  async rpc(req: IncomingMessage, res: ServerResponse, info: RequestInfo & { local?: string }): Promise<void> {
    if (req.method !== 'POST') return sendError(res, 405, 'bad_request', 'Use POST.', { Allow: 'POST' });
    if (!this.deps.limiter.take(info.remote || 'unknown')) return sendError(res, 429, 'rate_limited', 'Too many requests. Try again in a minute.', { 'Retry-After': '60' });
    const token = bearerToken(header(req.headers.authorization));
    const who = token ? this.deps.authenticate(token, info) : undefined;
    if (who === 'revoked') return sendError(res, 403, 'forbidden', 'This key was revoked.');
    if (!who) return sendError(res, 401, 'forbidden', 'A valid key is required.', { 'WWW-Authenticate': 'Bearer' });
    let frame: unknown;
    try {
      frame = await readJson(req, A2A_LIMITS.requestBytes);
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      const body = rpcError(null, error.status === 413 ? invalidRequest('The request is too large.') : new A2aError(-32700, 'PARSE_ERROR', 'The request is not valid JSON.'));
      if (error.status === 413) { res.once('finish', () => req.socket.destroy()); return sendJson(res, 413, body, { Connection: 'close' }); }
      return sendJson(res, 400, body);
    }
    const request = frame as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown } | null;
    if (!request || typeof request !== 'object' || Array.isArray(request) || request.jsonrpc !== '2.0' || typeof request.method !== 'string'
      || !(typeof request.id === 'string' || typeof request.id === 'number')) {
      return sendJson(res, 400, rpcError(null, invalidRequest('Send one JSON-RPC 2.0 request with an id.')));
    }
    const id = request.id;
    const version = header(req.headers['a2a-version']);
    if (!version || !/^1\.0(\.\d+)?$/.test(version.trim())) {
      return sendJson(res, 200, rpcError(id, versionNotSupported(version ? `A2A version ${version.slice(0, 20)} is not supported; send A2A-Version: ${A2A_VERSION}.` : `No A2A-Version header: a call without it is a 0.3 client, which this server does not speak. Send A2A-Version: ${A2A_VERSION}.`)));
    }
    try {
      this.deps.core.admit(who);
    } catch (error) {
      if (error instanceof A2aError) return sendJson(res, 429, rpcError(id, error), { 'Retry-After': '60' });
      throw error;
    }
    if (STREAMING.has(request.method)) return this.stream(req, res, who, id, request.method, request.params);
    try {
      const signal = this.hangup(res);
      const result = await this.deps.core.call(who, request.method, request.params, signal);
      sendJson(res, 200, { jsonrpc: '2.0', id, result });
    } catch (error) {
      this.fail(res, id, error);
    }
  }

  private fail(res: ServerResponse, id: unknown, error: unknown): void {
    if (error instanceof A2aError) return sendJson(res, error.code === -32000 ? 429 : 200, rpcError(id, error), error.code === -32000 ? { 'Retry-After': '60' } : {});
    this.deps.log().error('a2a call failed', { error: error instanceof Error ? error.message : String(error) });
    sendJson(res, 200, rpcError(id, new A2aError(-32603, 'INTERNAL', 'Something went wrong. It was logged.')));
  }

  /** An abort signal that fires when the caller goes away before the answer. */
  private hangup(res: ServerResponse): AbortSignal {
    const gone = new AbortController();
    res.once('close', () => { if (!res.writableFinished) gone.abort(); });
    return gone.signal;
  }

  private async stream(req: IncomingMessage, res: ServerResponse, who: Principal, id: string | number, method: string, params: unknown): Promise<void> {
    if (this.live.size >= MAX_STREAMS) return sendJson(res, 503, rpcError(id, new A2aError(-32000, 'UNAVAILABLE', 'Too many open streams. Close one and try again.')), { 'Retry-After': '30' });
    const stop = new AbortController();
    this.live.add(stop);
    let opened = false;
    let beat: ReturnType<typeof setInterval> | undefined;
    const write = (text: string) => {
      if (res.writableEnded || res.destroyed) return;
      if (res.writableLength > MAX_BUFFERED) { this.deps.log().warn('a2a: dropping a slow stream', { buffered: res.writableLength }); stop.abort(); return; }
      res.write(text);
    };
    const open = () => {
      if (opened) return;
      opened = true;
      res.writeHead(200, { ...BASE_HEADERS, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      res.write(': a2a stream\n\n');
      beat = setInterval(() => write(': ping\n\n'), this.deps.heartbeatMs ?? HEARTBEAT_MS);
      beat.unref?.();
    };
    res.once('close', () => stop.abort());
    const emit = (event: A2aEvent) => { open(); write(`data: ${JSON.stringify({ jsonrpc: '2.0', id, result: event })}\n\n`); };
    try {
      await this.deps.core.stream(who, method, params, emit, stop.signal);
    } catch (error) {
      if (!opened) this.fail(res, id, error);
      else {
        const e = error instanceof A2aError ? error : new A2aError(-32603, 'INTERNAL', 'Something went wrong. It was logged.');
        if (!(error instanceof A2aError)) this.deps.log().error('a2a stream failed', { error: error instanceof Error ? error.message : String(error) });
        write(`data: ${JSON.stringify(rpcError(id, e))}\n\n`);
      }
    } finally {
      clearInterval(beat);
      this.live.delete(stop);
      if (opened && !res.writableEnded) res.end();
      else if (!opened) sendJson(res, 200, { jsonrpc: '2.0', id, result: null });
    }
  }
}
