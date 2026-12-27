// One company's side of the bubble (src/main/bubble-wiring.ts, 1.1.30): its icon is clicked or pulled while another company
// has the bubble. With real locks (bubble-owner.ts, an address of this test's own) between two companies: a click brings it
// over, a pull puts it under the pointer, one let go meanwhile leaves it there, one put back on the icon keeps it away. With
// a fake lock: no answer, a window that does not open and a disk without locks each say why, and the reason goes with the
// next try or when the bubble is here.
// Owns: these assertions only. Never: a real window or the lock of a running company.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { wireBubble, type BubbleWiringDeps } from '../../../src/main/bubble-wiring.ts';
import { BUBBLE_TAKE_MS, type BubbleLockOptions } from '../../../src/main/bubble-owner.ts';
import { DOT, type Rect } from '../../../src/main/float-bar-place.ts';
import { IPC, type BubbleHandleState } from '../../../src/shared/api/desktop.ts';

const AREA: Rect = { x: 0, y: 0, width: 1920, height: 1040 };
const noLock = !['win32', 'linux', 'darwin'].includes(process.platform) ? 'no bubble lock on this platform' : false;
const temp: string[] = [];
process.on('exit', () => { for (const dir of temp) rmSync(dir, { recursive: true, force: true }); });
function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'autark-wiring-test-'));
  temp.push(dir);
  return dir;
}
async function until(check: () => boolean, what: string, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** One company's app; `broken` windows fail to open. `home`: the person, so two of one home share the lock. */
function company(home: string, options: { first?: boolean; unseen?: boolean; hold?: BubbleWiringDeps['hold'] } = {}) {
  const cursor = { x: 0, y: 0 };
  const states: BubbleHandleState[] = [];
  const windows: Array<{ bounds: Rect; gone: boolean }> = [];
  const own = { broken: false };
  const makeWindow = function FakeWindow() {
    if (own.broken) throw new Error('no window');
    const at = { bounds: { x: 0, y: 0, width: DOT, height: DOT } as Rect, gone: false };
    windows.push(at);
    const contents = Object.assign(new EventEmitter(), { setWindowOpenHandler: () => {}, invalidate: () => {}, executeJavaScript: async () => true, getOSProcessId: () => 0 });
    return Object.assign(new EventEmitter(), {
      webContents: contents, setContentProtection: () => {}, setVisibleOnAllWorkspaces: () => {}, setAlwaysOnTop: () => {}, isAlwaysOnTop: () => true,
      getBounds: () => at.bounds, setBounds: (rect: Rect) => { at.bounds = rect; }, show: () => {}, showInactive: () => {}, focus: () => {}, hide: () => {},
      isVisible: () => true, isDestroyed: () => at.gone, destroy: () => { at.gone = true; },
      loadURL: () => Promise.resolve().then(() => { contents.emit('did-finish-load'); }),
    });
  };
  const display = { id: 1, workArea: AREA };
  const electron = {
    BrowserWindow: makeWindow,
    session: { fromPartition: () => ({ setPermissionRequestHandler: () => {}, setPermissionCheckHandler: () => {}, setDevicePermissionHandler: () => {}, webRequest: { onBeforeRequest: () => {} }, protocol: { handle: () => {} } }) },
    screen: Object.assign(new EventEmitter(), { getDisplayNearestPoint: () => display, getPrimaryDisplay: () => display, getCursorScreenPoint: () => ({ ...cursor }) }),
    globalShortcut: { register: () => true, unregister: () => {} },
    nativeImage: { createFromBuffer: () => { throw new Error('no shot here'); } },
  } as unknown as Parameters<typeof wireBubble>[0];
  const kept = path.join(tempDir(), 'float-bar.json'); // each company its own here, to see that the pull decides the place
  const wiring = wireBubble(electron, {
    rpc: { call: async () => { throw new Error('no rpc here'); } }, capture: { screenshot: async () => { throw new Error('no shot here'); }, indexOf: () => 0 } as unknown as BubbleWiringDeps['capture'],
    file: kept, oldFile: `${kept}.old`, log: () => {}, window: { show: () => {}, load: () => {}, onPageGone: () => {}, pageToScreen: (at) => at },
    renderer: { send: (channel, state) => { if (channel === IPC.bubbleState) states.push(state as BubbleHandleState); }, sendWhenLoaded: () => {} },
    tray: { setBubble: () => {} }, closing: () => false,
    lock: { platform: process.platform, home, product: 'Autark wiring test', packaged: true }, first: options.first ?? false, wayland: false, unseen: options.unseen ?? false, testMode: false,
    ...(options.hold ? { hold: options.hold } : {}),
  });
  return { wiring, cursor, states, windows, own, open: () => windows.filter((one) => !one.gone) };
}

/** Two companies of one person, the first with the bubble. */
async function two(run: (a: ReturnType<typeof company>, b: ReturnType<typeof company>) => Promise<void>): Promise<void> {
  const home = tempDir();
  const a = company(home, { first: true }), b = company(home);
  try {
    a.wiring.start();
    await until(() => a.wiring.state().out, 'the first company\'s bubble');
    b.wiring.start();
    await new Promise((resolve) => setTimeout(resolve, 600)); // it found the lock held; the holder looks out for requests
    assert.deepEqual(b.wiring.state(), { available: true, out: false }, 'the icon is there, the bubble elsewhere');
    await run(a, b);
    assert.equal(a.open().length + b.open().length, 1, 'one bubble');
  } finally {
    a.wiring.close();
    b.wiring.close();
  }
}

test('a click in the second company brings the bubble there; the first one\'s icon hears that it is gone', { skip: noLock }, () => two(async (a, b) => {
  b.wiring.handle('press');
  await until(() => b.wiring.state().out, 'the bubble in the second company');
  assert.deepEqual([a.open().length, a.states.at(-1)], [0, { available: true, out: false }]);
  assert.deepEqual(b.wiring.state(), { available: true, out: true });
}));

test('a pull there: the bubble comes under the pointer and follows it to where it is let go', { skip: noLock }, () => two(async (_a, b) => {
  Object.assign(b.cursor, { x: 700, y: 400 });
  b.wiring.handle('pull');
  Object.assign(b.cursor, { x: 720, y: 420 });
  b.wiring.handle('move');
  await until(() => b.open().length === 1, 'the bubble in the second company');
  assert.deepEqual(b.open()[0]!.bounds, { x: 720 - DOT / 2, y: 420 - DOT / 2, width: DOT, height: DOT });
  Object.assign(b.cursor, { x: 900, y: 500 });
  b.wiring.handle('move');
  b.wiring.handle('drop');
  assert.deepEqual(b.open()[0]!.bounds, { x: 900 - DOT / 2, y: 500 - DOT / 2, width: DOT, height: DOT });
}));

test('a pull let go before the bubble was there: it lies where it was let go', { skip: noLock }, () => two(async (_a, b) => {
  Object.assign(b.cursor, { x: 700, y: 400 });
  b.wiring.handle('pull');
  b.wiring.handle('drop');
  Object.assign(b.cursor, { x: 1500, y: 900 });
  await until(() => b.open().length === 1, 'the bubble in the second company');
  assert.deepEqual([b.open()[0]!.bounds.x, b.open()[0]!.bounds.y, b.wiring.state().out], [700 - DOT / 2, 400 - DOT / 2, true]);
}));

test('a pull put back on the icon before the bubble was there keeps it away', { skip: noLock }, () => two(async (_a, b) => {
  b.wiring.handle('pull');
  b.wiring.handle('park');
  await until(() => b.open().length === 1, 'the second company having it');
  assert.equal(b.wiring.state().out, false);
}));

/** A lock whose answers the test gives. */
function fakeLock() {
  const lock = { held: true, owned: false, waited: false, asked: 0, options: null as BubbleLockOptions | null, onTake: () => {} };
  const hold: BubbleWiringDeps['hold'] = (options) => {
    lock.options = options;
    return { get held() { return lock.held; }, get owned() { return lock.owned; }, get waited() { return lock.waited; }, take: () => { lock.asked++; lock.onTake(); return true; }, dispose: () => {} };
  };
  return { lock, hold };
}

test('with two companies the one that has the bubble may end, and the other then keeps it, hidden or not', { skip: noLock || (process.platform === 'darwin' ? 'macOS: the holder never hears who waits' : false) }, () => two(async (a, b) => {
  assert.deepEqual([a.wiring.keeps(), b.wiring.keeps()], [false, false], 'either of them may go: the other one has the bubble then');
  a.wiring.close();
  await until(() => b.wiring.state().out, 'the bubble in the company that stays');
  assert.equal(b.wiring.keeps(), true, 'the last one');
  b.wiring.show(false);
  assert.deepEqual([b.wiring.state().out, b.wiring.keeps()], [false, true], 'hidden: Ctrl+Alt+N and the tray entry are still here');
}));

test('a company keeps the bubble while nobody is known to have it, and not when it cannot have it', (t) => {
  const { lock, hold } = fakeLock();
  const it = company(tempDir(), { hold });
  t.after(() => it.wiring.close());
  assert.equal(it.wiring.keeps(), false, 'not started: there is no bubble here');
  it.wiring.start();
  assert.equal(it.wiring.keeps(), false, 'another company has it');
  lock.held = false; // that one just quit: its turn comes in a moment
  assert.equal(it.wiring.keeps(), true);
  it.own.broken = true;
  try { lock.options!.onOwn(); } catch { /* bubble-owner.ts lets the lock go */ }
  assert.equal(it.wiring.keeps(), false, 'its window does not open');
  it.own.broken = false;
  lock.options!.onOwn();
  assert.equal(it.wiring.keeps(), true);
  lock.waited = true;
  assert.equal(it.wiring.keeps(), false, 'another company waits for it');
  lock.options!.onLose!();
  lock.held = true;
  assert.equal(it.wiring.keeps(), false, 'handed over');
});

test('on a virtual screen of ours no bubble opens: the company may rest, and one on a desktop gets the bubble', () => {
  let asked = 0;
  const hold: BubbleWiringDeps['hold'] = (options) => { asked += 1; options.onOwn(); return { held: true, owned: true, waited: false, take: () => true, dispose: () => {} }; };
  const it = company(tempDir(), { first: true, unseen: true, hold });
  it.wiring.start();
  it.wiring.handle('press');
  it.wiring.show(true);
  assert.deepEqual([asked, it.windows.length, it.wiring.keeps(), it.wiring.state()], [0, 0, false, { available: false, out: false }]);
  it.wiring.close();
});

test('no answer from the other company: the state says so after the wait, a next click tries again, and it goes once the bubble is here', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { lock, hold } = fakeLock();
  const it = company(tempDir(), { hold });
  it.wiring.start();
  it.wiring.handle('press');
  t.mock.timers.tick(BUBBLE_TAKE_MS);
  assert.equal(it.wiring.state().why, undefined, 'it may still come');
  t.mock.timers.tick(1000);
  assert.deepEqual(it.states, [{ available: true, out: false, why: 'other' }]);
  it.wiring.handle('pull');
  assert.deepEqual(it.states.at(-1), { available: true, out: false }, 'trying again');
  t.mock.timers.tick(BUBBLE_TAKE_MS + 1000);
  assert.equal(it.states.at(-1)?.why, 'other', 'and again no answer');
  assert.equal(lock.asked, 2);
  lock.options!.onOwn(); // the other one quit
  assert.deepEqual([it.states.at(-1), it.wiring.state()], [{ available: true, out: true }, { available: true, out: true }]);
  it.wiring.close();
});

test('nobody asked here: another company\'s bubble is no reason to say anything; a pull put back neither', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { hold } = fakeLock();
  const it = company(tempDir(), { hold });
  it.wiring.start();
  t.mock.timers.tick(60_000);
  it.wiring.handle('pull');
  it.wiring.handle('park');
  t.mock.timers.tick(60_000);
  assert.deepEqual(it.states, []);
  it.wiring.close();
});

test('the window does not open: the state says so at once and for as long as it stays so', () => {
  const { lock, hold } = fakeLock();
  const it = company(tempDir(), { hold });
  it.own.broken = true;
  it.wiring.start();
  lock.onTake = () => { lock.held = false; try { lock.options!.onOwn(); } catch { /* bubble-owner.ts lets the lock go and tries later */ } };
  it.wiring.handle('press');
  assert.deepEqual(it.states.at(-1), { available: true, out: false, why: 'failed' });
  it.own.broken = false;
  lock.options!.onOwn(); // the later try
  assert.deepEqual(it.states.at(-1), { available: true, out: true });
  it.wiring.close();
});

test('a disk that takes no lock: the first company has the bubble, every other one says why it has none, also at each click', () => {
  const hold: BubbleWiringDeps['hold'] = (options) => { options.onUnsupported!(); return { held: false, owned: false, waited: false, take: () => false, dispose: () => {} }; };
  const first = company(tempDir(), { first: true, hold }), second = company(tempDir(), { hold });
  first.wiring.start();
  assert.deepEqual(first.wiring.state(), { available: true, out: true });
  second.wiring.start();
  assert.deepEqual(second.wiring.state(), { available: true, out: false, why: 'first' });
  assert.deepEqual([first.wiring.keeps(), second.wiring.keeps()], [true, false], 'nobody can take it over from the first one');
  second.wiring.handle('press');
  second.wiring.handle('press');
  assert.deepEqual(second.states, [{ available: true, out: false, why: 'first' }, { available: true, out: false, why: 'first' }]);
  first.wiring.close();
  second.wiring.close();
});
