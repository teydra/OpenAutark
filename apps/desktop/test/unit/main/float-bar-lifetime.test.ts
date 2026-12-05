// Real rank lock and temp position files; fake Electron sessions/windows and fake RPC only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { holdBubbleLock } from '../../../src/main/bubble-owner.ts';
import { type FloatDeps } from '../../../src/main/float-bar.ts';
import { floatPlaceStore } from '../../../src/main/float-bar-store.ts';
import { FLOAT_ORIGIN, startFloatBar } from '../../../src/main/float-bar-window.ts';

type Handle = ReturnType<typeof startFloatBar>;
type Protocol = (request: Request) => Promise<Response>;
const workArea = { x: 0, y: 0, width: 1000, height: 800 };
const display = { id: 1, workArea };
const action = (act: string, extra = {}) => new Request(`${FLOAT_ORIGIN}/act`, { method: 'POST', body: JSON.stringify({ act, ...extra }) });
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function fakeCompany(name: string, events: string[], place: ReturnType<typeof floatPlaceStore>, rpc: FloatDeps['rpc']) {
  let handler: Protocol | undefined, keyed: (() => void) | undefined;
  let requestCheck: unknown, permissionCheck: unknown, deviceCheck: unknown, filter: unknown;
  let blockDestroy = false;
  const listeners = new Set<() => void>();
  const writes: unknown[] = [];
  const navigations: unknown[] = [];
  const session = {
    setPermissionRequestHandler: (fn: unknown) => { requestCheck = fn; },
    setPermissionCheckHandler: (fn: unknown) => { permissionCheck = fn; },
    setDevicePermissionHandler: (fn: unknown) => { deviceCheck = fn; },
    webRequest: { onBeforeRequest: (fn: unknown) => { filter = fn; } },
    protocol: {
      handle(scheme: string, fn: Protocol) { assert.equal(scheme, 'wf-file'); assert.equal(handler, undefined, 'no duplicate in this Session'); handler = fn; },
      unhandle(scheme: string) { assert.equal(scheme, 'wf-file'); assert.ok(handler); handler = undefined; },
    },
  };
  class Window extends EventEmitter {
    destroyed = false;
    bounds = { x: 0, y: 0, width: 44, height: 44 };
    webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {}, async executeJavaScript() {} });
    constructor() { super(); events.push(`open ${name}`); }
    setAlwaysOnTop() {}
    setContentProtection() {}
    setVisibleOnAllWorkspaces() {}
    setBounds(rect: typeof workArea) { this.bounds = rect; }
    getBounds() { return this.bounds; }
    setFocusable() {}
    showInactive() {}
    show() {}
    focus() {}
    hide() {}
    async loadURL() { this.webContents.emit('did-finish-load'); }
    isDestroyed() { return this.destroyed; }
    destroy() {
      if (blockDestroy) throw new Error('test: window stays open');
      this.destroyed = true;
      events.push(`close ${name}`);
    }
  }
  const electron = {
    BrowserWindow: Window,
    session: { fromPartition: () => session },
    screen: { getDisplayNearestPoint: () => display, getAllDisplays: () => [display], getPrimaryDisplay: () => display, getCursorScreenPoint: () => ({ x: 300, y: 400 }) },
    globalShortcut: {
      register(_key: string, callback: () => void) { assert.equal(keyed, undefined); keyed = callback; return true; },
      unregister() { keyed = undefined; },
    },
    nativeImage: { createFromBuffer: () => ({ resize: () => ({ toDataURL: () => '' }) }) },
    Menu: { buildFromTemplate: () => ({ popup() {} }) },
  } as unknown as Parameters<typeof startFloatBar>[0];
  const open = () => startFloatBar(electron, {
    rpc, capture: { screenshot: async () => ({ data: new Uint8Array([0]), width: 1, height: 1, mime: 'image/jpeg' }) },
    place: { load: place.load, save(value) { place.save(value); writes.push(value); } }, log: () => {},
    window: { show() { navigations.push('show'); }, load() { navigations.push('load'); }, onPageGone(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; } },
    renderer: { send() {}, sendWhenLoaded(...args) { navigations.push(args); } },
    tray: { setBubble() {} },
  });
  return { open, protocol: () => handler!, listeners, writes, navigations,
    blockDestroy: (blocked: boolean) => { blockDestroy = blocked; },
    hooks: () => [requestCheck, permissionCheck, deviceCheck, filter, handler, keyed] };
}
const noRpc = { call: async () => { throw new Error('unexpected RPC'); } };
const socketOnly = !['win32', 'linux'].includes(process.platform) && 'rank socket on Windows/Linux only';
async function until(check: () => boolean) {
  const end = Date.now() + 7000;
  while (!check()) { if (Date.now() > end) throw new Error('timed out waiting for rank handoff'); await sleep(20); }
}

test('A → B → A: one window; B migrates its old position; stale callbacks and pending actions cannot write or navigate', { skip: socketOnly }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'autark-bubble-lifetime-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const shared = path.join(dir, 'shared.json'), oldA = path.join(dir, 'a.json'), oldB = path.join(dir, 'b.json');
  const legacy = { x: 120, y: 230, look: 'tab' } as const;
  writeFileSync(oldB, JSON.stringify(legacy));
  const placeA = floatPlaceStore({ shared, own: oldA }), placeB = floatPlaceStore({ shared, own: oldB });
  const events: string[] = [];
  const posted = deferred<unknown>(), postStarted = deferred<void>(), body = deferred<string>();
  const heard = deferred<unknown>(), hearStarted = deferred<void>();
  function rpc(call: (method: string) => Promise<unknown>) { return { call: call as FloatDeps['rpc']['call'] }; }
  const a = fakeCompany('A', events, placeA, rpc(method => {
    assert.equal(method, 'tasks.addLine');
    postStarted.resolve();
    return posted.promise;
  }));
  const b = fakeCompany('B', events, placeB, rpc(async method => {
    if (method === 'files.upload') return { id: 'fake' };
    assert.equal(method, 'voice.transcribe', 'quick must not send when it loses rank during transcription');
    hearStarted.resolve();
    return heard.promise;
  }));
  const addr = (process.platform === 'win32' ? '\\\\.\\pipe\\' : '\0') + `autark-bubble-life-${process.pid}-${Date.now()}`;
  function company(fake: typeof a, activeAt: number) {
    let owned: Handle | undefined;
    const rank = { own: true, activeAt };
    const close = () => {
      if (owned && !owned.close()) return false;
      owned = undefined;
      return true;
    };
    const lock = holdBubbleLock({ address: addr, rank: () => ({ ...rank }), log: () => {}, onOwn: () => { owned = fake.open(); }, onLose: close });
    t.after(() => { if (close()) lock.dispose(); });
    return { get: () => owned, rankChanged(at: number) { rank.activeAt = at; lock.rankChanged(); } };
  }
  const holderA = company(a, 1);
  await until(() => !!holderA.get());
  const firstA = holderA.get()!;
  const oldProtocol = a.protocol();
  const oldGone = [...a.listeners][0]!;
  assert.equal((await oldProtocol(new Request(`${FLOAT_ORIGIN}/`))).status, 200);
  assert.equal(existsSync(shared), false, 'drawing the default is not a committed position');
  await firstA.bar.act({ act: 'open' });
  await firstA.bar.act({ act: 'close' });
  assert.equal(existsSync(shared), false, 'opening and closing do not save the default either');

  // Do not upload the automatic screenshot in this test: only the post itself needs to be in flight.
  await firstA.bar.act({ act: 'drop', index: 0 });
  const post = oldProtocol(action('send', { text: 'synthetic', call: true }));
  await postStarted.promise;
  const pendingBody = oldProtocol({ method: 'POST', url: `${FLOAT_ORIGIN}/act`, text: () => body.promise } as Request);
  firstA.bar.handle('pull'); // stale pageGone used to commit an unfinished rail drag
  const holderB = company(b, 2);
  await until(() => !!holderB.get());
  assert.equal(a.listeners.size, 0);
  assert.deepEqual(a.hooks(), [null, null, null, null, undefined, undefined]);
  assert.equal(holderB.get()!.bar.view().look, 'tab');
  assert.deepEqual(placeA.load(), legacy, 'shared already written by B when opening');

  oldGone();
  body.resolve(JSON.stringify({ act: 'hide' }));
  posted.resolve({ tasks: [{ id: 'fake', assigneeKind: 'person' }] });
  assert.equal((await pendingBody).status, 410);
  assert.equal((await post).status, 410);
  assert.deepEqual(a.writes, []);
  assert.deepEqual(a.navigations, []);
  assert.deepEqual(placeA.load(), legacy);

  const quick = b.protocol()(action('quick', { wav: Buffer.alloc(2000).toString('base64') }));
  await hearStarted.promise;
  holderA.rankChanged(3);
  await until(() => !!holderA.get());
  assert.deepEqual(events, ['open A', 'close A', 'open B', 'close B', 'open A']);
  assert.equal(b.listeners.size, 0);
  assert.equal(a.listeners.size, 1);
  assert.notEqual(a.protocol(), oldProtocol);
  assert.equal((await a.protocol()(action('view'))).status, 200);
  assert.equal(holderA.get()!.bar.view().look, 'tab');
  oldGone();
  heard.resolve({ text: 'late words' });
  assert.equal((await quick).status, 410);
  assert.deepEqual(b.writes, []);
  assert.deepEqual(b.navigations, []);
  assert.deepEqual(placeA.load(), legacy);
  const returned = holderA.get()!.bar;
  returned.setCall({ conversationId: 'synthetic', title: 'Test' });
  assert.equal(returned.view().call?.title, 'Test');
  for (const listener of a.listeners) listener();
  assert.equal(returned.view().call, undefined, 'only the current page listener ends its call');
  await returned.act({ act: 'unfold' });
  const kept = placeA.load();
  assert.equal(kept?.look, 'dot');
  assert.equal(a.writes.length, 1, 'a real position change by the new owner is still saved');
  assert.equal(firstA.close(), true);
  assert.equal((await a.protocol()(action('view'))).status, 200, 'an old repeated close does not unregister the new handler');
  assert.deepEqual(placeA.load(), kept);
});

test('failed destroy keeps the window protections and a closable handle, but stops accepting work', async () => {
  const a = fakeCompany('A', [], { load: () => null, save() {} }, noRpc);
  const handle = a.open();
  a.blockDestroy(true);
  assert.equal(handle.close(), false);
  assert.equal(a.listeners.size, 0);
  assert.ok(a.hooks().every(Boolean));
  assert.equal((await a.protocol()(action('hide'))).status, 410);
  a.blockDestroy(false);
  assert.equal(handle.close(), true);
  assert.deepEqual(a.hooks(), [null, null, null, null, undefined, undefined]);
  assert.equal(handle.close(), true, 'a repeated close has no registrations to remove');
});
