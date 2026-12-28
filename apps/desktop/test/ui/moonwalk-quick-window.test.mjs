// The PC shortcut, including when the bubble is hidden. Real page in Chromium; a stand-in for the Electron
// window and the RPC peer so the test never registers a shortcut on the person's desktop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { moonWindow } from '../../src/main/moon-window.ts';
import { MOON_KEYS } from '../../src/shared/api/desktop.ts';

test('the shortcut opens an empty job, shows the step, Stop and the answer, then shows the right tab', { timeout: 90_000 }, async t => {
  const browser = await chromium.launch({ headless: true, ...(process.env.AUTARK_TEST_CHROMIUM ? { executablePath: process.env.AUTARK_TEST_CHROMIUM } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 420, height: 196 } });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let press, serve, emit, shown, panel;
  const shots = process.env.MOON_PICTURES || process.env.SCREENSHOTS;
  const picture = async name => {
    if (!shots) return;
    for (const width of [420, 360]) for (const colorScheme of ['light', 'dark']) {
      await page.setViewportSize({ width, height: 196 });
      await page.emulateMedia({ colorScheme });
      await page.screenshot({ path: path.join(shots, `quick-${name}-${width}-${colorScheme}.png`) });
    }
  };
  const nothing = () => {};
  const session = {
    protocol: { handle: (_, fn) => { serve = fn; }, unhandle: nothing }, webRequest: { onBeforeRequest: nothing },
    setPermissionRequestHandler: nothing, setPermissionCheckHandler: nothing, setDevicePermissionHandler: nothing,
  };
  await page.route('https://moon.test/**', async route => {
    const req = route.request();
    const out = await serve(new Request(req.url().replace('https://moon.test/', 'wf-file://moon/'), { method: req.method(), body: req.postData() }));
    await route.fulfill({ status: out.status, contentType: out.headers.get('content-type'), body: (await out.text()).replace('connect-src wf-file://moon','connect-src https://moon.test') });
  });
  class Panel extends EventEmitter {
    constructor() { super(); panel = this; }
    webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler: nothing, executeJavaScript: code => page.evaluate(code) });
    async loadURL() { await page.goto('https://moon.test/'); this.webContents.emit('did-finish-load'); }
    isDestroyed() { return false; }
    destroy() { this.emit('closed'); }
    setContentProtection() {} setAlwaysOnTop() {} setVisibleOnAllWorkspaces() {} show() {} showInactive() {} focus() {}
  }
  let state = { at: 0, jobs: [] };
  const calls = [];
  const job = { id: 'one', job: 'Find my open orders', step: 'Reading orders', tab: 'orders' };
  const change = current => { state = { at: state.at + 1, jobs: [current] }; emit(state); return state; };
  const moon = moonWindow({
    BrowserWindow: Panel, session: { fromPartition: () => session },
    screen: { getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 800 } }), getCursorScreenPoint: nothing },
    globalShortcut: { register: (keys, fn) => { assert.equal(keys, MOON_KEYS); press = fn; return true; }, unregister: nothing },
  }, {
    follow: fn => { emit = fn; return nothing; }, log: nothing, show: id => { shown = id; },
    rpc: { async call(method, args) {
      calls.push([method, args]);
      if (method === 'moonwalk.start') return change(job);
      if (method === 'moonwalk.stop') return change({ ...job, end: { kind: 'stopped', text: 'Stopped.' } });
      return state;
    } },
  });
  t.after(() => moon.close());
  emit({ at: 0, jobs: [{ agentId: 'agent', id: 'other' }] });
  assert.equal(panel, undefined);
  press();
  const field = page.getByRole('textbox');
  await field.waitFor();
  await picture('empty');
  const start = async () => { await field.fill(job.job); await field.press('Enter'); await page.getByText('Reading orders').waitFor(); };
  await start();
  assert.deepEqual(calls.at(-1), ['moonwalk.start', { job: job.job }]);
  await picture('running');
  await page.getByText('Stop', { exact: true }).click();
  await page.getByText('Stopped.').waitFor();
  assert.deepEqual(calls.at(-1), ['moonwalk.stop', { id: job.id }]);
  await start();
  change({ ...job, end: { kind: 'answer', text: 'Three orders are still open.' } });
  await page.getByText('Three orders are still open.').waitFor();
  await picture('answer');
  change({ ...job, job: 'Order two more lanterns', end: { kind: 'ready', text: 'The cart is ready. The last press is yours.' } });
  await page.getByText(/last press/).waitFor();
  await picture('ready');
  await page.getByText('Show tab').click();
  await page.waitForTimeout(100);
  assert.equal(shown, 'orders');
  assert.deepEqual(errors, []);
});
