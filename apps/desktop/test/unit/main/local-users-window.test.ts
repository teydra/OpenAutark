import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { BrowserWindowConstructorOptions } from 'electron';
import { localUsersWindow } from '../../../src/main/local-users-window.ts';
import { LOCAL_USERS_CHANNEL, type PickerResult } from '../../../src/shared/model/local-user-picker.ts';
import type { RuntimeStatus } from '../../../src/shared/api/desktop.ts';

type Options = Parameters<typeof localUsersWindow>[1];
const list: PickerResult = { view: 'list', users: [] };
const denied = { view: 'error', reason: 'unavailable' };
const ask = { op: 'list' };

class Window extends EventEmitter {
  destroyed = false;
  visible = false;
  focusCount = 0;
  setup!: BrowserWindowConstructorOptions;
  receive!: (event: unknown, ...args: unknown[]) => Promise<PickerResult>;
  popup!: () => unknown;
  webContents = Object.assign(new EventEmitter(), {
    mainFrame: { url: '', detached: false },
    isDestroyed: () => this.destroyed,
    setWindowOpenHandler: (fn: Window['popup']) => { this.popup = fn; },
    ipc: { handle: (name: string, fn: Window['receive']) => {
      assert.equal(name, LOCAL_USERS_CHANNEL);
      this.receive = fn;
    } },
  });
  get event() { return { sender: this.webContents, senderFrame: this.webContents.mainFrame }; }
  setMenu() {}
  async loadURL(url: string) {
    this.webContents.emit('did-start-navigation', { isMainFrame: true, url });
    this.webContents.mainFrame.url = url;
    this.webContents.emit('did-navigate', {}, url);
  }
  show() { this.visible = true; }
  isVisible() { return this.visible; }
  isMinimized() { return false; }
  isDestroyed() { return this.destroyed; }
  focus() { ++this.focusCount; }
  destroy() {
    this.destroyed = true;
    this.webContents.emit('destroyed');
    this.emit('closed');
  }
}

function setup(overrides: Partial<Options> = {}) {
  const windows: Window[] = [], actions: unknown[] = [];
  let closes = 0, sessions = 0;
  let status: ((s: RuntimeStatus) => void) | undefined;
  let check!: () => boolean, device!: () => boolean;
  let request!: (a: unknown, b: unknown, answer: (yes: boolean) => void) => void;
  let filter!: (details: { url: string; resourceType: string }, answer: (result: { cancel: boolean }) => void) => void;
  const session = Object.assign(new EventEmitter(), {
    setPermissionCheckHandler(fn: typeof check) { check = fn; },
    setDevicePermissionHandler(fn: typeof device) { device = fn; },
    setPermissionRequestHandler(fn: typeof request) { request = fn; },
    webRequest: { onBeforeRequest(fn: typeof filter) { filter = fn; } },
  });
  const electron = {
    BrowserWindow: class extends Window {
      constructor(options: BrowserWindowConstructorOptions) { super(); this.setup = options; windows.push(this); }
    },
    fromPartition(name: string, options: object) {
      ++sessions;
      assert.equal(name, 'wf-local-users');
      assert.deepEqual(options, { cache: false });
      return session;
    },
  };
  const link: Options['link'] = { isUp: true, onChange(fn) { status = fn; return () => { status = undefined; }; } };
  const picker = localUsersWindow(electron as unknown as Parameters<typeof localUsersWindow>[0], {
    enabled: true, testMode: false, companies: { first: 'first', dir: 'dir' }, link, preload: '/app/local-users.cjs',
    controller: () => ({ async handle(a) { actions.push(a); return list; }, close() { ++closes; } }),
    ...overrides,
  });
  return {
    picker, windows, session, actions,
    change(next: RuntimeStatus) { Object.assign(link, { isUp: next.state === 'up' }); status?.(next); },
    get closes() { return closes; }, get sessions() { return sessions; },
    permissions() {
      assert.equal(check(), false);
      assert.equal(device(), false);
      let granted = true;
      request({}, {}, yes => { granted = yes; });
      assert.equal(granted, false);
    },
    blocked(url: string, resourceType: string) {
      let cancelled: boolean | undefined;
      filter({ url, resourceType }, result => { cancelled = result.cancel; });
      return cancelled;
    },
  };
}

test('disabled, test or missing root: no capability or picker session', () => {
  for (const options of [{ enabled: false }, { testMode: true }, { companies: undefined }, { companies: { first: 'first', dir: '' } }, { companies: { first: '', dir: 'dir' } }]) {
    const s = setup(options);
    assert.equal(s.picker, undefined);
    assert.equal(s.sessions, 0);
  }
});

test('one isolated picker; static local document and thumbnails only', async () => {
  const s = setup(), picker = s.picker!;
  assert.equal(s.sessions, 0);
  await picker.show();
  await picker.show();
  assert.equal(s.windows.length, 1);
  assert.equal(picker.keeps(), true);
  const [win] = s.windows;
  assert.equal(win.focusCount, 1);
  const prefs = win.setup.webPreferences!;
  assert.equal(prefs.session, s.session);
  assert.equal(prefs.preload, '/app/local-users.cjs');
  assert.ok(prefs.sandbox && prefs.contextIsolation && prefs.webSecurity);
  assert.ok(!prefs.nodeIntegration && !prefs.nodeIntegrationInSubFrames && !prefs.webviewTag && !prefs.devTools);
  const url = win.webContents.mainFrame.url;
  assert.match(url, /^data:text\/html;base64,/);
  const html = Buffer.from(url.split(',')[1], 'base64').toString();
  for (const rule of ["default-src 'none'", "script-src 'none'", "connect-src 'none'", "img-src data: blob:", "form-action 'none'"]) assert.ok(html.includes(rule));
  assert.doesNotMatch(html, /<script/i);
  s.permissions();
  assert.deepEqual(win.popup(), { action: 'deny' });
  assert.equal(s.blocked(url, 'mainFrame'), false);
  for (const image of ['blob:null/photo', 'data:image/jpeg;base64,AA==']) assert.equal(s.blocked(image, 'image'), false);
  for (const resource of ['mainFrame', 'image', 'xhr']) {
    for (const link of ['app://app/', 'https://example.invalid/', 'file:///photo.jpg']) assert.equal(s.blocked(link, resource), true);
  }
  for (const event of ['will-download', 'will-navigate', 'will-frame-navigate', 'will-redirect']) {
    let prevented = false;
    (event === 'will-download' ? s.session : win.webContents).emit(event, { preventDefault() { prevented = true; } });
    assert.ok(prevented);
  }
});

test('only the committed picker frame can invoke, even with a matching URL, before and after the reply', async () => {
  const s = setup();
  await s.picker!.show();
  const [win] = s.windows;
  const { sender, senderFrame } = win.event;
  assert.deepEqual(await win.receive({ sender: {}, senderFrame }, ask), denied);
  assert.deepEqual(await win.receive({ sender, senderFrame: { ...senderFrame } }, ask), denied);
  assert.deepEqual(await win.receive(win.event, ask, ask), denied);
  senderFrame.detached = true;
  assert.deepEqual(await win.receive(win.event, ask), denied);
  senderFrame.detached = false;
  const original = senderFrame.url;
  senderFrame.url += '#away';
  assert.deepEqual(await win.receive(win.event, ask), denied);
  senderFrame.url = original;
  assert.deepEqual(s.actions, []);
  assert.deepEqual(await win.receive(win.event, ask), list);
  const waiting = win.receive(win.event, ask);
  sender.mainFrame = { ...senderFrame };
  assert.deepEqual(await waiting, denied);
  assert.deepEqual(await win.receive(win.event, ask), denied);
  assert.deepEqual(s.actions, [ask, ask]);
});

test('a runtime that is down and a page that is gone get no answer, also before their events come', async () => {
  const link = { isUp: true, onChange: () => () => {} };
  const s = setup({ link });
  await s.picker!.show();
  const [win] = s.windows;
  link.isUp = false;
  assert.deepEqual(await win.receive(win.event, ask), denied);
  link.isUp = true;
  win.destroyed = true;
  assert.deepEqual(await win.receive(win.event, ask), denied);
  assert.deepEqual(s.actions, []);
  win.destroyed = false;
  assert.deepEqual(await win.receive(win.event, ask), list);
});

test('loss of page, renderer or host revokes pending work synchronously; reopened picker starts fresh', async () => {
  for (const cause of ['close', 'destroy', 'reload', 'in-page', 'crash', 'host']) {
    const s = setup(), picker = s.picker!;
    await picker.show();
    const [win] = s.windows;
    const pending = win.receive(win.event, ask);
    if (cause === 'close') win.emit('close');
    if (cause === 'destroy') win.destroy();
    if (cause === 'reload') win.webContents.emit('did-start-navigation', { url: win.event.senderFrame.url, isMainFrame: true });
    if (cause === 'in-page') win.webContents.emit('did-navigate-in-page');
    if (cause === 'crash') win.webContents.emit('render-process-gone');
    if (cause === 'host') s.change({ state: 'stopped' });
    assert.equal(s.closes, 1);
    assert.equal(picker.keeps(), false);
    if (cause === 'host') {
      await assert.rejects(picker.show());
      s.change({ state: 'up' });
    }
    await picker.show();
    assert.deepEqual(await pending, denied);
    assert.deepEqual(await win.receive(win.event, ask), denied);
    win.emit('closed'); // a late callback must not affect its successor
    const next = s.windows[1];
    assert.deepEqual(await next.receive(next.event, ask), list);
    picker.dispose();
    assert.equal(s.closes, 2);
    assert.ok(next.destroyed);
    await assert.rejects(picker.show());
  }
});
