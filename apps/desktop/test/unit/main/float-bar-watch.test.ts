// 18.12.2026 (CEO: "Ich kann sie nicht mehr bewegen. Ich kann sie auch nicht mehr aufmachen."): the bubble's window comes
// back by itself from every state in which it stood there and did nothing – its page crashed, was killed, hangs or never
// loaded, its screen went away, the PC slept, its window was closed. The real openFloatBar (float-bar-window.ts with
// float-bar-watch.ts) on a fake Electron and a clock of its own: each death leads to a new page, a slow page is left
// alone, so is for a minute one that holds a recording or a drag, a page that dies again and again is opened ever more
// calmly, and nothing is left running after close().
// Owns: these assertions only. Never: a real window (r2's harness drove real Electron: crash, kill, loop, lost move).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { openFloatBar, readAction, type FloatElectron } from '../../../src/main/float-bar-window.ts';
import { LOAD_MS, PING_EVERY_MS, PING_MS } from '../../../src/main/float-bar-watch.ts';
import type { FloatDeps, FloatPlace } from '../../../src/main/float-bar-types.ts';
import { DOT, PANEL_W, type Rect } from '../../../src/main/float-bar-place.ts';
import { againIn, PACE } from '../../../src/shared/flow/again.ts';

const WIDE: Rect = { x: 0, y: 0, width: 1920, height: 1040 };
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Virtual time: `pass` runs every timer that falls due, in order. */
function clock() {
  let now = 0;
  let timers: Array<{ at: number; fn: () => void }> = [];
  return {
    after: (ms: number, fn: () => void) => { const one = { at: now + ms, fn }; timers.push(one); return () => { timers = timers.filter((timer) => timer !== one); }; },
    pass: async (ms: number) => {
      const end = now + ms;
      for (;;) {
        await settled();
        const due = timers.filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        now = Math.max(now, due.at);
        timers = timers.filter((timer) => timer !== due);
        due.fn();
      }
      now = end;
      await settled();
    },
    get waiting() { return timers.length; },
  };
}

type Health = 'well' | 'hung' | 'dead';

function rig(options: { kept?: FloatPlace; loads?: Array<'well' | 'never' | 'refused'>; keys?: boolean[]; closing?: () => boolean; mac?: boolean } = {}) {
  const time = clock();
  let made: any = null; // the window's options
  const spaces: unknown[][] = [];
  const log: string[] = [];
  const did = { loads: 0, crashes: 0, top: 0, shown: 0, painted: 0, destroyed: 0, registered: 0, unregistered: 0 };
  const focusable: boolean[] = [];
  const levels: Array<string | undefined> = [];
  let health: Health = 'dead';
  let stands = false; // a sick page's process is still there: seen in Electron 45, no new page loads until it is killed
  let area = WIDE;
  let bounds: Rect = { x: 0, y: 0, width: DOT, height: DOT };
  let visible = false;
  let shortcut: (() => void) | null = null;
  const drawn: any[] = [];
  const asked: Array<() => void> = []; // what a hung page was asked
  const screen = Object.assign(new EventEmitter(), {
    getDisplayNearestPoint: () => ({ workArea: area }), getCursorScreenPoint: () => ({ x: 0, y: 0 }),
  });
  const contents = Object.assign(new EventEmitter(), {
    setWindowOpenHandler: () => {}, invalidate: () => { did.painted++; },
    executeJavaScript: (code: string): Promise<unknown> => {
      if (health === 'dead') return new Promise(() => {});
      if (health === 'hung') return new Promise((resolve) => { asked.push(() => resolve(contents.executeJavaScript(code))); }); // answered once it runs on
      const view = /window\.render\((.*)\)$/s.exec(code);
      if (view) drawn.push(JSON.parse(view[1]!));
      return Promise.resolve(view ? undefined : true);
    },
    getOSProcessId: () => 4242,
  });
  const win = Object.assign(new EventEmitter(), {
    webContents: contents,
    setContentProtection: () => {}, setVisibleOnAllWorkspaces: (...how: unknown[]) => { spaces.push(how); }, setFocusable: (on: boolean) => { focusable.push(on); }, focus: () => {},
    setAlwaysOnTop: (_on: boolean, level?: string) => { did.top++; levels.push(level); }, isAlwaysOnTop: () => true, getBounds: () => bounds, setBounds: (rect: Rect) => { bounds = rect; },
    show: () => { visible = true; did.shown++; }, showInactive: () => { visible = true; did.shown++; }, hide: () => { visible = false; },
    isVisible: () => visible, isDestroyed: () => did.destroyed > 0, destroy: () => { did.destroyed++; },
    loadURL: () => {
      const how = options.loads?.[did.loads] ?? 'well';
      did.loads++;
      if (how === 'never' || stands) return new Promise<void>(() => {});
      if (how === 'refused') return Promise.reject(new Error('ERR_FAILED'));
      health = 'well';
      return Promise.resolve().then(() => { contents.emit('did-finish-load'); });
    },
  });
  const deps: FloatDeps = {
    rpc: { call: async () => { throw new Error('no rpc here'); } },
    shot: async () => ({ data: new Uint8Array(1), mime: 'image/jpeg', thumb: 'data:,1' }),
    load: () => options.kept ?? { x: 800, y: 300, look: 'dot' }, save: () => {}, open: () => {}, call: () => {}, endCall: () => {},
    after: time.after, primaryArea: () => area, log: (line) => { log.push(line); },
  };
  const opened = openFloatBar({
    BrowserWindow: function FakeWindow(given: unknown) { made = given; return win; } as unknown as FloatElectron['BrowserWindow'],
    fromPartition: () => ({
      setPermissionRequestHandler: () => {}, setPermissionCheckHandler: () => {}, setDevicePermissionHandler: () => {},
      webRequest: { onBeforeRequest: () => {} }, protocol: { handle: () => {} },
    }) as any,
    screen: screen as unknown as FloatElectron['screen'],
    globalShortcut: {
      register: (_keys, fn) => { const ok = options.keys?.[did.registered] ?? true; did.registered++; if (ok) shortcut = fn; return ok; },
      unregister: () => { did.unregistered++; shortcut = null; },
    },
  }, {
    ...deps, ...(options.closing ? { closing: options.closing } : {}), mac: options.mac ?? false,
    kill: (pid) => { assert.equal(pid, 4242); did.crashes++; health = 'dead'; stands = false; setImmediate(() => contents.emit('render-process-gone', {}, { reason: 'killed', exitCode: 9 })); },
  });
  return {
    ...opened, made: () => made, spaces, time, log, did, drawn, screen, win, contents, focusable, levels,
    sick: (how: Health) => { health = how; stands = how !== 'well'; if (how === 'well') for (const answer of asked.splice(0)) answer(); }, well: () => health === 'well',
    killed: (reason = 'killed') => { health = 'dead'; contents.emit('render-process-gone', {}, { reason, exitCode: 1 }); },
    displays: (next: Rect, event = 'display-metrics-changed') => { area = next; screen.emit(event, {}, {}, ['workArea']); },
    bounds: () => bounds, put: (rect: Rect) => { bounds = rect; }, visible: () => visible, vanish: () => { visible = false; },
    press: () => shortcut?.(),
  };
}

test('20.12.2026 R25: the button stays on top at a level above the taskbar, and a press on it is never eaten', async () => {
  const r = rig();
  await r.time.pass(10);
  await r.bar.act({ act: 'open' });
  await r.bar.act({ act: 'close' });
  await r.bar.act({ act: 'open' });
  assert.deepEqual(r.focusable, [], 'setFocusable(false) made Chromium eat every button-down (MA_NOACTIVATEANDEAT)');
  assert.ok(r.levels.length >= 4, 'each show asserts the top place again');
  assert.ok(r.levels.every((level) => level === 'pop-up-menu'), `'floating' sits behind the taskbar on Windows: ${r.levels.join()}`);
});

test('macOS: a panel over other apps\' full screen, and Autark\'s Dock icon stays; elsewhere as before', () => {
  const mac = rig({ mac: true });
  assert.equal(mac.made().type, 'panel');
  assert.deepEqual(mac.spaces, [[true, { visibleOnFullScreen: true, skipTransformProcessType: true }]]);
  const other = rig();
  assert.equal('type' in other.made(), false);
  assert.deepEqual(other.spaces, [[true, undefined]]);
});

test('a click on the icon while the bubble is out: it comes to the front, onto a screen, and pulses once', async () => {
  const r = rig();
  await r.time.pass(10);
  const { shown, top } = r.did;
  r.put({ x: 5000, y: 300, width: DOT, height: DOT }); // where no screen is any more
  r.bar.handle('press');
  await r.time.pass(10);
  assert.equal(r.did.shown, shown + 1);
  assert.equal(r.did.top, top + 1);
  assert.deepEqual([r.drawn.at(-1).look, r.drawn.at(-1).here], ['dot', true]);
  assert.ok(r.bounds().x + DOT <= WIDE.width, `on the screen: ${r.bounds().x}`);
  r.bar.setCall({ conversationId: 'ch_a', title: 'Konrad' });
  await r.time.pass(10);
  assert.equal(r.drawn.at(-1).here, undefined, 'the next drawing has no pulse');
});

const HUNG = PING_EVERY_MS + 2 * PING_MS + againIn(1, PACE.page) + 10; // the next ping, two answers that never come, and the ended process is gone

test('the page died (killed, crashed, out of memory): a new one opens at once and shows the state as it was', async () => {
  for (const reason of ['killed', 'crashed', 'oom']) {
    const r = rig();
    await r.time.pass(10);
    assert.equal(r.did.loads, 1);
    await r.bar.act({ act: 'open' });
    await r.bar.act({ act: 'text', text: 'half a thought' });
    r.killed(reason);
    await r.time.pass(10);
    assert.equal(r.did.loads, 2, reason);
    assert.ok(r.well());
    assert.equal(r.visible(), true);
    assert.equal(r.drawn.at(-1).look, 'panel', 'the panel that was open is drawn again');
    assert.equal(r.drawn.at(-1).text, 'half a thought');
    assert.equal(r.bounds().width, PANEL_W);
    assert.ok(r.log.some((line) => line.includes(reason)), 'the log names the death');
  }
});

test('a page that hangs, or died without a word from Electron, is found by the ping and opened again', async () => {
  for (const how of ['hung', 'dead'] as const) {
    const r = rig();
    await r.time.pass(10);
    r.sick(how);
    await r.time.pass(HUNG);
    assert.equal(r.did.crashes, 1, `${how}: the stuck renderer is ended, its page cannot leave by itself`);
    assert.equal(r.did.loads, 2, how);
    assert.ok(r.well());
  }
});

test('one late answer (the PC slept or was busy) does not cost a live page', async () => {
  const r = rig();
  await r.time.pass(10);
  r.sick('hung');
  await r.time.pass(PING_EVERY_MS + PING_MS + 10); // one miss
  r.sick('well');
  await r.time.pass(10 * PING_EVERY_MS);
  assert.deepEqual([r.did.loads, r.did.crashes], [1, 0]);
});

const HELD = { // what only the page has, and how it ends
  'a recording': { begin: { act: 'take', on: true }, end: { act: 'take', on: false } },
  'a drag': { begin: { act: 'move', x: 500, y: 350 }, end: { act: 'moved' } },
} as const;

test('a silent page that holds a recording or a drag is left alone, and runs on when it answers again', async () => {
  for (const [what, { begin }] of Object.entries(HELD)) {
    const r = rig();
    await r.time.pass(10);
    await r.bar.act(begin);
    r.sick('hung');
    await r.time.pass(50_000);
    assert.equal(r.did.crashes, 0, what);
    r.sick('well');
    await r.time.pass(10 * PING_EVERY_MS);
    assert.deepEqual([r.did.loads, r.did.crashes], [1, 0], what);
  }
});

test('silent for a minute it is dead whatever it held; the new page holds nothing', async () => {
  for (const [what, { begin }] of Object.entries(HELD)) {
    const r = rig();
    await r.time.pass(10);
    await r.bar.act(begin);
    r.sick('hung');
    await r.time.pass(75_000);
    assert.deepEqual([r.did.loads, r.did.crashes], [2, 1], what);
    await r.time.pass(2 * PING_EVERY_MS);
    r.sick('hung');
    await r.time.pass(HUNG);
    assert.equal(r.did.crashes, 2, `${what}: the usual limit again`);
  }
});

test('the recording or the drag is over: the usual limit counts again', async () => {
  for (const [what, { begin, end }] of Object.entries(HELD)) {
    const r = rig();
    await r.time.pass(10);
    await r.bar.act(begin);
    await r.bar.act(end);
    r.sick('hung');
    await r.time.pass(HUNG);
    assert.equal(r.did.crashes, 1, what);
  }
});

test('the page\'s word about a take is read only whole', () => {
  assert.deepEqual(readAction({ act: 'take', on: true }), { act: 'take', on: true });
  assert.equal(readAction({ act: 'take' }), null);
});

test('a first load that fails or never ends is tried again', async () => {
  const refused = rig({ loads: ['refused'] });
  await refused.time.pass(10);
  assert.equal(refused.did.loads, 2);
  assert.equal(refused.visible(), true, 'the dot shows once a page is there');
  const never = rig({ loads: ['never'] });
  await never.time.pass(LOAD_MS + againIn(1, PACE.page) + 10);
  assert.equal(never.did.loads, 2);
  assert.equal(never.visible(), true);
});

test('a page that dies again and again is opened ever more calmly, with few lines in the log', async () => {
  const r = rig({ loads: Array(400).fill('refused') });
  await r.time.pass(10);
  assert.equal(r.did.loads, 2, 'the first try again at once');
  await r.time.pass(againIn(1, PACE.page));
  assert.equal(r.did.loads, 3);
  await r.time.pass(10 * 60_000);
  assert.ok(r.did.loads < 80, `at most one every ${PACE.page.max} ms, not ${r.did.loads}`);
  assert.ok(r.log.length < 12, `${r.log.length} lines`);
});

test('a hidden bubble is not asked all the time, but a dead page is there again when it comes out', async () => {
  const r = rig({ kept: { x: 100, y: 100, look: 'dot', hidden: true } });
  await r.time.pass(10);
  assert.equal(r.time.waiting, 0, 'nothing ticks while it is away');
  r.sick('dead');
  r.bar.setHidden(false);
  await r.time.pass(HUNG);
  assert.equal(r.did.loads, 2);
  assert.equal(r.visible(), true);
});

test('the shortcut on a dead page: the panel stands there with the new page', async () => {
  const r = rig();
  await r.time.pass(10);
  r.sick('dead');
  r.press();
  await r.time.pass(HUNG);
  assert.equal(r.did.loads, 2);
  assert.equal(r.drawn.at(-1).look, 'panel');
});

test('its screen goes away: the dot stands inside the one that is left, and on its old place when the screen is back', async () => {
  const r = rig({ kept: { x: 1700, y: 900, look: 'dot' } });
  await r.time.pass(10);
  assert.deepEqual([r.bounds().x, r.bounds().y], [1700, 900]);
  r.displays({ x: 0, y: 0, width: 800, height: 600 }, 'display-removed');
  await r.time.pass(1000);
  assert.deepEqual(r.bounds(), { x: 800 - DOT, y: 600 - DOT, width: DOT, height: DOT });
  r.displays(WIDE, 'display-added');
  await r.time.pass(1000);
  assert.deepEqual([r.bounds().x, r.bounds().y], [1700, 900]);
});

test('the display changes while the panel is open: it moves only when it lies outside', async () => {
  const r = rig();
  await r.time.pass(10);
  await r.bar.act({ act: 'open' });
  await r.bar.act({ act: 'move', x: 300, y: 200 });
  await r.bar.act({ act: 'moved' });
  const at = r.bounds();
  r.displays(WIDE);
  await r.time.pass(1000);
  assert.deepEqual(r.bounds(), at);
  r.displays({ x: 0, y: 0, width: 500, height: 400 });
  await r.time.pass(1000);
  assert.ok(r.bounds().x + r.bounds().width <= 500 && r.bounds().x >= 0, JSON.stringify(r.bounds()));
});

test('resume and unlock (wake): on top again, painted anew, shown if something hid it, the page asked at once', async () => {
  const r = rig();
  await r.time.pass(10);
  const before = { ...r.did };
  r.vanish();
  r.sick('dead');
  r.wake();
  assert.ok(r.did.top > before.top && r.did.painted > before.painted);
  assert.equal(r.visible(), true);
  await r.time.pass(2 * PING_MS + againIn(1, PACE.page) + 10);
  assert.equal(r.did.loads, 2, 'sooner than the next round');
});

test('wake leaves a hidden bubble hidden', async () => {
  const r = rig({ kept: { x: 100, y: 100, look: 'dot', hidden: true } });
  await r.time.pass(10);
  r.wake();
  await r.time.pass(1000);
  assert.equal(r.visible(), false);
});

test('a drag the dead page held ends where the dot stands', async () => {
  const r = rig();
  await r.time.pass(10);
  await r.bar.act({ act: 'move', x: 500, y: 350 }); // no `moved` follows
  r.killed();
  await r.time.pass(10);
  assert.deepEqual([r.bounds().x, r.bounds().y], [500, 350]);
  await r.bar.act({ act: 'open' });
  await r.bar.act({ act: 'close' });
  assert.deepEqual([r.bounds().x, r.bounds().y], [500, 350], 'kept as its place');
});

test('the window is asked to close (Alt+F4 on the panel): only the panel goes; at quit it may close', async () => {
  let closing = false;
  const r = rig({ closing: () => closing });
  await r.time.pass(10);
  await r.bar.act({ act: 'open' });
  let stopped = 0;
  r.win.emit('close', { preventDefault: () => { stopped++; } });
  assert.equal(stopped, 1);
  assert.equal(r.bar.view().look, 'dot');
  closing = true;
  r.win.emit('close', { preventDefault: () => { stopped++; } });
  assert.equal(stopped, 1, 'an update or quit is not held up');
});

test('a shortcut another program or company held is taken as soon as it is free', async () => {
  const r = rig({ keys: [false, true] });
  await r.time.pass(10);
  assert.equal(r.did.registered, 1);
  r.wake();
  assert.equal(r.did.registered, 2);
  r.wake();
  assert.equal(r.did.registered, 2, 'held now: not asked again');
});

test('close: no timer, no listener on the screen, no new page', async () => {
  const r = rig();
  await r.time.pass(10);
  r.displays(WIDE);
  r.close();
  assert.equal(r.time.waiting, 0);
  assert.equal(r.screen.eventNames().length, 0);
  assert.equal(r.did.unregistered, 1);
  r.killed();
  await r.time.pass(60_000);
  assert.equal(r.did.loads, 1);
});
