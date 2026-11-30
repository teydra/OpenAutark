// Service worker of the iPhone web app (B-078 follow-up; built to apps/website/src/app/sw.js, scope <site>/app/). It holds
// no socket – iOS ends idle workers – and since identity-sync P8 (30.11.2026) relays nothing: the device's interface files
// come over the link as calls (the shell's pc-ui.ts puts each into the cache 'autark-pc' after checking it against the
// device's list), and this worker serves a path under the scope from that cache – the UI's relative paths (chunks, icons,
// the worklet) work unchanged. A file that is not there answers 503 (the shell fetches the whole list before it mounts the
// UI, so only a start without any copy meets it). An ```app frame the page fetched over the link (blocks.sandboxDoc) is
// put into 'autark-frames' by the shell and served from there with its sandbox policy. The shell's own files are
// network-first in 'autark-shell'. Pushes always show a notice (sw-notify.ts, iOS); a clear shows one again only on
// Apple's push service (B-087: elsewhere it just closes).
// F29: a file on the device's list (ui-hashes.ts) and every script, stylesheet or worker reach the page only with the
// bytes the device lists – a copy that differs or a script the list does not name is refused with a 403 that says why,
// and the shell page is told ({type:'hosted.refused', file}).
// Owns: that routing, caching and refusing. Never: holds the key, fetches anything from a device, or serves a frame
// without its sandbox policy.

import { wireNotifications, type NotifyScope } from '../pwa/sw-notify.ts';
import { CODE, FRAME_CACHE, PC_CACHE, UiHashCheck } from './ui-hashes.ts';

export {};

interface ExtendableEvent extends Event { waitUntil(promise: Promise<unknown>): void }
interface FetchEvent extends ExtendableEvent { request: Request; clientId: string; respondWith(response: Response | Promise<Response>): void }
interface ClientLike { id?: string; url: string; type?: string; focused?: boolean; visibilityState?: string; focus(): Promise<unknown>; postMessage(message: unknown, transfer?: unknown[]): void }
interface HostedScope extends Omit<NotifyScope, 'clients' | 'addEventListener'> {
  clients: {
    get(id: string): Promise<ClientLike | undefined>;
    claim(): Promise<void>;
    matchAll(options: { type: 'window'; includeUncontrolled: boolean }): Promise<ClientLike[]>;
    openWindow(url: string): Promise<unknown>;
  };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', fn: (event: ExtendableEvent) => void): void;
  addEventListener(type: 'fetch', fn: (event: FetchEvent) => void): void;
  addEventListener(type: 'push' | 'notificationclick' | 'notificationclose', fn: (event: never) => void): void;
}

const sw = self as unknown as HostedScope;
const SCOPE = new URL(sw.registration?.scope ?? './', sw.location.href);
const BASE = SCOPE.pathname; // '/autark/app/'
const SHELL_CACHE = 'autark-shell';
/** F29: the device's list of its UI files – as the shell kept it (the worker never asks a device itself). */
const hashes = new UiHashCheck(caches, SCOPE.href, async () => undefined);
/** The shell's own files; everything else under the scope is the device's. */
const SHELL = new Set(['', 'index.html', 'shell.js', 'sw.js', 'app.webmanifest', 'app-icon.png', 'app-icon-512.png']);
const NOT_HERE = 'This part of Autark is not on this phone yet. Open the app while a device of the company is online.';

sw.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await Promise.all(['', 'shell.js', 'app.webmanifest', 'app-icon.png'].map((file) => cache.add(new URL(file, SCOPE).href).catch(() => undefined)));
    await sw.skipWaiting();
  })());
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(sw.clients.claim());
});

/** The shell document of a request: the requesting window, else an open shell window. */
async function shellClient(clientId: string): Promise<ClientLike | undefined> {
  const isShell = (client: ClientLike | undefined) => {
    if (!client) return false;
    const path = new URL(client.url).pathname;
    return path === BASE || path === `${BASE}index.html`;
  };
  const own = clientId ? await sw.clients.get(clientId).catch(() => undefined) : undefined;
  if (isShell(own)) return own;
  const windows = (await sw.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter(isShell);
  return windows.find((client) => client.focused) ?? windows.find((client) => client.visibilityState === 'visible') ?? windows[0];
}

const notHere = (): Response => new Response(NOT_HERE, { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } });

async function shellFile(request: Request | string, key: string): Promise<Response> {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(request, { cache: 'no-cache' });
    if (response.ok) cache.put(key, response.clone()).catch(() => undefined);
    return response;
  } catch {
    return (await cache.match(key)) ?? notHere();
  }
}

/** F29: what the page gets instead of a file that is not the device's own; the shell page shows why. */
async function refuse(file: string, clientId: string): Promise<Response> {
  (await shellClient(clientId).catch(() => undefined))?.postMessage({ type: 'hosted.refused', file });
  return new Response(`Autark did not run ${file}: it is not one of Autark’s own files.`, { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } });
}

/** A file of the device's interface, from the cache the shell filled – only with the listed bytes. */
async function pcFile(request: Request, rel: string, clientId: string): Promise<Response> {
  const copy = await (await caches.open(PC_CACHE)).match(new URL(rel, SCOPE).href);
  if (!copy) return CODE.has(request.destination) && !(await hashes.listed(rel)) ? refuse(rel, clientId) : notHere();
  return (await hashes.own(rel, copy, false)) ?? refuse(rel, clientId);
}

/** An ```app frame the shell kept (blocks.sandboxDoc), with its sandbox policy; gone: 404 (the page asks again). */
async function frame(url: string): Promise<Response> {
  return (await (await caches.open(FRAME_CACHE)).match(url)) ?? new Response('This app frame is gone; open it again.', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
}

sw.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== SCOPE.origin || !url.pathname.startsWith(BASE)) return;
  const rel = url.pathname.slice(BASE.length);
  if (rel.startsWith('sandbox/frame/')) return event.respondWith(frame(url.origin + url.pathname));
  // The shell document for itself and for any page under the scope (a reload on a route).
  if (request.mode === 'navigate') return event.respondWith(shellFile(SCOPE.href, SCOPE.href));
  if (SHELL.has(rel)) return event.respondWith(shellFile(request, url.href));
  event.respondWith(pcFile(request, rel, event.clientId));
});

wireNotifications(sw as unknown as NotifyScope, { home: BASE, icon: `${BASE}app-icon.png`, alwaysShow: true });
