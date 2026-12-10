// 3.1.161: the answering PC's phone port – 127.0.0.1 only, phone routes only: POST /t/<route>/voice (Twilio's voice
// webhook) and the WebSocket upgrade of /t/<route>/stream/<binding>. Whatever stands in front of it (the managed edge of
// the design, or for a pilot a tunnel) forwards these two paths unchanged; this port trusts none of its headers – the
// signature over this PC's configured public URL decides (twilio-route.ts). No other path, no Autark RPC, no Audio Port.
// Bounds before any work: 16 KiB form bodies, request rate per minute, 8 KiB WebSocket frames, one socket per call.
// One more path for the status: GET /t/<route>/probe/<token> answers 204 only for the one token reach.ts expects now,
// so a request through the public address proves that address still ends here.
// Owns: that listener and its bounds. Never: a decision about a call (TwilioRoute), the voice or the note.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer } from 'ws';
import { formFields } from './twilio-signature.ts';
import type { TwilioRoute } from './twilio-route.ts';
import type { StreamSocket } from './twilio-stream.ts';

export const MAX_BODY = 16 * 1024;
export const MAX_REQUESTS_PER_MIN = 30;
const MAX_WS_FRAME = 8 * 1024;

export interface LocalIngressDeps {
  route: () => TwilioRoute | undefined;
  /** An upgraded stream socket of a pending call. */
  stream(socket: StreamSocket, route: TwilioRoute): void;
  now?: () => number;
}

const pathAndQuery = (url: string | undefined): { path: string; query: string } => {
  const raw = url ?? '/';
  const at = raw.indexOf('?');
  return at < 0 ? { path: raw, query: '' } : { path: raw.slice(0, at), query: raw.slice(at) };
};

const header = (request: IncomingMessage, name: string): string | undefined => { const value = request.headers[name]; return typeof value === 'string' ? value : undefined; };

export class LocalIngress {
  private server: Server | null = null;
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: MAX_WS_FRAME, perMessageDeflate: false });
  private readonly deps: LocalIngressDeps;
  private window = { at: 0, count: 0 };
  private probeToken: string | undefined;

  constructor(deps: LocalIngressDeps) { this.deps = deps; }

  get port(): number | undefined { const address = this.server?.address(); return address && typeof address === 'object' ? address.port : undefined; }

  /** The one probe token answered now (reach.ts); undefined: none. */
  expectProbe(token: string | undefined): void { this.probeToken = token; }

  private allowed(): boolean {
    const now = (this.deps.now ?? Date.now)();
    if (now - this.window.at >= 60_000) this.window = { at: now, count: 0 };
    return ++this.window.count <= MAX_REQUESTS_PER_MIN;
  }

  listen(port: number): Promise<void> {
    const server = createServer((request, response) => { void this.request(request, response); });
    server.headersTimeout = 10_000;
    server.requestTimeout = 15_000;
    server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => { void this.upgrade(request, socket, head); });
    this.server = server;
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve(); });
    });
  }

  private async request(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const done = (status: number, body = '', type = 'text/plain') => { if (!response.headersSent) { response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' }); response.end(body); } };
    const route = this.deps.route();
    const { path, query } = pathAndQuery(request.url);
    const probe = /^\/t\/[A-Za-z0-9_-]+\/probe\/([A-Za-z0-9_-]{22})$/.exec(path);
    if (probe && request.method === 'GET') { request.resume(); done(this.probeToken && probe[1] === this.probeToken && this.allowed() ? 204 : 404); return; }
    if (!route || request.method !== 'POST' || !/^\/t\/[A-Za-z0-9_-]+\/voice$/.test(path)) { request.resume(); done(404); return; }
    if (!this.allowed()) { request.resume(); done(429); return; }
    if (!/^application\/x-www-form-urlencoded\b/i.test(header(request, 'content-type') ?? '')) { request.resume(); done(415); return; }
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for await (const chunk of request as AsyncIterable<Buffer>) {
        size += chunk.byteLength;
        if (size > MAX_BODY) { done(413); request.destroy(); return; }
        chunks.push(chunk);
      }
    } catch { done(400); return; }
    try {
      const answer = await route.webhook({ path, query, params: formFields(Buffer.concat(chunks).toString('utf8')), signature: header(request, 'x-twilio-signature') });
      if (answer.twiml) done(answer.status, answer.twiml, 'text/xml; charset=utf-8'); else done(answer.status);
    } catch { done(500); }
  }

  private async upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const refuse = (status: number) => { try { socket.end(`HTTP/1.1 ${status} ${status === 404 ? 'Not Found' : 'Forbidden'}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); } catch { /* gone */ } socket.destroy(); };
    const route = this.deps.route();
    const { path, query } = pathAndQuery(request.url);
    if (!route || !/^\/t\/[A-Za-z0-9_-]+\/stream\/[A-Za-z0-9_-]+$/.test(path)) { refuse(404); return; }
    if (!this.allowed()) { refuse(403); return; }
    let ok = false;
    try { ok = await route.upgrade({ path, query, signature: header(request, 'x-twilio-signature') }); } catch { ok = false; }
    if (!ok) { refuse(403); return; }
    this.wss.handleUpgrade(request, socket, head, (ws) => this.deps.stream(ws as unknown as StreamSocket, route));
  }

  close(): void {
    for (const client of this.wss.clients) { try { client.close(1001, 'closing'); } catch { /* gone */ } }
    this.server?.close();
    this.server = null;
  }
}
