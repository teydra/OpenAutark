// MM4: the Electron side of the media analyzer (media-analyzer.ts): a hidden offscreen window in
// a private in-memory session ('wf-media-analyzer', no cache) whose wf-file:// requests go to the
// analyzer's routes (media-analyzer-routes.ts). The session refuses every permission and device
// and cancels every request that is not for the analyzer's origin; the window has no preload, no
// node, no devtools, no popups, never navigates by itself and plays no sound.
// 17.11.2026: the video preview window (media-preview.ts) is the same window with a session and origin of its own (`config`).
// 08.12.2026: the print window (print-pdf.ts) is that window again, with script off.
// 12.12.2026: the camera window (camera.ts) is it too; `camera` lets its own origin use the camera's video, nothing else.
// Owns: the window and session options. Never: imports electron values (hidden-windows.ts injects
// BrowserWindow and session.fromPartition), touches the default session or the app window.

import type { BrowserWindow, BrowserWindowConstructorOptions, Session } from 'electron';
import { ANALYZER_ORIGIN } from './media-analyzer-routes.ts';
import type { HiddenWindow, Serve } from './hidden-jobs.ts';

/** No "persist:" prefix: the session lives in memory only and is never shared with the app window. */
export const ANALYZER_PARTITION = 'wf-media-analyzer';

export interface ElectronAnalyzerDeps {
  BrowserWindow: new (options: BrowserWindowConstructorOptions) => BrowserWindow;
  fromPartition(partition: string, options: { cache: boolean }): Session;
}

/** The session's name and the one origin it reaches. */
export interface PrivateSessionConfig { partition: string; origin: string; javascript?: boolean; camera?: boolean }

/** `MediaAnalyzerDeps.open` for Electron; the private session is set up on the first window. */
export function electronAnalyzerWindows(deps: ElectronAnalyzerDeps, config: PrivateSessionConfig = { partition: ANALYZER_PARTITION, origin: ANALYZER_ORIGIN }): (serve: Serve) => HiddenWindow {
  let serving: Serve = async () => new Response(null, { status: 410 });
  let prepared: Session | null = null;
  const privateSession = (): Session => {
    if (prepared) return prepared;
    const session = deps.fromPartition(config.partition, { cache: false });
    // every permission refused; the camera window alone may use video (never sound) from its own origin
    const own = (url: string | undefined) => config.camera === true && (url ?? '').startsWith(config.origin);
    session.setPermissionRequestHandler((_contents, permission, callback, details) => {
      const media = (details ?? {}) as { mediaTypes?: string[]; requestingUrl?: string };
      callback(permission === 'media' && own(media.requestingUrl) && media.mediaTypes?.length === 1 && media.mediaTypes[0] === 'video');
    });
    session.setPermissionCheckHandler((_contents, permission, requestingOrigin, details) => permission === 'media' && own(requestingOrigin) && details?.mediaType === 'video');
    session.setDevicePermissionHandler(() => false);
    session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith(`${config.origin}/`) }));
    session.protocol.handle('wf-file', (request) => serving(request));
    prepared = session;
    return session;
  };

  return (serve) => {
    serving = serve;
    const window = new deps.BrowserWindow({
      width: 160, height: 90, useContentSize: true, show: false, frame: false, skipTaskbar: true, focusable: false, resizable: false,
      paintWhenInitiallyHidden: true,
      webPreferences: {
        session: privateSession(), sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false,
        webSecurity: true, webviewTag: false, offscreen: true, backgroundThrottling: false, spellcheck: false, devTools: false,
        safeDialogs: true, navigateOnDragDrop: false, webgl: false, autoplayPolicy: 'user-gesture-required', javascript: config.javascript !== false,
      },
    });
    const contents = window.webContents;
    contents.setAudioMuted(true);
    contents.on('will-navigate', (event) => event.preventDefault()); // only loadURL (the analyzer) moves it
    contents.on('will-frame-navigate', (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const gone = new Set<() => void>();
    const fire = () => { for (const listener of [...gone]) listener(); };
    contents.on('render-process-gone', fire);
    window.on('closed', fire);
    return {
      load: (url) => window.loadURL(url),
      run: (code) => contents.executeJavaScript(code),
      pdf: () => contents.printToPDF({ pageSize: 'A4', preferCSSPageSize: true, printBackground: true }),
      onGone: (listener) => { gone.add(listener); },
      destroy: () => {
        gone.clear();
        if (!window.isDestroyed()) window.destroy();
      },
    };
  };
}
