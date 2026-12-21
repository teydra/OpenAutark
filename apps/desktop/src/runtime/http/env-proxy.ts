// 2.1.87 (21.12.2026): the meeting server's socket through an HTTP CONNECT proxy from the environment. A cloud VM (Claude Code,
// Codex Cloud) has no direct outbound TCP: HTTPS_PROXY / HTTP_PROXY (ALL_PROXY when it is an http(s):// URL; a socks one is
// ignored with one log line) names a CONNECT proxy, NO_PROXY the hosts reached directly (exact host, '.suffix' and 'suffix'
// domains, '*', host:port, IPv4 CIDR). `proxyAgent` gives `ws` an agent that asks the proxy for a tunnel (CONNECT host:port,
// Basic auth from the proxy URL's user:pass) and then speaks TLS to the target inside it – node trusts NODE_EXTRA_CA_CERTS by
// itself, so no `ca` is passed (the VM's proxy re-signs TLS with its own CA). A refused CONNECT fails with the proxy's status
// line, e.g. 'proxy refused telecoding-relay.onrender.com:443: 403 Forbidden (agent proxy: no rule …)'. No proxy in the
// environment, or the host is in NO_PROXY: undefined, and the caller connects as before.
// Owns: reading the proxy variables, the NO_PROXY match and the tunnelling agent. Never: logs the proxy's user or password,
// sends a target's own traffic to the proxy in plain text (a wss/https target is TLS inside the tunnel), or uses a socks proxy.

import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import type { Duplex } from 'node:stream';

export type ProxyEnv = Record<string, string | undefined>;

/** How long the proxy may take to open the tunnel when the caller names no timeout (ws passes its handshakeTimeout). */
const CONNECT_TIMEOUT_MS = 10_000;
/** At most this much of the proxy's refusal goes into the error (its status text, or the start of its body). */
const REASON_CHARS = 160;

/** Proxies already named as ignored (one line per process, not one per reconnect). */
const warned = new Set<string>();

const pick = (env: ProxyEnv, name: string): string | undefined => {
  const value = env[name.toLowerCase()] ?? env[name.toUpperCase()];
  return value?.trim() || undefined;
};

/** A proxy URL without its user and password (for log lines and errors). */
export function proxyLabel(proxy: URL): string { return `${proxy.protocol}//${proxy.host}`; }

const parseProxy = (value: string): URL | undefined => {
  try { return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `http://${value}`); } catch { return undefined; }
};

const ipv4 = (text: string): number | undefined => {
  if (net.isIPv4(text)) return text.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);
  return undefined;
};

const inCidr = (host: string, rule: string): boolean => {
  const [base, bits] = rule.split('/');
  const address = ipv4(host);
  const start = ipv4(base ?? '');
  const size = Number(bits);
  if (address === undefined || start === undefined || !Number.isInteger(size) || size < 0 || size > 32) return false;
  const span = 2 ** (32 - size);
  return Math.floor(address / span) === Math.floor(start / span);
};

const bare = (host: string) => host.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();

/** True when NO_PROXY (comma or space separated) says `host:port` is reached directly. */
export function bypassed(host: string, port: number, noProxy: string | undefined): boolean {
  if (!noProxy) return false;
  const name = bare(host);
  for (const raw of noProxy.split(/[\s,]+/)) {
    const entry = raw.trim().toLowerCase();
    if (!entry) continue;
    if (entry === '*') return true;
    if (entry.includes('/')) { if (inCidr(name, entry)) return true; continue; }
    // host:port (an IPv6 entry in brackets may carry one too); a bare IPv6 entry has no port
    const ported = /^(\[[^\]]+\]|[^:]+):(\d+)$/.exec(entry);
    const rule = bare(ported ? ported[1]! : entry);
    if (ported && Number(ported[2]) !== port) continue;
    const domain = rule.replace(/^\*?\./, '');
    if (name === domain || name.endsWith(`.${domain}`)) return true;
  }
  return false;
}

/** The proxy for `target` (ws/http: HTTP_PROXY, wss/https: HTTPS_PROXY, either: ALL_PROXY), or undefined (direct). */
export function proxyFor(target: string | URL, env: ProxyEnv = process.env, warn?: (line: string, fields?: Record<string, unknown>) => void): URL | undefined {
  let url: URL;
  try { url = new URL(target); } catch { return undefined; }
  const secure = url.protocol === 'wss:' || url.protocol === 'https:';
  if (!secure && url.protocol !== 'ws:' && url.protocol !== 'http:') return undefined;
  const port = Number(url.port) || (secure ? 443 : 80);
  if (bypassed(url.hostname, port, pick(env, 'no_proxy'))) return undefined;
  const named = pick(env, secure ? 'https_proxy' : 'http_proxy');
  const all = named ? undefined : pick(env, 'all_proxy');
  const proxy = parseProxy(named ?? all ?? '');
  if (!proxy) return undefined;
  if (proxy.protocol !== 'http:' && proxy.protocol !== 'https:') {
    if (!warned.has(proxyLabel(proxy))) { warned.add(proxyLabel(proxy)); warn?.('proxy from the environment ignored: only HTTP CONNECT proxies are supported', { proxy: proxyLabel(proxy) }); }
    return undefined;
  }
  return proxy;
}

/** The refused tunnel's error: the proxy's status line and its reason (status text or the body's first line). */
function refusal(target: string, response: http.IncomingMessage, body: string): Error {
  const reason = body.replace(/\s+/g, ' ').trim().slice(0, REASON_CHARS);
  const status = `${response.statusCode} ${response.statusMessage ?? ''}`.trim();
  const said = !reason ? '' : /^\(.*\)$/.test(reason) ? ` ${reason}` : ` (${reason})`;
  const error = new Error(`proxy refused ${target}: ${status}${said}`);
  (error as NodeJS.ErrnoException).code = 'EPROXY';
  return error;
}

/** The caller's own TLS choices that go to the target's TLS inside the tunnel (none of them is set on the meeting server's socket). */
const TLS_KEYS = ['ca', 'cert', 'key', 'pfx', 'passphrase', 'rejectUnauthorized', 'checkServerIdentity', 'minVersion', 'maxVersion', 'ciphers', 'session'] as const;

type Callback = (error: Error | null, socket?: net.Socket) => void;

/**
 * A tunnel through `proxy` to options.host:port; for a TLS target (`secure`), TLS inside it. Calls back once.
 * The CONNECT has the request's own timeout (ws: its handshakeTimeout); ws's handshake timer starts on the socket after it.
 */
function tunnel(proxy: URL, secure: boolean, options: http.ClientRequestArgs & tls.ConnectionOptions, done: Callback): void {
  const host = bare(String(options.host ?? options.hostname ?? 'localhost'));
  const port = Number(options.port) || (secure ? 443 : 80);
  const target = `${net.isIPv6(host) ? `[${host}]` : host}:${port}`;
  let finished = false;
  const finish = (error: Error | null, socket?: net.Socket) => { if (finished) { socket?.destroy(); return; } finished = true; done(error, socket); };
  const headers: Record<string, string> = { host: target };
  if (proxy.username || proxy.password) {
    const user = decodeURIComponent(proxy.username);
    const password = decodeURIComponent(proxy.password);
    headers['proxy-authorization'] = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
  }
  const request = (proxy.protocol === 'https:' ? https : http).request({
    method: 'CONNECT', host: bare(proxy.hostname), port: Number(proxy.port) || (proxy.protocol === 'https:' ? 443 : 80),
    path: target, headers, agent: false, setHost: false,
    ...(proxy.protocol === 'https:' ? { servername: net.isIP(bare(proxy.hostname)) ? '' : bare(proxy.hostname) } : {}),
  });
  // one deadline for the whole CONNECT (not an idle timer): a proxy that takes the connection and never answers ends here,
  // its socket with it (destroying the request alone left it open)
  let toProxy: net.Socket | undefined;
  request.once('socket', (socket: net.Socket) => { toProxy = socket; });
  const deadline = setTimeout(() => {
    finish(Object.assign(new Error(`proxy ${proxyLabel(proxy)} did not open a tunnel to ${target} in time`), { code: 'ETIMEDOUT' }));
    request.destroy();
    toProxy?.destroy();
  }, Number(options.timeout) || CONNECT_TIMEOUT_MS);
  request.once('error', (error: NodeJS.ErrnoException) => {
    clearTimeout(deadline);
    finish(Object.assign(new Error(`proxy ${proxyLabel(proxy)} not reachable (${error.code ?? error.message})`), { code: error.code ?? 'EPROXY' }));
  });
  request.once('connect', (response, socket, head) => {
    clearTimeout(deadline);
    if (finished) { socket.destroy(); return; }
    if (response.statusCode !== 200) {
      // the body of a refusal comes with the response on this socket; a short wait collects its first bytes
      let body = head.toString('utf8');
      const end = () => { socket.destroy(); finish(refusal(target, response, body)); };
      if (body.length >= REASON_CHARS) { end(); return; }
      const timer = setTimeout(end, 300);
      socket.on('data', (chunk: Buffer) => { body += chunk.toString('utf8'); if (body.length >= REASON_CHARS) { clearTimeout(timer); end(); } });
      socket.once('end', () => { clearTimeout(timer); end(); });
      socket.once('error', () => { clearTimeout(timer); end(); });
      return;
    }
    if (head.length) socket.unshift(head);
    if (!secure) { finish(null, socket); return; }
    const servername = options.servername !== undefined ? options.servername : (net.isIP(host) ? '' : host);
    const own = Object.fromEntries(TLS_KEYS.filter((key) => (options as Record<string, unknown>)[key] !== undefined).map((key) => [key, (options as Record<string, unknown>)[key]]));
    const secured = tls.connect({ ...(own as tls.ConnectionOptions), socket, ...(servername ? { servername } : {}), ALPNProtocols: ['http/1.1'] });
    finish(null, secured);
  });
  request.end();
}

/** An agent for `ws`/http(s) that tunnels through the environment's proxy, or undefined when `target` goes direct. */
export function proxyAgent(target: string | URL, env: ProxyEnv = process.env, warn?: (line: string, fields?: Record<string, unknown>) => void): http.Agent | undefined {
  const proxy = proxyFor(target, env, warn);
  if (!proxy) return undefined;
  const secure = /^(wss|https):/i.test(String(target));
  const Base = secure ? https.Agent : http.Agent;
  const agent = new (class extends Base {
    override createConnection(options: http.ClientRequestArgs, callback?: (error: Error | null, stream: Duplex) => void): undefined {
      tunnel(proxy, secure, options as http.ClientRequestArgs & tls.ConnectionOptions, (error, socket) => callback?.(error, socket as Duplex));
      return undefined;
    }
  })({ keepAlive: false });
  return agent as http.Agent;
}


/** `{ agent }` for ws/http options when `target` goes through the environment's proxy, else `{}` (direct, as before). */
export function proxied(target: string | URL, warn?: (line: string, fields?: Record<string, unknown>) => void): { agent?: http.Agent } {
  const agent = proxyAgent(target, process.env, warn);
  return agent ? { agent } : {};
}
