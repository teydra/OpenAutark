// Small request/socket/server helpers shared by the runtime HTTP server (server.ts) and the peer listener (peer.ts).
// Owns: request-target parsing into RequestInfo, log-safe paths, refused upgrades, and how both servers are built and closed.
// Never: decides access (security.ts / server.ts do).

import { createServer, STATUS_CODES, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import type { WebSocket } from 'ws';
import type { Logger } from '../contracts.ts';
import { sendError } from './body.ts';
import { isLoopback, normalizeAddress } from './security.ts';
import type { RequestInfo } from './types.ts';

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** First value of a possibly repeated header. */
export function header(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * A local reverse proxy (`tailscale serve`) forwards remote devices from 127.0.0.1; it adds
 * forwarding/identity headers, so such requests never count as "from this computer".
 */
export function proxied(req: IncomingMessage): boolean {
  const h = req.headers;
  return h['x-forwarded-for'] !== undefined || h['x-forwarded-host'] !== undefined || h.forwarded !== undefined || h['tailscale-user-login'] !== undefined;
}

/**
 * Parses origin-form (`/path?q`) and absolute-form request targets; undefined when malformed.
 * `viaProxyHost` marks requests whose Host is a proxied (served) name as remote.
 */
export function requestInfo(req: IncomingMessage, viaProxyHost: (host: string | undefined) => boolean = () => false): RequestInfo | undefined {
  const raw = req.url ?? '/';
  let url: URL;
  try {
    url = raw.startsWith('/') ? new URL(`http://localhost${raw}`) : new URL(raw);
  } catch {
    return undefined;
  }
  const remote = normalizeAddress(req.socket.remoteAddress);
  const loopback = isLoopback(remote) && !proxied(req) && !viaProxyHost(req.headers.host);
  return { url, remote, loopback };
}

/** Path for logs: never the query (it may carry `?token=`), never a watch hook's token (/watch/<id>/<token>, waits/on/hook.ts). */
export function safePath(req: IncomingMessage): string {
  return (req.url ?? '').split('?')[0].replace(/^(\/watch\/[^/]*\/).*$/s, '$1…').slice(0, 200);
}

/** Answers a refused WebSocket upgrade with a bare status line and closes the socket. */
export function rejectUpgrade(socket: Duplex, status: number): void {
  if (!socket.writable) {
    socket.destroy();
    return;
  }
  socket.end(`HTTP/1.1 ${status} ${STATUS_CODES[status] ?? 'Error'}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`, () => socket.destroy());
}

/** A new (not yet listening) server: a route that throws is logged as `failed` and answers 500 without details. */
export function buildServer(on: {
  route(req: IncomingMessage, res: ServerResponse): Promise<void>;
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void;
  log: () => Logger;
  failed: string;
}): Server {
  const server = createServer((req, res) => {
    on.route(req, res).catch((error: unknown) => {
      on.log().error(on.failed, { path: safePath(req), error: errorText(error) });
      if (!res.headersSent) sendError(res, 500, 'internal', 'Something went wrong. It was logged.');
      else res.destroy();
    });
  });
  server.on('upgrade', on.upgrade);
  server.on('clientError', (_error, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    else socket.destroy();
  });
  server.headersTimeout = 30_000;
  server.requestTimeout = 120_000;
  return server;
}

/** Stops the servers and cuts their connections; waits at most 2 s for them to finish. */
export async function closeServers(servers: Iterable<Server>): Promise<void> {
  const closed = [...servers].map((server) => new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  }));
  await Promise.race([Promise.all(closed), delay(2_000, undefined, { ref: false })]);
}

/** Gives the close frames already sent a moment, then cuts whatever `live` still lists. */
export async function endSockets(live: () => WebSocket[]): Promise<void> {
  const closed = live().map((ws) => (ws.readyState === ws.CLOSED ? undefined : new Promise<void>((resolve) => ws.once('close', () => resolve()))));
  await Promise.race([Promise.all(closed), delay(500, undefined, { ref: false })]);
  for (const ws of live()) ws.terminate();
}
