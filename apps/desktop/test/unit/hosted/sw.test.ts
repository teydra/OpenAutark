// The iPhone web app's service worker (src/ui/hosted/sw.ts) in node:vm, bundled with esbuild like the build does.
// identity-sync P8: it relays nothing – the device's files come from the cache the shell filled over the link (a file
// with the listed bytes passes, one not there is a 503, the shell is never asked); navigations get the shell; an ```app
// frame comes from the frames cache with its sandbox policy; a duplicate push is still shown, quietly; a clear still shows
// a notice on Apple's push service and only closes on any other (B-087: the hosted app in Chrome or Edge); a tap opens the
// app's scope plus the route, never the origin root. F29: a tampered copy or an unlisted script or stylesheet is a 403 and
// the shell is told; without a kept list a script is refused.
// Owns: these assertions. Never: a real browser or push service.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const ORIGIN = 'https://site.example';
const SCOPE = `${ORIGIN}/autark/app/`;
const code = buildSync({ entryPoints: [path.join(root, 'src/ui/hosted/sw.ts')], bundle: true, write: false, format: 'iife', platform: 'browser', target: 'es2022', logLevel: 'silent' }).outputFiles[0].text;

/** Values from the vm realm, compared as plain JSON. */
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

type Handler = (event: Record<string, unknown>) => void;
type Answer = (message: { path: string; headers: Array<[string, string]>; method: string }) => Array<Record<string, unknown>>;

function fakeCaches(seed: Record<string, Response> = {}) {
  const store = new Map<string, Response>(Object.entries(seed));
  const open = async () => ({
    match: async (key: string | { url: string }) => store.get(typeof key === 'string' ? key : key.url)?.clone(),
    put: async (key: string, response: Response) => { store.set(key, response); },
    add: async () => undefined,
  });
  return { store, caches: { open, delete: async () => true, keys: async () => [] } };
}

const APPLE = 'https://web.push.apple.com/QA_iphone';
const FCM = 'https://fcm.googleapis.com/fcm/send/chrome_1';

function worker(options: { answer?: Answer; seed?: Record<string, Response>; open?: Array<{ tag: string; data?: unknown; close(): void }>; endpoint?: string } = {}) {
  const handlers = new Map<string, Handler>();
  const asked: Array<{ path: string; headers: Array<[string, string]>; method: string }> = [];
  const shown: Array<{ title: string; options: Record<string, unknown> }> = [];
  const opened: string[] = [];
  const posted: unknown[] = [];
  const shell = {
    id: 'c1', url: `${SCOPE}#/home`, type: 'window', focused: true,
    focus: async () => undefined,
    postMessage: (message: { type?: string; path: string; headers: Array<[string, string]>; method: string }, ports?: Array<{ postMessage(m: unknown): void }>) => {
      if (message?.type !== 'hosted.fetch') { posted.push(message); return; }
      asked.push(message);
      for (const reply of (options.answer ?? (() => [{ t: 'error', offline: true }]))(message)) ports![0].postMessage(reply);
    },
  };
  const { store, caches } = fakeCaches(options.seed);
  const scope = {
    registration: {
      scope: SCOPE,
      showNotification: async (title: string, shownOptions: Record<string, unknown>) => { shown.push({ title, options: shownOptions }); },
      getNotifications: async (filter?: { tag?: string }) => (options.open ?? []).filter((n) => !filter?.tag || n.tag === filter.tag),
      pushManager: { getSubscription: async () => (options.endpoint ? { endpoint: options.endpoint } : null) },
    },
    clients: { get: async (id: string) => (id === 'c1' ? shell : undefined), matchAll: async () => [shell], openWindow: async (url: string) => { opened.push(url); }, claim: async () => undefined },
    skipWaiting: async () => undefined,
    location: new URL(`${SCOPE}sw.js`),
    addEventListener: (type: string, fn: Handler) => { handlers.set(type, fn); },
  };
  const shellFetch = async (input: string) => new Response(`shell ${input}`, { status: 200 });
  vm.runInContext(code, vm.createContext({ self: scope, URL, Request, Response, Headers, ReadableStream, MessageChannel, Uint8Array, TypeError, TextDecoder, JSON, Promise, console, caches, crypto, fetch: shellFetch, setTimeout, clearTimeout }));
  const request = (url: string, init: { mode?: string; method?: string; headers?: Record<string, string>; destination?: string } = {}) => ({
    url, method: init.method ?? 'GET', mode: init.mode ?? 'cors', destination: init.destination ?? '', headers: new Headers(init.headers ?? {}), arrayBuffer: async () => new ArrayBuffer(0),
  });
  const fetchVia = async (url: string, init: { mode?: string; clientId?: string; destination?: string } = {}): Promise<Response | undefined> => {
    let response: Promise<Response> | Response | undefined;
    handlers.get('fetch')!({ request: request(url, init), clientId: init.clientId ?? 'c1', respondWith: (value: Promise<Response> | Response) => { response = value; } });
    return response ? await response : undefined;
  };
  const dispatch = async (type: string, event: Record<string, unknown>) => {
    const pending: Array<Promise<unknown>> = [];
    handlers.get(type)!({ ...event, waitUntil: (promise: Promise<unknown>) => pending.push(promise) });
    await Promise.all(pending);
  };
  return { fetchVia, dispatch, asked, shown, opened, posted, store };
}

const FILES = { 'main.js': 'import "./chunks/a-X.js"', 'chunks/a-X.js': 'export const a = 1', 'main.css': 'body{}' };
const KEPT = `${SCOPE}ui-hashes.json`;
const hashed = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).map(([file, body]) => [file, createHash('sha256').update(body).digest('hex')]));
const keptList = (files: Record<string, string>) => new Response(JSON.stringify({ files: hashed(files) }));
const refusals = (posted: unknown[]) => plain(posted.filter((m) => (m as { type?: string }).type === 'hosted.refused'));
/** The cache as the shell filled it (pc-ui.ts): the list and every file with the listed bytes. */
const filled = (files: Record<string, string> = FILES) => ({ [KEPT]: keptList(files), ...Object.fromEntries(Object.entries(files).map(([file, body]) => [`${SCOPE}${file}`, new Response(body)])) });

test('identity-sync P8: the device\'s files come from the cache the shell filled – with the listed bytes; nothing is relayed; a file not there is a 503', async () => {
  const sw = worker({ seed: filled() });
  const main = await sw.fetchVia(`${SCOPE}main.js`, { destination: 'script' });
  assert.equal(main!.status, 200);
  assert.equal(await main!.text(), FILES['main.js']);
  assert.equal(await (await sw.fetchVia(`${SCOPE}chunks/a-X.js`, { destination: 'script' }))!.text(), 'export const a = 1');
  assert.equal(await (await sw.fetchVia(`${SCOPE}main.css`, { destination: 'style' }))!.text(), 'body{}');
  const missing = await sw.fetchVia(`${SCOPE}icons/x.png`, { destination: 'image' });
  assert.equal(missing!.status, 503);
  assert.match(await missing!.text(), /not on this phone yet/);
  assert.equal(sw.asked.length, 0, 'the worker never asks the shell for a file (no relay since P8)');
  assert.deepEqual(refusals(sw.posted), []);
});

test('navigations get the shell; an ```app frame comes from the frames cache with its sandbox policy; other origins and paths are not touched', async () => {
  const frame = `${SCOPE}sandbox/frame/msg_1-0`;
  const policy = "default-src 'none'; script-src 'unsafe-inline'";
  const sw = worker({ seed: { [frame]: new Response('<html>app</html>', { headers: { 'content-type': 'text/html', 'content-security-policy': policy } }) } });
  assert.equal(await (await sw.fetchVia(`${SCOPE}#/chat/c1`, { mode: 'navigate' }))!.text(), `shell ${SCOPE}`);
  assert.equal(await (await sw.fetchVia(`${SCOPE}settings`, { mode: 'navigate' }))!.text(), `shell ${SCOPE}`);
  const shown = (await sw.fetchVia(frame, { mode: 'navigate', clientId: '' }))!;
  assert.equal(await shown.text(), '<html>app</html>');
  assert.equal(shown.headers.get('content-security-policy'), policy, 'with its sandbox policy');
  assert.equal((await sw.fetchVia(`${SCOPE}sandbox/frame/gone-1`, { mode: 'navigate', clientId: '' }))!.status, 404);
  assert.equal(await sw.fetchVia(`${ORIGIN}/autark/download/`), undefined);
  assert.equal(await sw.fetchVia('https://other.example/autark/app/main.js'), undefined);
});
test('pushes always show a notice on iOS: a duplicate quietly, a clear quietly; a tap opens the scope plus the route', async () => {
  const closed: string[] = [];
  const open = [{ tag: 'chat:c1', data: { id: 'n1' }, close: () => closed.push('chat:c1') }];
  const sw = worker({ open, endpoint: APPLE });
  const push = (payload: unknown) => sw.dispatch('push', { data: { json: () => payload, text: () => JSON.stringify(payload) } });
  await push({ title: 'Mara', body: 'Done', tag: 'chat:c1', id: 'n1', url: '/#/chat/c1' });
  assert.equal(sw.shown.length, 1, 'shown although another PC showed it already');
  assert.equal(sw.shown[0].options.silent, true);
  assert.equal(sw.shown[0].options.renotify, false);
  assert.equal(sw.shown[0].options.icon, '/autark/app/app-icon.png');
  await push({ clear: 'chat:c1', tag: 'chat:c1', title: 'Mara', body: 'Done', silent: true });
  assert.equal(sw.shown.length, 2, 'a clear still shows a notice (iOS revokes silent pushes)');
  assert.ok(closed.length >= 2);
  assert.deepEqual(sw.posted.filter((m) => (m as { type?: string }).type === 'wf.wake').length, 2, 'every push wakes the shell');
  await sw.dispatch('notificationclick', { notification: { data: { url: '/#/chat/c9' }, close: () => undefined } });
  assert.deepEqual(plain(sw.posted.at(-1)), { type: 'wf.navigate', url: `${SCOPE}#/chat/c9` });
});

test('B-087: in Chrome or Edge (not Apple’s push service) a clear closes the notice and shows none – no dismissed notice comes back, no blank one', async () => {
  const closed: string[] = [];
  const open = [{ tag: 'chat:c1', data: { id: 'n1' }, close: () => closed.push('chat:c1') }];
  const sw = worker({ open, endpoint: FCM });
  const push = (payload: unknown) => sw.dispatch('push', { data: { json: () => payload, text: () => JSON.stringify(payload) } });
  await push({ clear: 'chat:c1', tag: 'chat:c1', title: 'Mara', body: 'Done', silent: true, id: 'n1' }); // read on the PC
  await push({ clear: 'chat:c1' }); // a ring ended (runtime/calls/ring.ts)
  assert.equal(sw.shown.length, 0, 'nothing shown again');
  assert.deepEqual(closed, ['chat:c1', 'chat:c1'], 'each clear closes the tag’s notice');
  assert.equal(sw.posted.filter((m) => (m as { type?: string }).type === 'wf.wake').length, 2, 'every push still wakes the shell');
  const none = worker({ open: [] });
  await none.dispatch('push', { data: { json: () => ({ clear: 'chat:c2' }), text: () => '' } });
  assert.equal(none.shown.length, 0, 'no subscription found: nothing shown either');
});

test('F29: a tampered copy is a 403 that says why and the shell is told; a script or stylesheet the device does not list is refused', async () => {
  const sw = worker({ seed: { ...filled(), [`${SCOPE}main.js`]: new Response('steal(localStorage)'), [`${SCOPE}evil.js`]: new Response('x') } });
  const main = await sw.fetchVia(`${SCOPE}main.js`, { destination: 'script' });
  assert.equal(main!.status, 403);
  assert.match(await main!.text(), /did not run main\.js: it is not one of Autark’s own files/);
  const evil = await sw.fetchVia(`${SCOPE}evil.js`, { destination: 'script' });
  assert.equal(evil!.status, 403, 'not on the list');
  const style = await sw.fetchVia(`${SCOPE}other.css`, { destination: 'style' });
  assert.equal(style!.status, 403, 'a stylesheet counts as code too');
  assert.deepEqual((refusals(sw.posted) as Array<{ file: string }>).map((m) => m.file), ['main.js', 'evil.js', 'other.css']);
  assert.equal(sw.asked.length, 0);
});
test('F29: without a kept list and without a PC to ask, a script is refused, never run unchecked', async () => {
  const sw = worker();
  const main = await sw.fetchVia(`${SCOPE}main.js`, { destination: 'script' });
  assert.equal(main!.status, 403);
  assert.deepEqual(refusals(sw.posted), [{ type: 'hosted.refused', file: 'main.js' }]);
});
