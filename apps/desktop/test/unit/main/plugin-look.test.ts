// 25.12.2026: a dashboard as pictures (main/plugin-look.ts, host op 'plugin.look'): one window per look and gone after it, also
// after an error; each picture its own secret address, its size and its calls; what the window may load; and the one thing that
// must hold: a dashboard's calls go out as a page's, so what only the person may do is refused, over the real runtime server.
// Owns: these assertions only. Never: opens an Electron window (fakes); the drawn page (test/ui/plugin-look-window.test.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HostServices, type HostServicesDeps } from '../../../src/main/host-services.ts';
import type { Serve } from '../../../src/main/hidden-jobs.ts';
import { LOOK_ORIGIN, lookSrc, PluginLooks, type LookWindow, type PluginLookDeps } from '../../../src/main/plugin-look.ts';
import type { ElectronAnalyzerDeps } from '../../../src/main/media-analyzer-window.ts';
import { lookMayLoad, lookWindows } from '../../../src/main/plugin-look-window.ts';
import { RpcClient } from '../../../src/main/runtime/rpc-client.ts';
import { createElectronHost, HostBridgeClient } from '../../../src/runtime/host-electron.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { createSecurity } from '../../../src/runtime/security/service.ts';
import { parseRuntimeMessage, type HostRequest } from '../../../src/shared/api/host-bridge.ts';
import { LOOK_LIMITS, LOOK_SHOTS, type LookAsk } from '../../../src/shared/model/plugin-look.ts';
import { TestClient, rpcFixture } from '../rpc/s1-helpers.ts';

const ask = (more: Partial<LookAsk> = {}): LookAsk => ({
  id: 'my-day', title: 'My day', html: '<p>Hello</p>', policy: "default-src 'none'", internet: false, css: ':root{--x:1}', state: { seen: 2 }, settings: { town: 'Linz' }, answers: { today: 'Rain' }, shots: [...LOOK_SHOTS], ...more,
});

/** What the page in the window does, given a way to ask main. */
type Page = (at: { url: string; get(part: string): Promise<Response>; post(part: string, value: unknown): Promise<Response>; serve: Serve }) => Promise<void>;
const quiet: Page = async ({ post }) => { await post('done', {}); };

function looks(page: Page, more: Partial<PluginLookDeps> = {}, window: Partial<LookWindow> = {}) {
  const log: string[] = [];
  const urls: string[] = [];
  const timers: Array<() => void> = [];
  let gone = (): void => undefined;
  const made = new PluginLooks({
    setTimer: (fn: () => void) => { timers.push(fn); return fn; }, clearTimer: () => undefined,
    script: () => 'SCRIPT', styles: () => 'STYLES', call: async () => null,
    open: (serve): LookWindow => {
      log.push('open');
      return {
        load: async (url) => {
          urls.push(url);
          const get = (part: string) => serve(new Request(url + part));
          const post = (part: string, value: unknown) => serve(new Request(url + part, { method: 'POST', body: JSON.stringify(value) }));
          await page({ url, get, post, serve }).catch((error: Error) => { if (error instanceof assert.AssertionError) console.error(error.message); throw error; });
        },
        empty: async () => undefined,
        shape: async ({ width, height, dark }) => { log.push(`${width}x${height} ${dark ? 'dark' : 'light'}`); },
        picture: async (width) => new TextEncoder().encode(`PNG ${width}`),
        onGone: (listener) => { gone = listener; },
        destroy: () => { log.push('destroy'); },
        ...window,
      };
    },
    ...more,
  });
  return { made, log, urls, timers, gone: () => gone() };
}

test('a look: four pictures from one window, each under an address of its own, and the window is gone after it', async () => {
  const { made, log, urls } = looks(quiet);
  const { pictures } = await made.look(ask());
  assert.deepEqual(log, ['open', '360x740 light', '360x740 dark', '1200x800 light', '1200x800 dark', 'destroy']);
  assert.deepEqual(pictures.map(({ width, height, dark }) => [width, height, dark]), [[360, 740, false], [360, 740, true], [1200, 800, false], [1200, 800, true]]);
  assert.equal(new TextDecoder().decode(pictures[2]!.png), 'PNG 1200');
  assert.equal(new Set(urls).size, 4);
  for (const url of urls) assert.match(url, /^wf-file:\/\/plugin-look\/[0-9a-f-]{36}\/$/);
});

test('the window gets the page, what it needs to know, and the dashboard under its own policy; nothing else and nothing later', async () => {
  let late: (() => Promise<Response>) | undefined;
  const { made } = looks(async ({ url, get, post, serve }) => {
    const page = await get('');
    assert.match(page.headers.get('Content-Security-Policy') ?? '', /^default-src 'none'; .*frame-src wf-sandbox:/);
    assert.equal(page.headers.get('X-DNS-Prefetch-Control'), 'off');
    assert.match(await page.text(), /data-theme="dark" data-platform="pwa"/);
    assert.equal(await (await get('page.js')).text(), 'SCRIPT');
    assert.deepEqual(await (await get('spec')).json(), { src: lookSrc('my-day'), title: 'My day', state: { seen: 2 }, settings: { town: 'Linz' }, answers: { today: 'Rain' }, css: ':root{--x:1}', internet: false });
    const dashboard = await serve(new Request(lookSrc('my-day')));
    assert.equal(dashboard.headers.get('Content-Security-Policy'), "default-src 'none'");
    assert.equal(dashboard.headers.get('Connection-Allowlist'), '(response-origin)');
    assert.equal(dashboard.headers.get('X-DNS-Prefetch-Control'), 'off', 'a name in a link is no way out either');
    assert.equal(await dashboard.text(), '<p>Hello</p>');
    assert.equal((await serve(new Request(lookSrc('other')))).status, 404, 'no other dashboard');
    assert.equal((await serve(new Request(`${LOOK_ORIGIN}/guess/call`, { method: 'POST', body: '{}' }))).status, 404, 'not without the address');
    assert.equal((await get('nothing')).status, 404);
    late = () => serve(new Request(`${url}call`, { method: 'POST', body: '{"method":"agents.list"}' }));
    await post('done', {});
  });
  await made.look(ask({ shots: [{ width: 360, dark: true }] }));
  assert.equal((await late!()).status, 410);
});

test('its calls are told with their time and size, a refused one with its words, an open one as open; events never leave', async () => {
  const sent: string[] = [];
  const { made } = looks(async ({ post }) => {
    assert.deepEqual(await (await post('call', { method: 'agents.list' })).json(), { result: [1, 2] });
    assert.deepEqual(await (await post('call', { method: 'chats.send', params: {} })).json(), { error: { code: 'forbidden', message: 'Not for a page.' } });
    assert.deepEqual(await (await post('call', { method: 'events.subscribe', params: { topics: ['chats'] } })).json(), { result: { ok: true } });
    void post('call', { method: 'messages.list' });
    while (!sent.includes('messages.list')) await new Promise((resolve) => setImmediate(resolve)); // the wait counts from here
    await new Promise((resolve) => setTimeout(resolve, 30));
    await post('done', { loading: true, error: 'x is not defined', wide: 512.4, other: 'dropped' });
  }, {
    call: async (method) => {
      sent.push(method);
      if (method === 'chats.send') throw Object.assign(new Error('Not for a page.'), { code: 'forbidden' });
      if (method === 'messages.list') return new Promise(() => undefined);
      if (method !== 'agents.list') throw new Error(`${method} went out.`);
      return [1, 2];
    },
  });
  const { pictures: [picture] } = await made.look(ask({ shots: [{ width: 360, dark: false }] }));
  assert.deepEqual(sent, ['agents.list', 'chats.send', 'messages.list']);
  const [read, refused, open] = picture!.calls;
  assert.deepEqual({ ...read, ms: 0 }, { method: 'agents.list', ms: 0, bytes: 5 });
  assert.deepEqual({ ...refused, ms: 0 }, { method: 'chats.send', ms: 0, bytes: 0, error: 'Not for a page.' });
  assert.deepEqual({ ...open, ms: 0 }, { method: 'messages.list', ms: 0, bytes: 0, open: true });
  assert.ok(open!.ms >= 20 && open!.ms < 5000, `how long it waited, not when it began (${open!.ms})`);
  assert.deepEqual([picture!.loading, picture!.error, picture!.wide, 'other' in picture!], [true, 'x is not defined', 512, false]);
});

test('a look answers so many calls and tells a hundred of a picture; the one it refuses is told, and the next look begins anew', async () => {
  let sent = 0;
  const answers: Array<{ result?: unknown; error?: { code: string; message: string } }> = [];
  const { made } = looks(async ({ post }) => {
    for (let n = 0; n < 300; n++) {
      await post('call', { method: 'events.subscribe' });
      answers.push(await (await post('call', { method: 'agents.list' })).json() as (typeof answers)[number]);
    }
    await post('done', {});
  }, { call: async () => { sent += 1; return []; } });
  const two = { shots: [{ width: 360, dark: false }, { width: 360, dark: true }] };
  const { pictures: [first, second] } = await made.look(ask(two));
  assert.deepEqual([sent, LOOK_LIMITS.allCalls], [500, 500]);
  assert.deepEqual([first!.calls.length, first!.calls.some((call) => call.error)], [100, false]);
  assert.deepEqual([answers[499]!.error, answers[500]!.error?.code], [undefined, 'rate_limited']);
  assert.match(answers[500]!.error!.message, /answers at most 500 calls/);
  assert.equal(second!.calls.length, 100);
  assert.equal(second!.calls.at(-1)!.error, answers[500]!.error!.message, 'whoever builds the page reads it');
  await made.look(ask(two));
  assert.deepEqual([sent, answers[600]!.error], [1000, undefined]);
});

test('what a page sends has an end: a call too large is not sent, and long words are cut in what the look tells', async () => {
  const sent: string[] = [];
  const long = 'y'.repeat(600);
  const { made } = looks(async ({ post }) => {
    const large = await (await post('call', { method: 'agents.list', params: 'x'.repeat(LOOK_LIMITS.bodyBytes) })).json();
    assert.deepEqual(large, { error: { code: 'bad_request', message: 'The call is too large.' } });
    const refused = await (await post('call', { method: 'chats.send' })).json() as { error: { message: string } };
    assert.equal(refused.error.message, long, 'the page itself gets every word');
    await post('done', { error: 'x'.repeat(600), code: Array.from({ length: 12 }, () => 'n'.repeat(150)) });
  }, { call: async (method) => { sent.push(method); throw Object.assign(new Error(long), { code: 'forbidden' }); } });
  const { pictures: [picture] } = await made.look(ask({ shots: [{ width: 360, dark: false }] }));
  assert.deepEqual(sent, ['chats.send']);
  assert.equal(picture!.error, 'x'.repeat(500));
  assert.deepEqual(picture!.code, Array.from({ length: 10 }, () => 'n'.repeat(100)));
  assert.equal(picture!.calls[0]!.error, 'y'.repeat(500));
});

test('a call that arrives while its picture is made, and ends after it, is not sent', async () => {
  const sent: string[] = [];
  let end = (): void => undefined;
  let late: Promise<Response> | undefined;
  const { made } = looks(async ({ url, post, serve }) => {
    const slow = new ReadableStream<Uint8Array>({ start: (body) => { end = () => { body.enqueue(new TextEncoder().encode('{"method":"agents.list"}')); body.close(); }; } });
    late = serve(new Request(`${url}call`, { method: 'POST', body: slow, duplex: 'half' } as RequestInit));
    await post('done', {});
  }, { call: async (method) => { sent.push(method); return []; } });
  await made.look(ask({ shots: [{ width: 360, dark: false }] }));
  end();
  assert.deepEqual([(await late!).status, sent], [410, []]);
});

test('every picture begins with nothing kept from before, also after a look that failed; without that there is no picture', async () => {
  const order: string[] = [];
  let works = false;
  const { made } = looks(async (at) => { if (!works) throw new Error('no page'); await quiet(at); }, {}, {
    empty: async () => { order.push('empty'); }, shape: async ({ dark }) => { order.push(dark ? 'dark' : 'light'); },
  });
  const two = ask({ shots: [{ width: 360, dark: false }, { width: 360, dark: true }] });
  await assert.rejects(made.look(two), /did not load/);
  works = true;
  await made.look(two);
  assert.deepEqual(order, ['empty', 'light', 'empty', 'light', 'empty', 'dark']);

  const full = looks(quiet, {}, { empty: () => Promise.reject(new Error('locked')) });
  await assert.rejects(full.made.look(two), /could not be drawn/);
  assert.deepEqual(full.log, ['open', 'destroy']);
});

test('the window empties the session all looks share: what its servers kept in it, and their sign-ins', async () => {
  const cleared: string[] = [];
  const session = {
    setPermissionRequestHandler: () => undefined, setPermissionCheckHandler: () => undefined, setDevicePermissionHandler: () => undefined,
    webRequest: { onBeforeRequest: () => undefined }, on: () => undefined, protocol: { handle: () => undefined },
    clearStorageData: async (only?: unknown) => { cleared.push(`storage ${only === undefined ? 'whole' : 'in part'}`); }, clearAuthCache: async () => { cleared.push('sign-ins'); },
  };
  class Window {
    webContents = { setAudioMuted: () => undefined, on: () => undefined, setWindowOpenHandler: () => undefined, debugger: {} };
    on(): void { /* nothing closes here */ }
  }
  const open = lookWindows({ BrowserWindow: Window, fromPartition: () => session } as unknown as ElectronAnalyzerDeps);
  await open(async () => new Response()).empty();
  assert.deepEqual(cleared.sort(), ['sign-ins', 'storage whole']);
});

test('a picture the compositor refuses or leaves empty is asked for again; then the page gives its own, or the reason is told', async () => {
  const refused = () => Promise.reject(new Error('UnknownVizError'));
  const image = (bytes: string) => ({ isEmpty: () => !bytes, getSize: () => ({ width: 360 }), toPNG: () => Buffer.from(bytes) });
  const drawn = async (): Promise<unknown> => ({ data: Buffer.from('own').toString('base64') });
  const picture = async (captures: Array<() => Promise<unknown>>, attached = true, own = drawn) => {
    const sent: string[] = [];
    let asked = 0;
    class Window {
      webContents = {
        setAudioMuted: () => undefined, on: () => undefined, setWindowOpenHandler: () => undefined,
        capturePage: () => captures[Math.min(asked++, captures.length - 1)]!(),
        debugger: { isAttached: () => attached, sendCommand: (method: string) => { sent.push(method); return own(); } },
      };
      on(): void { /* nothing closes here */ }
    }
    const session = {
      setPermissionRequestHandler: () => undefined, setPermissionCheckHandler: () => undefined, setDevicePermissionHandler: () => undefined,
      webRequest: { onBeforeRequest: () => undefined }, on: () => undefined, protocol: { handle: () => undefined },
    };
    const open = lookWindows({ BrowserWindow: Window, fromPartition: () => session } as unknown as ElectronAnalyzerDeps);
    const png = await open(async () => new Response()).picture(360).then((bytes) => new TextDecoder().decode(bytes), (error: Error) => `no: ${error.message}`);
    return { png, asked, sent };
  };
  const [again, own, none, empty] = await Promise.all([
    picture([refused, async () => image(''), async () => image('third')]), picture([refused]), picture([refused], false), picture([async () => image('')], false),
  ]);
  assert.deepEqual(again, { png: 'third', asked: 3, sent: [] });
  assert.deepEqual(own, { png: 'own', asked: 5, sent: ['Page.captureScreenshot'] });
  assert.deepEqual([none.png, empty.png], ['no: UnknownVizError', 'no: the picture stayed empty']);
  const [failed, nothing] = await Promise.all([picture([refused], true, () => Promise.reject(new Error('Target closed'))), picture([refused], true, async () => ({}))]);
  assert.deepEqual([failed.png, nothing.png], ['no: UnknownVizError', 'no: UnknownVizError'], 'the first reason is told');
  assert.deepEqual([failed.sent.length, nothing.sent.length], [1, 1]);
});

test('a longer page gets a taller window, up to the limit', async () => {
  const { made, log } = looks(async ({ post }) => {
    assert.deepEqual(await (await post('grow', { height: 1234.2 })).json(), { height: 1235 });
    assert.deepEqual(await (await post('grow', { height: 99_999 })).json(), { height: LOOK_LIMITS.maxHeight });
    assert.equal((await post('grow', { height: 'tall' })).status, 400);
    await post('done', { cut: true });
  });
  const { pictures: [picture] } = await made.look(ask({ shots: [{ width: 360, dark: false }] }));
  assert.deepEqual(log, ['open', '360x740 light', '360x1235 light', '360x2400 light', 'destroy']);
  assert.deepEqual([picture!.height, picture!.cut], [2400, true]);
});

test('one look at a time; more than a few waiting are turned away', async () => {
  const { made, log } = looks(quiet);
  const one = { shots: [{ width: 360, dark: false }] };
  const all = await Promise.allSettled([1, 2, 3, 4].map(() => made.look(ask(one))));
  assert.deepEqual(all.map(({ status }) => status), ['fulfilled', 'fulfilled', 'fulfilled', 'rejected']);
  assert.match(String((all[3] as PromiseRejectedResult).reason.message), /being drawn\. Try again/);
  assert.deepEqual(log, [1, 2, 3].flatMap(() => ['open', '360x740 light', 'destroy']));
});

test('a page that never rests, a window that closes or gives no picture: the look says so, its window goes, the next one works', async () => {
  let stuck = true;
  const never = looks(async (at) => { if (!stuck) await quiet(at); });
  const running = never.made.look(ask());
  while (!never.timers.length) await new Promise((resolve) => setImmediate(resolve));
  never.timers[0]!();
  await assert.rejects(running, /did not come to rest/);
  assert.deepEqual(never.log.slice(-1), ['destroy']);
  stuck = false;
  assert.equal((await never.made.look(ask())).pictures.length, 4);

  const closing = looks(async () => { setImmediate(() => closing.gone()); });
  await assert.rejects(closing.made.look(ask()), /its window closed/);
  assert.deepEqual(closing.log, ['open', '360x740 light', 'destroy']);

  const blank = looks(quiet, {}, { picture: () => Promise.reject(new Error('empty')) });
  await assert.rejects(blank.made.look(ask()), /no picture of it could be taken \(empty\)\. That does not come from the dashboard/);
  assert.deepEqual(blank.log.slice(-1), ['destroy']);

  let asked = false;
  const held = looks(quiet, {}, { picture: () => { asked = true; return new Promise(() => undefined); } });
  const waiting = held.made.look(ask());
  while (!asked) await new Promise((resolve) => setImmediate(resolve));
  held.timers[0]!();
  await assert.rejects(waiting, /no picture of it could be taken \(it took too long\)\. That does not come from the dashboard/, 'a dashboard at rest is not blamed');
  assert.deepEqual(held.log.slice(-1), ['destroy']);

  const quitting = looks(async () => undefined);
  const last = quitting.made.look(ask());
  while (!quitting.log.length) await new Promise((resolve) => setImmediate(resolve));
  quitting.made.dispose();
  await assert.rejects(last, /The app is closing/);
});

test('the window loads its page and the dashboard in its frame; the web only for what stands in that frame', () => {
  assert.ok(lookMayLoad(`${LOOK_ORIGIN}/token/`, 'mainFrame'));
  assert.ok(lookMayLoad(lookSrc('my-day'), 'subFrame'));
  assert.ok(lookMayLoad('https://example.org/a.png', 'image'), 'the policy of the dashboard decides, as in the app');
  assert.ok(lookMayLoad('data:image/png;base64,AA', 'image'));
  for (const [url, type] of [[lookSrc('my-day'), 'mainFrame'], ['data:text/html,x', 'mainFrame'], ['data:text/html,x', 'subFrame'], ['blob:null/x', 'mainFrame'], ['blob:null/x', 'subFrame'], ['https://example.org/', 'mainFrame'], ['https://example.org/', 'subFrame'], ['file:///C:/x', 'image'], ['wf-file://other/', 'xhr'], ['wf-sandbox://chat/x', 'subFrame']] as const) {
    assert.equal(lookMayLoad(url, type), false, `${type} ${url}`);
  }
});

test('what only the person may do is refused in a look, although main itself is the person\'s own line', async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  Object.assign(f.services, { security: createSecurity(() => f.services) });
  const chat = f.chats.create({ title: 'Garden', agentIds: [], createdBy: 'human' });
  const wire = new TestClient(f.server, { kind: 'owner', main: true, person: true }).raw; // as main's own line (entry-electron.ts)
  const rpc = new RpcClient();
  rpc.attach({
    postMessage: (message) => { wire.send(message); }, start: () => undefined, close: () => undefined,
    on: (event: string, listener: (event: never) => void) => (event === 'message' ? wire.onFrame((data) => listener({ data } as never)) : undefined),
  });
  t.after(() => rpc.detach());
  const send = { conversationId: chat.id, body: 'Not from a dashboard' };

  const { made } = looks(async ({ post }) => {
    for (const [method, params] of [['messages.send', send], ['settings.update', { language: 'de' }], ['plugins.remove', { id: 'my-day' }], ['plugins.look', { id: 'my-day' }], ['chats.list', {}]] as const) await post('call', { method, params });
    await post('done', {});
  }, { call: (method, params) => rpc.pageCall(method, params, 5_000) });
  const { pictures: [picture] } = await made.look(ask({ shots: [{ width: 360, dark: false }] }));
  const [read] = picture!.calls.splice(-1);
  assert.equal(read!.error, undefined, 'it reads');
  assert.ok(read!.bytes > 10);
  for (const call of picture!.calls) assert.match(call.error ?? '', /is not one of the calls a page has/, call.method);
  const lines = async () => JSON.stringify(await rpc.call('messages.list', { conversationId: chat.id })).includes(send.body);
  assert.equal(await lines(), false);
  await rpc.call('messages.send', send as never);
  assert.equal(await lines(), true, 'the same call as the window\'s goes: only the page is refused');
});

test('plugin.look crosses the host bridge; an app without it says so', async () => {
  const sent: HostRequest[] = [];
  const bridge = new HostBridgeClient({ postMessage: (message) => { sent.push(message as HostRequest); } });
  const host = createElectronHost(bridge, { version: '1', packaged: false, resourcesDir: '', dataDir: '', executable: '' });
  const asked = host.lookPlugin!(ask());
  assert.deepEqual(parseRuntimeMessage(sent[0]), { id: sent[0]!.id, type: 'host', op: 'plugin.look', args: ask() });
  const { made } = looks(quiet);
  const main = new HostServices({ look: (one: LookAsk) => made.look(one) } as unknown as HostServicesDeps);
  bridge.resolve({ id: sent[0]!.id, type: 'host-result', ok: true, result: await main.handle(sent[0]!) });
  assert.equal((await asked).pictures.length, 4);
  await assert.rejects(new HostServices({} as HostServicesDeps).handle(sent[0]!), /needs the desktop app/);
});
