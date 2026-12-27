// 25.12.2026: the Electron side of a look at a dashboard (plugin-look.ts): a hidden offscreen window in a private in-memory
// session, closed like the media analyzer's (media-analyzer-window.ts): no permission, no device, no download, no popup, no
// sound, no preload, no node. It reaches the look's own page and the one dashboard; the web only from inside that dashboard's
// frame, where the dashboard's policy decides, as in the app.
// Offscreen, so its size does not end at the screen's and one CSS pixel is one pixel of the picture.
// Owns: those window and session options, the theme its pages see, the picture, and the look as desktop.ts wires it.
// Never: imports electron values (desktop.ts injects them), touches the default session or the app window.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { NativeImage, Session, WebContents } from 'electron';
import { WorkforceError } from '../shared/errors.ts';
import type { AppPaths } from './app-paths.ts';
import type { Serve } from './hidden-jobs.ts';
import type { ElectronAnalyzerDeps } from './media-analyzer-window.ts';
import { LOOK_ORIGIN, PluginLooks, type LookWindow } from './plugin-look.ts';
import type { RpcClient } from './runtime/rpc-client.ts';

const DASHBOARDS = 'wf-sandbox://plugin/';
const CALL_MS = 15_000;
/** The compositor may give an empty picture or refuse one (UnknownVizError), above all right after a resize: it is asked again this often. */
const TRIES = 5;

/** What the window may load: its own page and the dashboard; from the web, and from data: and blob:, what stands in a page, never a page. */
export function lookMayLoad(url: string, resourceType: string): boolean {
  if (url.startsWith(`${LOOK_ORIGIN}/`)) return true;
  if (url.startsWith(DASHBOARDS)) return resourceType === 'subFrame';
  return /^(https?|wss?|data|blob):/i.test(url) && resourceType !== 'mainFrame' && resourceType !== 'subFrame';
}

export function lookWindows(deps: ElectronAnalyzerDeps): (serve: Serve) => LookWindow {
  let serving: Serve = async () => new Response(null, { status: 410 });
  let prepared: Session | null = null;
  const privateSession = (): Session => {
    if (prepared) return prepared;
    const session = deps.fromPartition('wf-plugin-look', { cache: false });
    session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.setPermissionCheckHandler(() => false);
    session.setDevicePermissionHandler(() => false);
    session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !lookMayLoad(details.url, details.resourceType) }));
    session.on('will-download', (event) => event.preventDefault());
    session.protocol.handle('wf-file', (request) => serving(request));
    session.protocol.handle('wf-sandbox', (request) => serving(request));
    prepared = session;
    return session;
  };

  return (serve) => {
    serving = serve;
    const window = new deps.BrowserWindow({
      width: 360, height: 740, useContentSize: true, show: false, frame: false, skipTaskbar: true, focusable: false,
      paintWhenInitiallyHidden: true, enableLargerThanScreen: true,
      webPreferences: {
        session: privateSession(), sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false,
        webSecurity: true, webviewTag: false, offscreen: true, backgroundThrottling: false, spellcheck: false, devTools: false,
        safeDialogs: true, disableDialogs: true, navigateOnDragDrop: false, autoplayPolicy: 'user-gesture-required',
      },
    });
    const contents = window.webContents;
    contents.setAudioMuted(true);
    contents.on('will-navigate', (event) => event.preventDefault());
    contents.on('will-frame-navigate', (event) => { if (event.isMainFrame || !event.url.startsWith(DASHBOARDS)) event.preventDefault(); });
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const theme = themeOf(contents);
    const gone = new Set<() => void>();
    const fire = () => { for (const listener of [...gone]) listener(); };
    contents.on('render-process-gone', fire);
    window.on('closed', fire);
    return {
      load: (url) => window.loadURL(url),
      empty: async () => {
        const session = privateSession();
        await Promise.all([session.clearStorageData(), session.clearAuthCache()]);
      },
      shape: async ({ width, height, dark }) => {
        window.setContentSize(width, height);
        theme(dark);
      },
      picture: (width) => pictureOf(contents, width),
      onGone: (listener) => { gone.add(listener); },
      destroy: () => {
        gone.clear();
        if (!window.isDestroyed()) window.destroy();
      },
    };
  };
}

/**
 * `prefers-color-scheme` as the app window has it for this theme. The dashboard's frame can be a process of its own, which
 * hears it as a target of its own. The colours a dashboard gets from wf do not depend on it, so a failure here is no failure.
 */
function themeOf(contents: WebContents): (dark: boolean) => void {
  const { debugger: devtools } = contents;
  const frames = new Set<string>();
  let dark = false;
  let attached = false;
  const tell = (frame?: string) => {
    devtools.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }, frame).catch(() => undefined);
  };
  const attach = () => {
    attached = true;
    try {
      devtools.attach('1.3');
      devtools.on('message', (_event, method, params: { sessionId?: string }) => {
        if (!params.sessionId) return;
        if (method === 'Target.attachedToTarget') { frames.add(params.sessionId); tell(params.sessionId); }
        if (method === 'Target.detachedFromTarget') frames.delete(params.sessionId);
      });
      devtools.sendCommand('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }).catch(() => undefined);
    } catch { /* without it only prefers-color-scheme stays the system's */ }
  };
  return (next) => {
    if (!attached) attach();
    dark = next;
    if (!devtools.isAttached()) return;
    tell();
    for (const frame of frames) tell(frame);
  };
}

/**
 * What the window shows, as PNG: from the compositor, asked up to TRIES times; then, as in side-driver/read.ts, the page's own
 * picture over the line that tells it the theme. How long all of it may take, the look decides (plugin-look.ts).
 */
async function pictureOf(contents: WebContents, width: number): Promise<Uint8Array> {
  let why = 'the picture stayed empty';
  for (let left = TRIES; left > 0; left--) {
    try {
      const image: NativeImage = await contents.capturePage(undefined, { stayHidden: true });
      if (!image.isEmpty()) return new Uint8Array((image.getSize().width === width ? image : image.resize({ width })).toPNG());
    } catch (error) { why = error instanceof Error ? error.message : String(error); }
    if (left > 1) await new Promise((resolve) => setTimeout(resolve, 200));
  }
  if (contents.debugger.isAttached()) {
    const shot = await contents.debugger.sendCommand('Page.captureScreenshot', { format: 'png', fromSurface: true }).catch(() => undefined) as { data?: string } | undefined;
    if (shot?.data) return new Uint8Array(Buffer.from(shot.data, 'base64'));
  }
  throw new WorkforceError('internal', why);
}

/** The looks as desktop.ts opens them; `rpc` is main's line to the runtime. */
export function pluginLooks(deps: ElectronAnalyzerDeps, paths: Pick<AppPaths, 'lookPage' | 'ui'>, rpc: Pick<RpcClient, 'pageCall'>): PluginLooks {
  return new PluginLooks({
    open: lookWindows(deps), call: (method, params) => rpc.pageCall(method, params, CALL_MS),
    script: () => readFileSync(paths.lookPage, 'utf8'), styles: () => readFileSync(path.join(paths.ui, 'main.css'), 'utf8'),
  });
}
