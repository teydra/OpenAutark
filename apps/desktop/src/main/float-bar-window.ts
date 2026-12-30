// The Electron side of the floating to-do button (float-bar.ts): one frameless, transparent, always-on-top window,
// out of the taskbar and out of every screen capture (content protection – so the button's own screenshot, and an
// agent's computer.screenshot, show the screen under it). Its page (float-bar-page.ts) lives in a private in-memory
// session of its own ('wf-float'): wf-file://float/ serves the page and /act the actions; every other request is
// cancelled; the only permission is the microphone (audio only) for dictation. No preload, no node, no devtools, no
// popups, no navigation. The dot and the tab show without taking focus; the panel takes the keyboard.
// startFloatBar is bubble-wiring.ts's one call (the screen, the capture, the place file float-bar.json). A hidden bubble is a
// hidden window. 15.12.2026: no native pop-up menu any more – the dot's × hides it, the panel does the rest. 18.12.2026:
// it recovers by itself – a dead page is loaded again (float-bar-watch.ts) and drawn as it was; when the screens change
// or the PC wakes up (wake) it stands on a screen, on top and with its shortcut; closing it (Alt+F4) only closes the panel.
// 22.12.2026, macOS: the window is of the type 'panel', which alone stands over another app's full screen and takes keys
// without bringing Autark's own windows to the front.
// Owns: the window, its session and the shortcut. Never: imports electron values (desktop.ts injects them) or decides
// anything about the post.

import type { BrowserWindow, BrowserWindowConstructorOptions, NativeImage, Session } from 'electron';
import { FLOAT_KEYS, IPC, type NavigateRequest } from '../shared/api/desktop.ts';
import type { Capture } from './capture.ts';
import { FloatBar, realAfter } from './float-bar.ts';
import type { FloatAction, FloatDeps, FloatWindow } from './float-bar-types.ts';
import type { FloatLook, Rect } from './float-bar-place.ts';
import { heyOnPc, type HeyDeps } from './float-hey.ts';
import { keptPlace } from './float-bar-kept.ts';
import { floatPage } from './float-bar-page.ts';
import { moonWindow, type MoonWindowDeps } from './moon-window.ts';
import { PageWatch } from './float-bar-watch.ts';

export const FLOAT_PARTITION = 'wf-float';
export const FLOAT_ORIGIN = 'wf-file://float';
export const MAX_BODY = 64 * 1024 * 1024; // the page's longest take (TAKE_MS) is about 49 MB as base64 WAV
const SCREENS = ['display-added', 'display-removed', 'display-metrics-changed'] as const;
const SCREENS_MS = 300; // one change of the screens comes as several events
// Not 'floating': on Windows that level parks the window right behind the taskbar on every activation, and while
// the taskbar is not topmost (a maximized app in front) the button lost its top place and the app took its clicks.
export const ON_TOP = 'pop-up-menu' as const;

interface ScreenEvents { on(event: typeof SCREENS[number], listener: () => void): unknown; off(event: typeof SCREENS[number], listener: () => void): unknown }

export interface FloatElectron {
  BrowserWindow: new (options: BrowserWindowConstructorOptions) => BrowserWindow;
  fromPartition(partition: string, options: { cache: boolean }): Session;
  screen: { getDisplayNearestPoint(point: { x: number; y: number }): { workArea: Rect }; getCursorScreenPoint(): { x: number; y: number } } & ScreenEvents;
  globalShortcut: { register(accelerator: string, callback: () => void): boolean; unregister(accelerator: string): void };
}

const ACTS = new Set(['view', 'open', 'close', 'fold', 'unfold', 'shot', 'drop', 'move', 'moved', 'text', 'take', 'hear', 'unhear', 'send', 'hold', 'quick', 'hide', 'app', 'hangup', 'details', 'go', 'ear', 'moon']);

/** The page's JSON as an action, or null (anything else is refused). */
export function readAction(value: unknown): FloatAction | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.act !== 'string' || !ACTS.has(raw.act)) return null;
  const num = (key: string) => (typeof raw[key] === 'number' && Number.isFinite(raw[key]) ? raw[key] as number : null);
  const str = (key: string) => (typeof raw[key] === 'string' ? raw[key] as string : null);
  switch (raw.act) {
    case 'drop': { const index = num('index'); return index === null ? null : { act: 'drop', index }; }
    case 'move': { const x = num('x'), y = num('y'); return x === null || y === null ? null : { act: 'move', x, y }; }
    case 'text': { const text = str('text'); return text === null ? null : { act: 'text', text }; }
    case 'take': return typeof raw.on === 'boolean' ? { act: 'take', on: raw.on } : null;
    case 'hear': { const wav = str('wav'); return wav === null ? null : { act: 'hear', wav }; }
    case 'quick': { const wav = str('wav'); return wav === null ? null : { act: 'quick', wav }; }
    case 'go': { const to = str('to'); return to === null ? null : { act: 'go', to }; }
    case 'ear': { const pcm = str('pcm'); return pcm === null ? null : { act: 'ear', pcm }; }
    case 'send': { const text = str('text'); return text === null ? null : { act: 'send', text, ...(raw.call === true ? { call: true } : {}) }; }
    default: return { act: raw.act } as FloatAction;
  }
}

export interface OpenFloatBar {
  bar: FloatBar;
  moon?: ReturnType<typeof moonWindow>;
  /** The PC woke up or was unlocked, or its screens changed: the bubble stands there and answers. */
  wake(): void;
  /** Quit. */
  close(): void;
}

/**
 * Opens the button. `closing`: the app quits or installs an update – then the window may be closed. `kill` ends a process
 * (default SIGKILL; a fake in tests).
 */
export function openFloatBar(electron: FloatElectron, deps: FloatDeps & { closing?(): boolean; kill?(pid: number): void; mac?: boolean; loaderCss?(): string; hey?: HeyDeps }): OpenFloatBar {
  const mac = deps.mac ?? process.platform === 'darwin';
  const loaderCss = () => { try { return deps.loaderCss?.() ?? ''; } catch (error) { deps.log(`the bubble's loader stands still: ${(error as Error).message}`); return ''; } };
  const session = electron.fromPartition(FLOAT_PARTITION, { cache: false });
  session.setPermissionRequestHandler((_contents, permission, callback, details) => {
    const media = details as { mediaTypes?: string[] };
    callback(permission === 'media' && (media.mediaTypes ?? []).every((type) => type === 'audio'));
  });
  session.setPermissionCheckHandler((_contents, permission) => permission === 'media');
  session.setDevicePermissionHandler(() => false);
  session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith(`${FLOAT_ORIGIN}/`) }));

  const win = new electron.BrowserWindow({
    width: 44, height: 44, show: false, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, thickFrame: false,
    resizable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, title: 'To-do', ...(mac ? { type: 'panel' } : {}),
    webPreferences: {
      session, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, devTools: false, spellcheck: true,
      backgroundThrottling: false, webgl: false, navigateOnDragDrop: false, safeDialogs: true,
    },
  });
  win.setAlwaysOnTop(true, ON_TOP);
  win.on('focus', () => { if (!win.isAlwaysOnTop()) win.setAlwaysOnTop(true, ON_TOP); });
  win.on('blur', () => { if (!win.isAlwaysOnTop()) win.setAlwaysOnTop(true, ON_TOP); });
  win.setContentProtection(true); // out of every screenshot: the button's own and the agents'
  // Without skipTransformProcessType macOS takes Autark's Dock icon and windows away for a moment.
  win.setVisibleOnAllWorkspaces(true, mac ? { visibleOnFullScreen: true, skipTransformProcessType: true } : undefined);
  const contents = win.webContents;
  contents.on('will-navigate', (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.on('page-title-updated', (event) => event.preventDefault());

  const after = deps.after ?? realAfter;
  let look: FloatLook = 'dot';
  let hidden = false;
  let focusNext = false; // the panel was asked for while no page was there
  const watch = new PageWatch({
    load: () => win.loadURL(`${FLOAT_ORIGIN}/`),
    alive: () => contents.executeJavaScript('typeof window.render === "function"') as Promise<boolean>,
    end: () => { // a kill: after forcefullyCrashRenderer() the process stood there idle and the next page never loaded
      const pid = contents.getOSProcessId();
      if (pid <= 0) return;
      try { (deps.kill ?? ((id: number) => process.kill(id, 'SIGKILL')))(pid); } catch { /* it ended by itself meanwhile */ }
    },
  }, {
    after, log: deps.log, shown: () => !hidden, inHand: () => bar.inHand,
    ready: () => {
      bar.renewed();
      if (hidden) render(); // drawn for later, not shown
      else window.show(look, focusNext);
    },
  });
  contents.on('did-finish-load', () => watch.loaded());
  contents.on('render-process-gone', (_event, details) => watch.gone(details.reason));
  const seen = (view = bar.view()) => ears?.seen(view) ?? view;
  const render = () => { void contents.executeJavaScript(`window.render && window.render(${JSON.stringify(seen())})`).catch(() => undefined); };
  const window: FloatWindow = {
    bounds: () => win.getBounds(),
    setBounds: (rect) => { if (!win.isDestroyed()) win.setBounds(rect); },
    workArea: (point) => electron.screen.getDisplayNearestPoint({ x: Math.round(point.x), y: Math.round(point.y) }).workArea,
    cursor: () => electron.screen.getCursorScreenPoint(),
    show: (next, focus) => {
      look = next;
      hidden = false;
      if (win.isDestroyed()) return;
      focusNext = focus && !watch.up;
      if (watch.up) {
        // Never setFocusable(false): Chromium then answers every press with MA_NOACTIVATEANDEAT, the dot got
        // only the button-up and could not be dragged, tapped or hidden after the panel had been open once.
        // A press may take focus; the dot and the tab still show without taking it.
        win.setAlwaysOnTop(true, ON_TOP); // an activation can drop it behind the taskbar's band
        if (focus) { win.show(); win.focus(); } else win.showInactive();
        render();
      }
      watch.check();
    },
    hide: () => {
      hidden = true;
      if (!win.isDestroyed()) win.hide();
    },
    redraw: () => { if (!win.isDestroyed() && watch.up) render(); },
  };
  const bar = new FloatBar(deps, window);
  const ears = deps.hey && heyOnPc(deps.hey, bar, deps, window.redraw); // "Hey Autark"

  session.protocol.handle('wf-file', async (request) => {
    const url = new URL(request.url);
    if (url.host !== 'float') return new Response(null, { status: 404 });
    if (url.pathname === '/' && request.method === 'GET') {
      return new Response(floatPage(loaderCss()), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    }
    if (url.pathname === '/act' && request.method === 'POST') {
      const body = await request.text();
      if (body.length > MAX_BODY) return new Response(null, { status: 413 });
      let action: FloatAction | null = null;
      try { action = readAction(JSON.parse(body)); } catch { action = null; }
      if (!action) return new Response(null, { status: 400 });
      // The listening microphone's pieces change nothing of the bar: the answer only says whether to go on.
      const reply = action.act === 'ear' ? { ear: ears?.feed(action.pcm) === true } : seen(await bar.act(action));
      return new Response(JSON.stringify(reply), { headers: { 'content-type': 'application/json' } });
    }
    return new Response(null, { status: 404 });
  });

  win.on('close', (event) => { // Alt+F4 on the panel: without this the bubble was gone until the next start
    if (deps.closing?.()) return;
    event.preventDefault();
    void bar.act({ act: 'close' });
  });
  watch.start();

  let keyed = false;
  const takeKeys = () => { keyed ||= electron.globalShortcut.register(FLOAT_KEYS, () => { void bar.toggle(); }); }; // another program may hold it for now
  takeKeys();
  const wake = () => {
    if (win.isDestroyed()) return;
    takeKeys();
    win.setAlwaysOnTop(true, ON_TOP);
    bar.settle();
    if (!hidden && watch.up && !win.isVisible()) win.showInactive();
    contents.invalidate(); // painted anew, as after a sleep that lost the surface
    window.redraw(); // unlocked, or "Hey Autark" just switched: the page opens or closes its microphone
    watch.check();
  };
  let cancelWake = () => {};
  const screens = () => { cancelWake(); cancelWake = after(SCREENS_MS, wake); };
  for (const event of SCREENS) electron.screen.on(event, screens);

  return {
    bar,
    wake,
    close: () => {
      for (const event of SCREENS) electron.screen.off(event, screens);
      cancelWake();
      watch.dispose();
      if (keyed) electron.globalShortcut.unregister(FLOAT_KEYS);
      bar.dispose(); // no retry timer outlives the window
      if (!win.isDestroyed()) win.destroy();
    },
  };
}

/** Queue the exact chat chosen before the page loaded; never look its number up again here. */
export function pageCall(window: { load(): void }, renderer: { sendWhenLoaded(channel: string, ...args: unknown[]): void }): FloatDeps['call'] {
  return (conversationId, chatRef) => {
    window.load();
    renderer.sendWhenLoaded(IPC.navigate, { conversationId, call: true, ...(chatRef !== undefined ? { chatRef } : {}) } satisfies NavigateRequest);
  };
}

interface DisplayAt { id: number; workArea: Rect }

/**
 * bubble-wiring.ts's one call: the button with this PC's screen, capture, RPC and its place file. Open shows the app window at
 * the chat or task; Call loads the app's page without showing the window and starts the call there (IPC navigate with
 * call); End goes to the page as IPC bubbleEnd (queued while the page loads, after its navigate); the page gone ends the
 * pill; the tray's Show/Hide entry follows the bubble.
 */
export function startFloatBar(
  electron: {
    BrowserWindow: FloatElectron['BrowserWindow'];
    session: { fromPartition(partition: string, options: { cache: boolean }): Session };
    screen: { getDisplayNearestPoint(point: { x: number; y: number }): DisplayAt; getCursorScreenPoint(): { x: number; y: number }; getPrimaryDisplay(): DisplayAt } & ScreenEvents;
    globalShortcut: FloatElectron['globalShortcut'];
    nativeImage: { createFromBuffer(buffer: Buffer): NativeImage };
  },
  deps: {
    followMoon?: MoonWindowDeps['follow'];
    moonSettings?: MoonWindowDeps['settings'];
    rpc: FloatDeps['rpc']; capture: Pick<Capture, 'screenshot' | 'indexOf'>; file: string; oldFile: string; log(line: string): void;
    window: { show(): void; load(): void; onPageGone(listener: () => void): void };
    renderer: { send(channel: string, ...args: unknown[]): void; sendWhenLoaded(channel: string, ...args: unknown[]): void };
    tray: { setBubble(shown: boolean | null): void };
    home?: FloatDeps['home']; // 15.12.2026: the rail icon's middle on the screen – the dot snaps onto it
    closing(): boolean;
    loaderCss?(): string; // the loader's movement (app/loader.css)
    hey?: HeyDeps; // "Hey Autark" on this PC (float-hey.ts)
  },
): OpenFloatBar {
  const { window, renderer } = deps;
  const { screen } = electron;
  const { BrowserWindow, globalShortcut } = electron;
  let moonKeys: boolean | undefined;
  const heyOn = deps.hey?.on;
  let moonHears = () => false;
  const hey = deps.hey && { ...deps.hey,
    on: () => !!heyOn?.() && !moonHears(), // one ear at a time
    openMoon: () => { opened.moon?.open(); },
    spokenMoon: (state: import('../shared/model/moonwalk.ts').MoonwalkState) => opened.moon?.spoken(state) };
  const opened: OpenFloatBar = openFloatBar({ BrowserWindow, fromPartition: (name, options) => electron.session.fromPartition(name, options), screen, globalShortcut }, {
    rpc: deps.rpc,
    shot: async (point) => {
      const near = screen.getDisplayNearestPoint({ x: Math.round(point.x), y: Math.round(point.y) }).id;
      const shot = await deps.capture.screenshot({ display: deps.capture.indexOf(near) }, 'jpeg');
      const thumb = electron.nativeImage.createFromBuffer(Buffer.from(shot.data)).resize({ height: 64 }).toDataURL();
      return { data: shot.data, mime: shot.mime, thumb };
    },
    ...keptPlace(deps.file, deps.oldFile),
    open: (request: NavigateRequest) => { window.show(); renderer.sendWhenLoaded(IPC.navigate, request); },
    call: pageCall(window, renderer),
    endCall: (conversationId) => renderer.sendWhenLoaded(IPC.bubbleEnd, conversationId), // after a navigate still queued for a loading page
    shownChanged: (shown) => { deps.tray.setBubble(shown); renderer.send(IPC.bubbleState, { available: true, out: shown, ...(moonKeys !== undefined ? { moonKeys } : {}) }); }, // and the rail icon (0.3.20)
    primaryArea: () => screen.getPrimaryDisplay().workArea,
    home: deps.home,
    closing: deps.closing,
    loaderCss: deps.loaderCss,
    hey,
    ...(deps.followMoon ? { moon: () => { opened.moon?.open(); } } : {}),
    log: deps.log,
  });
  if (deps.followMoon) {
    const moon = opened.moon = moonWindow(electron, {
      rpc: deps.rpc, follow: deps.followMoon, hear: (wav, take) => opened.bar.moonWords(wav, take), listening: () => opened.wake(),
      show(tab) { window.show(); renderer.sendWhenLoaded(IPC.navigate, { moonTab: tab } satisfies NavigateRequest); },
      settings: () => deps.moonSettings?.(),
      setup() { window.show(); renderer.sendWhenLoaded(IPC.navigate, { moonSettings: true } satisfies NavigateRequest); },
      log: deps.log,
    });
    moonKeys = moon.keyed;
    moonHears = moon.hearing;
    const close = opened.close;
    opened.close = () => { moon.close(); close(); };
  }
  window.onPageGone(() => opened.bar.pageGone()); // the window closed or its renderer died: the call it held is over
  return opened;
}
