// The PC shortcut, including when the bubble is hidden. Real page in Chromium; a stand-in for the Electron
// window and the RPC peer so the test never registers a shortcut on the person's desktop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { moonWindow } from '../../src/main/moon-window.ts';
import { MOON_KEYS } from '../../src/shared/api/desktop.ts';

test('the shortcut listens at once, works while the person speaks, answers in the panel and listens on', { timeout: 90_000 }, async t => {
  const browser = await chromium.launch({ headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--mute-audio', '--autoplay-policy=no-user-gesture-required'], ...(process.env.AUTARK_TEST_CHROMIUM ? { executablePath: process.env.AUTARK_TEST_CHROMIUM } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 440, height: 132 } });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let press, serve, emit, shown, panel, words = '', small = false, chosen = 0;
  const heard = [], ears = [];
  const shots = process.env.MOON_PICTURES || process.env.SCREENSHOTS;
  const picture = async name => {
    if (!shots) return;
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      await page.waitForTimeout(200);
      await page.screenshot({ path: path.join(shots, `quick-${name}-${colorScheme}.png`) });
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
  let sized; // the browser closes only after the page has its last size
  class Panel extends EventEmitter {
    constructor(options) { super(); panel = this; this.box = { x: options.x, y: options.y, width: options.width, height: options.height }; }
    getBounds() { return this.box; }
    setBounds(box) { this.box = box; sized = Promise.all([sized, page.setViewportSize({ width: box.width, height: box.height })]); }
    webContents = Object.assign(new EventEmitter(), { isLoading: () => false, setWindowOpenHandler: nothing, executeJavaScript: code => page.evaluate(code) });
    async loadURL() { await page.goto('https://moon.test/'); this.webContents.emit('did-finish-load'); }
    isDestroyed() { return false; }
    destroy() { this.emit('closed'); }
    setContentProtection() {} setAlwaysOnTop() {} setVisibleOnAllWorkspaces() {} show() {} showInactive() {} focus() {}
  }
  let state = { at: 0, jobs: [] };
  const calls = [], told = [];
  const job = { id: 'one', job: 'Find my open orders', step: 'Reading orders', tab: 'orders', hears: true };
  const change = current => { state = { at: state.at + 1, jobs: [current] }; emit(state); return state; };
  const moon = moonWindow({
    BrowserWindow: Panel, session: { fromPartition: () => session },
    screen: { getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 800 } }), getCursorScreenPoint: nothing },
    globalShortcut: { register: (keys, fn) => { assert.equal(keys, MOON_KEYS); press = fn; return true; }, unregister: nothing },
  }, {
    follow: fn => { emit = fn; return nothing; }, log: nothing, show: id => { shown = id; }, choose: () => { chosen++; },
    listening: on => ears.push(on),
    async hear(wav, take) { assert.ok(Buffer.from(wav, 'base64').length > 1000); heard.push(take); return small ? { words, small } : { words }; },
    rpc: { async call(method, args) {
      if (method === 'moonwalk.heard') { told.push(args); return; }
      calls.push([method, args]);
      if (method === 'moonwalk.start') { job.id += '+'; return change({ ...job, job: args.job }); }
      if (method === 'moonwalk.say') return change({ ...job, step: 'Reading orders, ' + args.text });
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
  assert.deepEqual([panel.box.x, panel.box.y, panel.box.width], [420, 12, 440], 'top centre');
  await picture('empty');
  const until = async (what, why) => { for (let n = 0; !what() && n < 160; n++) await page.waitForTimeout(50); assert.ok(what(), why); };
  await page.getByRole('button', { name: 'Stop listening' }).waitFor();
  await until(() => ears.at(-1) === true && moon.hearing(), 'one tap and it listens');
  assert.equal(await field.getAttribute('placeholder'), 'Listening. Say what to do.');
  // A sentence of four seconds, spoken into the page's own ear while its microphone is open: the browser's beeping stand-in is no speech.
  const speak = ms => page.evaluate(async ms => {
    for (let at = 0; at < ms; at += 256) {
      window.sound(Float32Array.from({ length: 4096 }, (_, i) => Math.sin(i / 5) * 0.2));
      await new Promise(done => setTimeout(done, 256));
    }
  }, ms);
  const quiet = () => page.evaluate(() => window.sound(new Float32Array(16000)));
  await page.evaluate(() => { const own = ear; window.sound = own.sound; own.sound = () => {}; });
  words = 'Find my';
  const speaking = speak(4000);
  await page.locator('#order').getByText('Find my').waitFor();
  assert.equal(calls.some(([method]) => method === 'moonwalk.start'), false, 'words stand there while the sentence is still spoken');
  await until(() => calls.some(([method, args]) => method === 'moonwalk.warm' && args.words === 'Find my'), 'what was said so far goes ahead');
  await picture('hearing');
  words = 'Find my open orders';
  await speaking;
  await quiet();
  await page.getByText('Reading orders').waitFor();
  assert.deepEqual(calls.at(-1), ['moonwalk.start', { job: 'Find my open orders', pc: true }]);
  assert.ok(heard.some(take => take.live) && moon.hearing(), 'heard in pieces, and it listens on while it works');
  await picture('running');
  small = true;
  words = 'Find my open orders only from this month'; // the sound before it is heard with it
  await speak(1000);
  await quiet();
  await until(() => calls.at(-1)[0] === 'moonwalk.say', 'said into the running job');
  assert.deepEqual(calls.at(-1), ['moonwalk.say', { id: job.id, text: 'only from this month' }]);
  assert.equal(heard.at(-1).before, 'Find my open orders');
  await page.getByText('Only the small model on this PC hears you').waitFor();
  await picture('small');
  await page.getByRole('button', { name: 'Choose another' }).click();
  await until(() => chosen === 1, 'the way to a better one');
  await until(() => told.length === 2, 'the job\'s log hears how the words came');
  assert.ok(told.every(one => one.id === job.id && one.firm >= 600 && one.ago >= one.firm) && !JSON.stringify(told).includes('order'), 'never the words');
  await page.getByText('Find my open orders only from this month').waitFor();
  change({ ...job, ask: { text: 'Which shop do you mean? You have orders in two of them, the book shop and the garden shop.' } });
  await page.getByText(/Which shop/).waitFor();
  await picture('question');
  const start = async () => { await field.fill(job.job); await field.press('Enter'); await page.getByText('Reading orders').waitFor(); };
  await page.getByText('Stop', { exact: true }).click();
  await page.getByText('Stopped.').waitFor();
  assert.deepEqual(calls.at(-1), ['moonwalk.stop', { id: job.id }]);
  await until(() => !moon.hearing(), 'Stop closes the microphone too');
  await start();
  assert.match(calls.at(-1)[1].job, /Find my open orders only from this month/, 'the next words know the earlier ones');
  change({ ...job, end: { kind: 'answer', text: 'Three orders are still open.' } });
  await page.getByText('Three orders are still open.').waitFor();
  await picture('answer');
  await start();
  change({ ...job, end: { kind: 'limit', text: 'The time was up. The cart is filled, the order is not sent.' } });
  await page.getByText(/time was up/).waitFor();
  panel.box = { ...panel.box, x: 830, y: 300 };
  panel.emit('moved');
  assert.deepEqual([panel.box.x, panel.box.y], [828, 12], 'dropped on the right: the top right corner');
  assert.deepEqual(calls.at(-1), ['settings.update', { moonwalk: { panel: 'right' } }]);
  await picture('limit');
  await page.getByText('Show tab').click();
  for (let i = 0; !shown && i < 80; i++) await page.waitForTimeout(50);
  assert.equal(shown, 'orders');
  const away = () => calls.filter(([method, args]) => method === 'moonwalk.warm' && args.words === '').length;
  assert.equal(away(), 1, 'put away: what they had begun to say opens nothing any more');
  panel = undefined;
  change({ ...job, id: 'in-tab' });
  change({ ...job, id: 'from-phone', tab: undefined });
  assert.equal(panel, undefined, 'jobs from the tab or the phone have controls there already');
  const ended = { ...job, end: { kind: 'answer', text: 'Done.' } };
  change(ended);
  moon.spoken(change({ ...job, id: 'spoken', step: 'Reading the page' }));
  assert.ok(panel, 'an order from Hey Autark opens a window too');
  await page.getByText('Reading the page').waitFor();
  panel.destroy();
  panel = undefined;
  change({ ...job, id: 'spoken', step: 'Moving on' });
  assert.equal(panel, undefined, 'a step does not reopen a dismissed window');
  assert.equal(away(), 1, 'a running job keeps what was opened for it');
  await sized;
  assert.deepEqual(errors, []);
});
