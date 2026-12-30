// The app window: hardened BrowserWindow (sandbox, context isolation, no node), hidden title
// bar with the native window-controls overlay in the header row's colors and height
// (title-bar.ts), app://app/index.html, navigation and window-open guards, bounds persistence
// and crash recovery (window-recovery.ts decides: reload, or stop and tell the person). Closing it
// destroys the renderer (frees its memory); agents keep running in the runtime and the tray stays.
// Owner 19.11.2026: load() makes the page without showing the window (the floating bubble's call runs in it), and while
// the page's voice is live (setVoiceLive) its background throttling is off, so a call or dictation goes on hidden;
// onPageGone tells the bubble that a call held by the page ended with it (window closed, renderer gone). Closing the
// window while voice is live only hides it, and the close happens once the voice ends (window-voice.ts), unless the app is quitting.
// 08.12.2026: without a bubble (noBubble: Wayland) that close minimizes, and coming back to the window drops it.
// 30.12.2026: a window is shown and maximized (maximize() shows it) only once its page has painted. On Windows a page that starts
// in a shown window behind another program's counts as hidden: it never painted, ready-to-show never came, and it stayed white in front.
// Owns: one BrowserWindow at a time and its event wiring. Never: decides whether closing quits
// the app (desktop.ts does), grants permissions (session-guards.ts), talks RPC.

import { BrowserWindow, nativeTheme, screen, shell } from 'electron';
import { IPC } from '../shared/api/desktop.ts';
import type { TitleBarLayout } from '../shared/api/desktop.ts';
import type { AppPaths } from './app-paths.ts';
import type { RendererLink } from './renderer-link.ts';
import { mainFrameNavigation, subFrameNavigationAllowed, windowOpenDecision } from './security.ts';
import { titleBarColors, titleBarOverlay, trafficLightPosition } from './title-bar.ts';
import { MIN_HEIGHT, MIN_WIDTH, clampBounds } from './window-state.ts';
import { pageReload, RendererRecovery, stuckDialog, type CrashStep } from './window-recovery.ts';
import { VoiceHold } from './window-voice.ts';
import { revealWhenReady } from './window-reveal.ts';
import { askInBox } from './box-window.ts';
import type { ThemePreference, WindowState } from './window-state.ts';

export const APP_URL = 'app://app/index.html';

export interface MainWindowDeps {
  paths: AppPaths;
  title: string;
  platform: string;
  noBubble?: boolean; // no floating bubble to show a call of a closed window (window-voice.ts)
  company?(): boolean; // the folder holds a company: the page draws its frame before the settings are here
  devTools: boolean; // F12 / Ctrl+Shift+I in development builds
  renderer: RendererLink;
  state: WindowState;
  saveState(state: WindowState): void;
  closing(): boolean;
  /** The person wants the window: true while the app is ending, when none may open any more (shutdown.ts startAgain). */
  ending(): boolean;
  onClosed(): void;
  onFocus(): void;
  log(line: string): void;
}

export class MainWindow {
  private readonly deps: MainWindowDeps;
  private window: BrowserWindow | null = null;
  private state: WindowState;
  private readonly recovery = new RendererRecovery({ now: () => Date.now() });
  private readonly reload = pageReload(this.recovery, () => this.browserWindow?.loadURL(APP_URL), (line) => this.deps.log(line));
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  /** The UI's layout (IPC titleBarLayout); a new window starts in columns until its page reports. */
  private captionLayout: TitleBarLayout = 'columns';
  /** Maximizes at the first show; until then it counts as maximized. */
  private maximizeOnShow = false;
  /** The page has not painted yet; a show asked for meanwhile waits for it. */
  private unpainted = false;
  private showWhenPainted = false;
  private readonly pageGone = new Set<() => void>();
  private readonly voice: VoiceHold;

  constructor(deps: MainWindowDeps) {
    this.deps = deps;
    this.voice = new VoiceHold(deps.noBubble ? 'minimize' : 'hide');
    this.state = deps.state;
    nativeTheme.themeSource = this.state.theme ?? 'system';
    nativeTheme.on('updated', () => this.recolor());
  }

  get browserWindow(): BrowserWindow | null {
    return this.window && !this.window.isDestroyed() ? this.window : null;
  }

  get contentsId(): number | null { return this.browserWindow?.webContents.id ?? null; }
  get mainFrame(): unknown { return this.browserWindow?.webContents.mainFrame ?? null; }
  get keeps(): boolean {
    const window = this.browserWindow;
    return !!window && (window.isVisible() || window.isMinimized());
  }
  get focused(): boolean {
    const window = this.browserWindow;
    return Boolean(window && window.isVisible() && !window.isMinimized() && window.isFocused());
  }

  /** Shows the window, creating it when it was closed. */
  show(): void {
    if (this.deps.ending()) return;
    const window = this.browserWindow;
    if (!window) { this.create(true); return; }
    // A renderer that crashed too often (or was killed) stays blank until the user asks again.
    if (window.webContents.isCrashed()) this.reload.run({ fresh: true });
    this.voice.shown(); // brought back: a close that waited for the voice is off
    if (this.unpainted) { this.showWhenPainted = true; return; }
    this.maximizeOnce(window);
    if (window.isMinimized()) window.restore();
    if (!window.isVisible()) window.show();
    window.focus();
  }

  /** Owner 19.11.2026: the page loaded without showing the window (a call from the floating bubble runs in it); an
   *  existing window stays as it is – hidden, minimized or behind. */
  load(): void {
    if (!this.browserWindow) this.create(false);
  }

  /** A call, conversation or dictation of the page is live: its timers keep full speed while the window is hidden,
   *  minimized or behind another app (voice goes on); without voice the page is throttled again. */
  setVoiceLive(on: boolean): void {
    this.deps.renderer.setVoiceLive(on);
    if (this.voice.setLive(on)) this.browserWindow?.close(); // the close the person asked for while voice was live
  }

  /** `listener` runs whenever the page is gone – the window closed or its renderer died (a call it held ended with it). */
  onPageGone(listener: () => void): void {
    this.pageGone.add(listener);
  }

  close(): void {
    this.browserWindow?.close();
  }

  /** 15.12.2026: a point of the page (CSS px) on the screen (DIP), or null while the window is not on screen. */
  pageToScreen(at: { x: number; y: number } | null): { x: number; y: number } | null {
    const window = this.browserWindow;
    if (!at || !window || !window.isVisible() || window.isMinimized()) return null;
    const content = window.getContentBounds();
    const zoom = window.webContents.getZoomFactor() || 1;
    return { x: content.x + at.x * zoom, y: content.y + at.y * zoom };
  }

  /** Applies the appearance preference (native controls, background; the UI styles itself). */
  applyTheme(theme: ThemePreference): void {
    if (nativeTheme.themeSource !== theme) nativeTheme.themeSource = theme;
    if (this.state.theme !== theme) {
      this.state = { ...this.state, theme };
      this.deps.saveState(this.state);
    }
    this.recolor();
  }

  /** The page's layout changed (column header row ↔ compact top bar): re-apply the overlay. */
  setTitleBarLayout(layout: TitleBarLayout): void {
    if (layout === this.captionLayout) return;
    this.captionLayout = layout;
    this.recolor();
  }

  private create(visible: boolean): void {
    const { deps } = this;
    this.captionLayout = 'columns';
    const bounds = clampBounds(this.state.bounds, screen.getAllDisplays().map(display => display.workArea), screen.getPrimaryDisplay().workArea);
    const dark = nativeTheme.shouldUseDarkColors;
    const warm = this.state.theme === 'light';
    const mac = deps.platform === 'darwin';
    const window = new BrowserWindow({
      ...bounds,
      minWidth: MIN_WIDTH,
      minHeight: MIN_HEIGHT,
      show: false,
      title: deps.title,
      backgroundColor: titleBarColors(dark, warm).color,
      ...(mac ? {} : { icon: deps.paths.icon }),
      titleBarStyle: 'hidden',
      // Expose the same caption geometry on every OS, including the left-hand macOS controls.
      titleBarOverlay: titleBarOverlay(dark, this.captionLayout, warm),
      ...(mac ? { trafficLightPosition: trafficLightPosition() } : {}),
      webPreferences: {
        preload: deps.paths.preload,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        webSecurity: true,
        webviewTag: false,
        backgroundThrottling: true,
        navigateOnDragDrop: false,
        safeDialogs: true,
        spellcheck: true,
        devTools: deps.devTools,
        additionalArguments: [
          ...(deps.devTools ? ['--autark-development'] : []),
          ...(deps.company?.() ? ['--autark-company'] : []),
        ],
      },
    });
    this.window = window;
    this.maximizeOnShow = this.state.maximized === true;
    const contents = window.webContents;
    deps.renderer.attach(contents);

    contents.setWindowOpenHandler(details => {
      const decision = windowOpenDecision(details.url);
      if (decision.openExternal) void shell.openExternal(decision.openExternal).catch(() => {});
      return { action: 'deny' };
    });
    contents.on('will-navigate', event => {
      const decision = mainFrameNavigation(event.url);
      if (decision.allow) return;
      event.preventDefault();
      if (decision.openExternal) void shell.openExternal(decision.openExternal).catch(() => {});
    });
    contents.on('will-frame-navigate', event => {
      if (event.isMainFrame) {
        if (!mainFrameNavigation(event.url).allow) event.preventDefault();
      } else if (!subFrameNavigationAllowed(event.url)) {
        event.preventDefault();
      }
    });
    contents.on('will-attach-webview', event => event.preventDefault());
    // A committed main-frame document change (reload) drops the page state. Not did-start-navigation:
    // that also fires for navigations will-navigate cancels (a web link), which would leave the
    // link "loading" forever – pushes queued, readiness lost.
    contents.on('did-navigate', () => { deps.renderer.loading(); });
    contents.on('did-finish-load', () => deps.renderer.finishedLoading());
    contents.on('render-process-gone', (_event, details) => { this.goneNow(); this.recover(details.reason); });
    if (deps.devTools) {
      contents.on('before-input-event', (_event, input) => {
        const toggle = input.type === 'keyDown' && (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i'));
        if (toggle) contents.toggleDevTools();
      });
    }

    this.unpainted = true;
    this.showWhenPainted = visible;
    revealWhenReady(window, deps.platform, () => { // not on 'ready-to-show' alone (window-reveal.ts)
      this.unpainted = false;
      if (!this.showWhenPainted) return;
      this.maximizeOnce(window);
      window.show();
    });
    window.on('focus', () => deps.onFocus());
    window.on('resize', () => this.scheduleSave());
    window.on('move', () => this.scheduleSave());
    window.on('close', event => {
      this.saveNow();
      const keep = this.voice.close(deps.closing());
      if (keep === 'close') return;
      event.preventDefault(); // voice is live: the page goes on hidden
      if (keep === 'hide') { window.hide(); return; }
      window.minimize();
      window.once('focus', () => this.voice.shown()); // back from the dock: the close that waited is off
    });
    window.on('closed', () => {
      if (this.window === window) this.window = null;
      if (this.saveTimer) clearTimeout(this.saveTimer);
      this.saveTimer = null;
      this.reload.cancel();
      deps.renderer.detach();
      this.goneNow();
      deps.onClosed();
    });
    this.reload.run({ fresh: true });
  }

  private maximizeOnce(window: BrowserWindow): void {
    if (!this.maximizeOnShow) return;
    this.maximizeOnShow = false;
    window.maximize();
  }

  private goneNow(): void {
    this.voice.pageGone();
    for (const listener of this.pageGone) { try { listener(); } catch { /* a listener's failure stays its own */ } }
  }

  private recolor(): void {
    const window = this.browserWindow;
    if (!window) return;
    const dark = nativeTheme.shouldUseDarkColors;
    const warm = this.state.theme === 'light';
    window.setBackgroundColor(titleBarColors(dark, warm).color);
    if (this.deps.platform !== 'darwin') {
      try { window.setTitleBarOverlay(titleBarOverlay(dark, this.captionLayout, warm)); } catch { /* no overlay on this platform */ }
    }
  }

  /** Renderer gone: reload, or stop and ask after repeated crashes (window-recovery.ts). */
  private recover(reason: string): void {
    this.deps.renderer.loading();
    const step = this.recovery.gone(reason);
    if (step.kind === 'ignore') return;
    this.deps.log(`renderer gone (${reason}): ${step.kind === 'reload' ? 'reload' : `stopped (${step.why})`}`);
    const window = this.browserWindow;
    if (!window) return;
    if (step.kind === 'reload') { this.reload.run({ delayMs: step.delayMs }); return; }
    this.askAfterCrashes(window, step.why);
  }

  /** The page cannot be shown: say so; "Try again" starts fresh, "Close window" keeps agents running. A box page in a
   *  window of its own, not a native sheet: a sheet makes macOS refuse a Dock quit (box-in-window.ts). */
  private askAfterCrashes(window: BrowserWindow, why: Extract<CrashStep, { kind: 'stuck' }>['why']): void {
    void askInBox({ ...stuckDialog(why), defaultId: 0, cancelId: 1 })
      .then(response => {
        if (window.isDestroyed()) return;
        if (response === 0) this.reload.run({ fresh: true }); else this.close();
      })
      .catch(error => this.deps.log(`crash box failed: ${(error as Error).message}`));
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => { this.saveTimer = null; this.saveNow(); }, 1000);
    this.saveTimer.unref?.();
  }

  private saveNow(): void {
    const window = this.browserWindow;
    if (!window) return;
    this.state = { ...this.state, bounds: window.getNormalBounds(), maximized: this.maximizeOnShow || window.isMaximized() };
    this.deps.saveState(this.state);
  }
}
