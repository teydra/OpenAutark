// Owns: a per-process loopback pass-through for Claude Code. Never: records transport headers or switches upstream mid-turn.
// A per-process loopback pass-through for Claude Code. The destination is fixed before we listen.
import { randomUUID } from 'node:crypto';
import { Agent as HttpAgent, createServer, request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https';
import { Transform, pipeline } from 'node:stream';
import { BODY_LIMIT, type ContextCapture } from './request-capture.ts';

const failedBeforeConnect = new Set(['ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN', 'ERR_TLS_CERT_ALTNAME_INVALID', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN']);
const hopHeaders = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade'];
function endToEnd(headers: IncomingHttpHeaders): IncomingHttpHeaders {
  const clean = { ...headers };
  for (const name of [...hopHeaders, ...(headers.connection ?? '').split(',').map((item) => item.trim().toLowerCase())]) delete clean[name];
  return clean;
}

export interface ClaudeTap {
  url: string;
  captured(): boolean;
  canRetry(): boolean;
  failed(): boolean;
  close(): void;
}

export async function startClaudeTap(base: string | undefined, capture: ContextCapture, env: NodeJS.ProcessEnv = process.env): Promise<ClaudeTap> {
  const target = new URL(base || 'https://api.anthropic.com');
  if ((target.protocol !== 'https:' && target.protocol !== 'http:') || target.username || target.password || target.search || target.hash) throw new Error('Unsupported Claude base URL');
  const forward = target.protocol === 'https:' ? httpsRequest : httpRequest;
  const agent = new (target.protocol === 'https:' ? HttpsAgent : HttpAgent)({ proxyEnv: env });
  const prefix = '/' + randomUUID(); // Do not accept guesses or cross-site loopback requests as this agent's context.
  let seen = false;
  let preConnectFailure = false;
  let forwardingFailed = false;
  let mayHaveDispatched = false;
  const server = createServer((incoming, downstream) => {
    const path = incoming.url ?? '';
    if (incoming.headers.host !== new URL(url).host || !path.startsWith(prefix + '/')) {
      downstream.writeHead(404).end();
      return;
    }
    const originalPath = path.slice(prefix.length);
    const model = incoming.method === 'POST' && originalPath.split('?')[0]!.endsWith('/v1/messages');
    const headers = endToEnd(incoming.headers);
    delete headers.host; // The upstream gets its own virtual host; auth and other end-to-end headers are forwarded, not captured.
    const upstream = forward(target, { method: incoming.method, path: originalPath, headers, agent }, (reply) => {
      if (model) mayHaveDispatched = true;
      downstream.writeHead(reply.statusCode ?? 502, endToEnd(reply.headers));
      pipeline(reply, downstream, () => {});
    });
    let sent = false;
    upstream.on('socket', (socket) => {
      socket.once(target.protocol === 'https:' ? 'secureConnect' : 'connect', () => { if (model) sent = true; });
    });
    upstream.on('error', (error: NodeJS.ErrnoException) => {
      forwardingFailed = true;
      if (!sent && failedBeforeConnect.has(error.code ?? '')) preConnectFailure = true;
      else if (model) mayHaveDispatched = true; // Delivery ambiguous: never replay automatically.
      if (!downstream.headersSent && !downstream.destroyed) downstream.writeHead(502).end();
      else downstream.destroy();
    });
    downstream.on('close', () => { if (!downstream.writableFinished) upstream.destroy(); });
    if (!model) {
      // Health checks and non-model requests do not replace the record.
      pipeline(incoming, upstream, () => {});
      return;
    }
    let bytes = 0;
    const chunks: Buffer[] = [];
    const tee = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        bytes += chunk.length;
        if (bytes <= BODY_LIMIT) chunks.push(chunk);
        else chunks.length = 0;
        done(null, chunk);
      },
      flush(done) {
        seen = true;
        try {
          if (bytes > BODY_LIMIT) capture('unavailable', undefined, 'too-large');
          else capture('outgoing', Buffer.concat(chunks).toString('utf8'), undefined, true);
        } catch { /* inspection cannot break forwarding */ }
        done();
      },
    });
    pipeline(incoming, tee, upstream, () => {});
  });
  let url = '';
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') { server.close(); reject(new Error('No loopback port')); return; }
      url = 'http://127.0.0.1:' + address.port + prefix + target.pathname.replace(/\/$/, '');
      resolve();
    });
  });
  return {
    url,
    captured: () => seen,
    canRetry: () => preConnectFailure && !mayHaveDispatched,
    failed: () => forwardingFailed,
    close: () => { server.close(); server.closeAllConnections(); agent.destroy(); },
  };
}

/** Keep the original CLI env if the tap cannot start, or when no model bytes could have reached upstream. */
export async function attemptWithClaudeTap<T>(
  env: NodeJS.ProcessEnv,
  capture: ContextCapture | undefined,
  signal: AbortSignal,
  launch: (env: NodeJS.ProcessEnv) => Promise<T>,
  retryableResult: (result: T) => boolean,
  start: typeof startClaudeTap = startClaudeTap,
): Promise<{ result: T; fallback?: 'claude-tap' | 'claude-no-body' }> {
  if (!capture) return { result: await launch(env) };
  let tap: ClaudeTap;
  try { tap = await start(env.ANTHROPIC_BASE_URL, capture, env); }
  catch { return { result: await launch(env), fallback: 'claude-tap' }; }
  try {
    const result = await launch({
      ...env,
      ANTHROPIC_BASE_URL: tap.url,
      // Never send the loopback request (and its bearer) to a configured forward proxy.
      NO_PROXY: [env.NO_PROXY, env.no_proxy, '127.0.0.1'].filter(Boolean).join(','),
      no_proxy: [env.no_proxy, env.NO_PROXY, '127.0.0.1'].filter(Boolean).join(','),
    });
    if (tap.canRetry()) {
      if (!signal.aborted && retryableResult(result)) {
        tap.close();
        return { result: await launch(env), fallback: 'claude-tap' };
      }
      return { result, fallback: 'claude-tap' };
    }
    return { result, ...(tap.failed() ? { fallback: 'claude-tap' } : tap.captured() ? {} : { fallback: 'claude-no-body' }) };
  } finally { tap.close(); }
}
