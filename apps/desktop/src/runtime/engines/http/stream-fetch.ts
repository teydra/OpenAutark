// The HTTP engines' fetch (09.12.2026, task 3.4.32). Node's global fetch (undici) cuts a request that gets no response headers
// for 5 minutes (headersTimeout) or no body bytes for 5 minutes (bodyTimeout) – a timer of its own, under every engine. A local
// model on a weak PC reads a long prompt for longer than that and sends nothing meanwhile: the request was cut at 5:00, the
// error read as an overloaded provider, the account cooled for 5 minutes, and the turn never finished (Sara, llama3.2:3b, 8
// loops in an hour). So a request here has no timer of its own: how long an engine may stay silent is decided in one place,
// agents/stall-watch.ts (the caller's `signal` ends the request, as fetch's does).
// Owns: one request without undici's timers, answered as a fetch Response. Never: retries, redirects (the engines refuse them),
// proxies, decompression (it sends no Accept-Encoding, so answers come plain – keep it that way), or a time limit.

import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';
import type { FetchFn } from './common.ts';

/** `fetch` for these engines: the same Request/Response shape, no headers or body timeout. */
export const streamFetch: FetchFn = (url, init) => new Promise<Response>((resolve, reject) => {
  const target = new URL(url);
  const headers = new Headers(init.headers);
  if (init.body !== undefined && init.body !== null && typeof init.body !== 'string') throw new TypeError('streamFetch sends a text body only.');
  const body = typeof init.body === 'string' ? init.body : undefined;
  if (body !== undefined && !headers.has('content-length')) headers.set('content-length', String(Buffer.byteLength(body)));
  const send = target.protocol === 'https:' ? https.request : http.request;
  const request = send(target, { method: init.method ?? 'GET', headers: Object.fromEntries(headers), ...(init.signal ? { signal: init.signal } : {}) }, (response) => {
    const answer = new Headers();
    for (const [name, value] of Object.entries(response.headers)) for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) answer.append(name, item);
    const status = response.statusCode ?? 502;
    const empty = status === 204 || status === 304 || init.method === 'HEAD';
    if (empty) response.resume();
    resolve(new Response(empty ? null : Readable.toWeb(response) as ReadableStream<Uint8Array>, { status, statusText: response.statusMessage ?? '', headers: answer }));
  });
  request.on('error', reject);
  request.end(body);
});
