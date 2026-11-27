// The runtime's HTTP server on this computer's loopback (owner 27.11.2026: the PC serves data only, no interface): WebSocket
// RPC (`/ws`), B-050 K8 (d) for other programs `POST /rpc` with a bearer token (http/rpc.ts) and `GET /events` as
// Server-Sent Events (http/sse.ts) – the /ws Hello's tokens, scopes and transport rules (bearerScope) –, the MCP hub
// (`/mcp`), blobs (`/files/<sha256>`), ```app sandbox documents (`/sandbox/app`), the turn detector's files (`/turn/<name>`)
// and linked-PC routes for same-host runtimes. A phone reaches it through its stream entrance (devices/rendezvous/phone.ts),
// which opens each stream from 127.0.0.1; other PCs reach the dedicated peer listener (peer-server.ts).
// Owns: listening on 127.0.0.1 (port fallback), the per-request security gate (Host allowlist, Origin check, this
// computer only – a request a local proxy forwards is not), the transport ceiling (device scopes carry `secure` from the
// socket's remote and local address), routing and socket lifecycle.
// Never: business logic (routes delegate), an interface page, CORS headers, stack traces in responses, tokens in logs.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ClientScope } from '../../shared/api/protocol.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { TURN_ROUTE } from '../../shared/model/local-speech-models.ts';
import type { Logger } from '../contracts.ts';
import { externalAgentSockets } from '../bridges/external-agents.ts';
import { markSilent } from '../devices/channel.ts';
import { sendError } from './body.ts';
import { serveFile } from './files.ts';
import { LISTEN_HOST, listenWithFallback } from './listen.ts';
import { handleMcp } from './mcp.ts';
import { acceptPeer, MAX_PEERS, PEER_MAX_PAYLOAD, servePair, serveWellKnown } from './peer.ts';
import { closedSocket, header, rejectUpgrade, requestInfo, safePath } from './request.ts';
import { withMessageViews } from './message-view.ts';
import { handleBearerRpc } from './rpc.ts';
import { EventStreams } from './sse.ts';
import { SandboxRoute } from './sandbox.ts';
import { HostGuard, RateLimiter, isSecureTransport, normalizeAddress, tokensEqual } from './security.ts';
import { TurnFiles } from './turn.ts';
import type { HttpServerDeps, RequestInfo } from './types.ts';
import { Keepalive, KEEPALIVE_MS } from './keepalive.ts';
import { CLIENT_MAX_PAYLOAD, ClientSockets, type ExternalSocketAuth } from './ws.ts';

const MCP_PATH = /^\/mcp(?:\/([A-Za-z0-9_-]{16,256}))?\/?$/;
const FILE_PATH = /^\/files\/([0-9a-fA-F]{64})$/;
const SILENT: Logger = { debug() {}, info() {}, warn() {}, error() {} };
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** Request facts plus the address the connection arrived on (the transport ceiling reads both). */
type Facts = RequestInfo & { local: string };

export class HttpServer {
  private readonly deps: HttpServerDeps;
  private readonly guard: HostGuard;
  private readonly turn: TurnFiles;
  private readonly sandbox: SandboxRoute;
  /** B-087: a peer socket cut here for silence is marked and logged like on the peer listener (http/peer.ts), so it says 4008. */
  private readonly keepalive = new Keepalive(KEEPALIVE_MS, Date.now, (ws, ms) => { if (this.peers.has(ws)) { markSilent(ws); this.log().info('peer socket silent', { ms }); } });
  private readonly clients: ClientSockets;
  private readonly external: ExternalSocketAuth;
  private readonly streams: EventStreams;
  private readonly clientWss = new WebSocketServer({ noServer: true, maxPayload: CLIENT_MAX_PAYLOAD, perMessageDeflate: false, clientTracking: false });
  private readonly peerWss = new WebSocketServer({ noServer: true, maxPayload: PEER_MAX_PAYLOAD, perMessageDeflate: false, clientTracking: false });
  private readonly peers = new Set<WebSocket>();
  private readonly pairLimiter = new RateLimiter(30, 60_000);
  private readonly bearerLimiter = new RateLimiter(600, 60_000);
  private server?: Server;
  private chosenPort = 0;
  private started?: Promise<{ host: string; port: number }>;
  private subscriptions: Array<() => void> = [];
  private closed = false;

  constructor(deps: HttpServerDeps) {
    this.deps = deps;
    this.guard = new HostGuard({ extra: deps.allowedHosts });
    this.turn = new TurnFiles(deps.staticDir, () => deps.services().paths.data); // B-082: /turn/ models
    this.sandbox = new SandboxRoute({ services: deps.services, staticDir: deps.staticDir, log: () => this.log() });
    this.external = externalAgentSockets(deps.services); // C8: external agents' tokens (and their transport rule)
    this.clients = new ClientSockets({
      rpc: deps.rpc,
      authenticate: (token, loopback, secure) => this.authenticate(token, loopback, secure),
      revoked: (token) => this.deps.pwa.revoked?.(token) === true || this.personRevoked(token),
      known: (token) => tokensEqual(token, this.deps.launchToken) || this.isPersonToken(token), // 19.11.2026 (D5): a phone token this PC never issued closes 4404 – "not known here yet", never the pairing screen
      external: this.external,
      // B-085: an agent's own wf (Hello `agent`) opens only for an agent that exists and is not archived.
      agentLive: (agentId) => { const agent = deps.services().org.get(agentId); return Boolean(agent && agent.archivedAt === undefined); },
      // B-050 K8 (d): other programs' sockets get message events with author, chat and level.
      view: (connection, scope, client) => (scope.kind === 'external' || client === 'external' ? withMessageViews(connection, deps.services, scope) : connection),
      keepalive: this.keepalive,
      log: () => this.log(),
      helloTimeoutMs: deps.helloTimeoutMs,
    });
    this.streams = new EventStreams({ rpc: deps.rpc, services: deps.services, external: this.external, log: () => this.log() });
  }

  /** The port actually listened on (0 before listen()). */
  get port(): number {
    return this.chosenPort;
  }

  /** Starts listening (idempotent): configured port, else the remembered fallback, else ephemeral. */
  listen(): Promise<{ host: string; port: number }> {
    this.started ??= this.start().catch((error: unknown) => {
      this.started = undefined; // a later listen() may try again
      throw error;
    });
    return this.started;
  }

  /** Stops listening, closes every socket and waits (bounded) for the server to finish. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    // A start still in progress gives its listener up (start() checks `closed`).
    await this.started?.catch(() => undefined);
    for (const off of this.subscriptions.splice(0)) off();
    const sockets = this.keepalive.all();
    this.clients.closeAll();
    this.streams.closeAll();
    for (const ws of this.peers) ws.close(1001, 'server closing');
    // Give close frames a moment, then cut whatever is left.
    await Promise.race([Promise.all(sockets.map(closedSocket)), delay(500, undefined, { ref: false })]);
    for (const ws of this.keepalive.all()) ws.terminate();
    this.keepalive.stop();
    const server = this.server;
    this.server = undefined;
    if (server) {
      await Promise.race([
        new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }),
        delay(2_000, undefined, { ref: false }),
      ]);
    }
    this.clientWss.close();
    this.peerWss.close();
  }

  // ---------------------------------------------------------------- lifecycle

  private async start(): Promise<{ host: string; port: number }> {
    const result = await listenWithFallback(() => this.createServer(), LISTEN_HOST, this.deps.port, this.deps.services());
    if (this.closed) {
      result.server.close(); // close() ran while we were binding: never leak the listener
      throw new WorkforceError('unavailable', 'The HTTP server was closed while starting.');
    }
    this.server = result.server;
    this.chosenPort = result.port;
    if (this.deps.port > 0 && result.port !== this.deps.port) this.log().warn('configured port busy; using another port', { configured: this.deps.port, port: result.port });
    this.log().info('http server listening', { host: LISTEN_HOST, port: result.port });
    this.subscribe();
    return { host: LISTEN_HOST, port: result.port };
  }

  private createServer(): Server {
    const server = createServer((req, res) => this.onRequest(req, res));
    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => this.onUpgrade(req, socket, head));
    server.on('clientError', (_error, socket) => {
      if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      else socket.destroy();
    });
    server.headersTimeout = 30_000;
    server.requestTimeout = 120_000;
    return server;
  }

  private subscribe(): void {
    let bus;
    try { bus = this.deps.services().bus; } catch { return; }
    if (!bus) return;
    this.subscriptions.push(
      bus.on('device.upserted', (device) => { if (device.status === 'revoked') this.clients.closeDevice(device.id); }),
      bus.on('device.removed', ({ id }) => { this.clients.closeDevice(id); }),
    );
  }

  // ---------------------------------------------------------------- requests

  private onRequest(req: IncomingMessage, res: ServerResponse): void {
    this.route(req, res).catch((error: unknown) => {
      this.log().error('http request failed', { path: safePath(req), error: errorText(error) });
      if (!res.headersSent) sendError(res, 500, 'internal', 'Something went wrong. It was logged.');
      else res.destroy();
    });
  }

  private async route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const info = this.requestFacts(req);
    if (!info) return sendError(res, 400, 'bad_request', 'Invalid request URL.');
    if (!this.guard.allows(req.headers.host)) return sendError(res, 403, 'forbidden', 'Host not allowed.');
    if (!info.loopback) return sendError(res, 403, 'forbidden', 'This PC answers only on this computer.');
    const method = req.method ?? 'GET';
    const path = info.url.pathname;
    if (((method !== 'GET' && method !== 'HEAD') || path === '/events') && !this.guard.allowsOrigin(header(req.headers.origin))) {
      return sendError(res, 403, 'forbidden', 'Origin not allowed.');
    }
    const log = () => this.log();
    if (path === '/rpc') return handleBearerRpc(req, res, info, { rpc: this.deps.rpc, limiter: this.bearerLimiter, log, scope: (token) => this.bearerScope(token, info) });
    if (path === '/events') return this.streams.serve(req, res, info, (token) => this.bearerScope(token, info), this.bearerLimiter);
    const mcp = MCP_PATH.exec(path);
    if (mcp) return handleMcp(req, res, info, { mcp: this.deps.mcp, log }, mcp[1]);
    const file = FILE_PATH.exec(path);
    if (file) {
      const authenticate = (token: string | undefined, loopback: boolean) => this.authenticate(token, loopback, isSecureTransport(info.remote, info.local));
      return serveFile(req, res, info, { services: this.deps.services, authenticate }, file[1].toLowerCase());
    }
    if (path === '/.well-known/workforce') return serveWellKnown(req, res, this.deps.pairing);
    if (path === '/peer/pair') return servePair(req, res, info, { pairing: this.deps.pairing, limiter: this.pairLimiter, log });
    if (path === '/sandbox/app') {
      if (method !== 'GET' && method !== 'HEAD') return sendError(res, 405, 'bad_request', 'Method not allowed.', { Allow: 'GET, HEAD' });
      return this.sandbox.serve(res, info.url, method === 'HEAD');
    }
    if (path.startsWith(TURN_ROUTE)) return this.turn.serve(req, res, path);
    if (path === '/ws' || path === '/peer') return sendError(res, 426, 'bad_request', 'WebSocket upgrade required.', { Upgrade: 'websocket' });
    return sendError(res, 404, 'not_found', 'Not found.');
  }

  private onUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    socket.on('error', () => socket.destroy());
    const info = this.requestFacts(req);
    if (!info || this.closed) return rejectUpgrade(socket, 503);
    if (!this.guard.allows(req.headers.host) || !this.guard.allowsOrigin(header(req.headers.origin))) return rejectUpgrade(socket, 403);
    if (!info.loopback) return rejectUpgrade(socket, 403);
    const path = info.url.pathname;
    if (path === '/ws') {
      if (!this.clients.hasRoom()) return rejectUpgrade(socket, 503);
      this.clientWss.handleUpgrade(req, socket, head, (ws) => {
        this.clients.accept(ws, info.loopback, isSecureTransport(info.remote, info.local));
      });
      return;
    }
    if (path === '/peer') {
      if (this.peers.size >= MAX_PEERS) return rejectUpgrade(socket, 503);
      this.peerWss.handleUpgrade(req, socket, head, (ws) => {
        this.peers.add(ws);
        ws.once('close', () => this.peers.delete(ws));
        this.keepalive.add(ws);
        acceptPeer(ws, { mesh: this.deps.mesh, log: () => this.log() }, info.remote);
      });
      return;
    }
    rejectUpgrade(socket, 404);
  }

  /** Facts about a request (remote/local address, loopback); one place so tests can stand in other peers. */
  private requestFacts(req: IncomingMessage): Facts | undefined {
    const info = requestInfo(req);
    return info && { ...info, local: normalizeAddress(req.socket.localAddress) };
  }

  /**
   * Token → scope: the launch token is owner scope from this computer only, the person token (FX1 19.11.2026: in memory
   * only, never in runtime.json) the same marked `person`; else a device token whose scope carries `secure` (loopback or
   * tailnet peer) for the transport ceiling.
   */
  private authenticate(token: string | undefined, loopback: boolean, secure: boolean): ClientScope | undefined {
    if (!token) return undefined;
    if (this.isPersonToken(token)) return loopback ? { kind: 'owner', person: true } : undefined;
    if (tokensEqual(token, this.deps.launchToken)) return loopback ? { kind: 'owner' } : undefined;
    try {
      const scope = this.deps.pwa.authenticate(token);
      if (scope?.kind === 'device') return { ...scope, secure };
      // F-52: a person of the organisation (runtime/people) – never the owner's scope.
      const person = this.deps.services().people?.authenticate(token);
      return person?.kind === 'person' ? { ...person, secure } : undefined;
    } catch (error) {
      this.log().error('device token check failed', { error: errorText(error) });
      return undefined;
    }
  }

  /**
   * B-050 K8 (d): the scope a bearer token of POST /rpc or GET /events gets – exactly what a /ws Hello
   * with it gets (owner from this computer, device, person, else an external agent under its transport
   * rule); 'revoked' for a token that was taken back.
   */
  private bearerScope(token: string, info: Facts): ClientScope | 'revoked' | undefined {
    const secure = isSecureTransport(info.remote, info.local);
    const scope = this.authenticate(token, info.loopback, secure);
    if (scope) return scope;
    try {
      const external = this.external.authenticate(token, info.loopback, secure);
      if (external?.kind === 'external') return external;
      if (this.deps.pwa.revoked?.(token) === true || this.personRevoked(token) || this.external.revoked?.(token) === true) return 'revoked';
    } catch (error) {
      this.log().error('bearer token check failed', { error: errorText(error) });
    }
    return undefined;
  }

  /** The in-memory person token (absent: this runtime has none – the Electron window and main use their own ports). */
  private isPersonToken(token: string): boolean {
    return Boolean(this.deps.personToken) && tokensEqual(token, this.deps.personToken!);
  }

  /** F-52: a refused token of a removed person or device of a person (closed with 4403). */
  private personRevoked(token: string): boolean {
    try { return this.deps.services().people?.revoked(token) === true; } catch { return false; }
  }

  private log(): Logger {
    if (this.deps.log) return this.deps.log;
    try { return this.deps.services().log; } catch { return SILENT; }
  }
}
