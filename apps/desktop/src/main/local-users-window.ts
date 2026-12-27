// Owns: a single unparented picker per process and the lifetime of its private command channel.
// Never: a company preload, app protocols, renderer port or data from the launching window.

import type { BrowserWindow, IpcMainInvokeEvent, Session, WebFrameMain } from 'electron';
import type { RuntimeStatus } from '../shared/api/desktop.ts';
import type { AppInfo } from '../shared/api/host-bridge.ts';
import { LOCAL_USERS_CHANNEL, type PickerResult } from '../shared/model/local-user-picker.ts';
import type { ElectronAnalyzerDeps } from './media-analyzer-window.ts';

interface Options {
  enabled: boolean;
  testMode: boolean;
  companies: AppInfo['companies'];
  preload: string;
  link: { readonly isUp: boolean; onChange(listener: (state: RuntimeStatus) => void): () => void };
  controller(): { handle(action: unknown): Promise<PickerResult>; close(): void };
}

const shell = `<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; connect-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Autark</title><body></body>`;
const page = 'data:text/html;base64,' + Buffer.from(shell).toString('base64');
const denied: PickerResult = { view: 'error', reason: 'unavailable' };

function privateSession(electron: ElectronAnalyzerDeps): Session {
  const session = electron.fromPartition('wf-local-users', { cache: false });
  session.setPermissionCheckHandler(() => false);
  session.setDevicePermissionHandler(() => false);
  session.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  session.on('will-download', event => event.preventDefault());
  session.webRequest.onBeforeRequest(({ url, resourceType }, answer) => {
    const allowed = resourceType === 'mainFrame' ? url === page : resourceType === 'image' && /^(data|blob):/.test(url);
    answer({ cancel: !allowed });
  });
  return session;
}

export function localUsersWindow(electron: ElectronAnalyzerDeps, options: Options) {
  if (!options.enabled || options.testMode || !options.companies?.dir || !options.companies.first) return;
  let session: Session | undefined;
  let current: { window: BrowserWindow; close(): void; loaded: boolean } | undefined;
  let disposed = false;
  const off = options.link.onChange(status => { if (status.state !== 'up') current?.close(); });

  async function show(): Promise<void> {
    if (disposed || !options.link.isUp) throw new Error('Unavailable');
    if (current) {
      if (!current.loaded) return;
      const { window } = current;
      if (window.isMinimized()) window.restore();
      if (!window.isVisible()) window.show();
      window.focus();
      return;
    }
    const window = new electron.BrowserWindow({
      width: 520, height: 680, minWidth: 360, minHeight: 420, show: false, title: 'Autark',
      webPreferences: {
        session: session ??= privateSession(electron), preload: options.preload, sandbox: true, contextIsolation: true,
        nodeIntegration: false, nodeIntegrationInSubFrames: false, webviewTag: false, webSecurity: true,
        devTools: false, spellcheck: false, navigateOnDragDrop: false, disableDialogs: true,
      },
    });
    const contents = window.webContents;
    const controller = options.controller();
    let frame: WebFrameMain | undefined;
    function release() {
      if (current?.window !== window) return;
      current = undefined;
      controller.close(); // synchronous: a pending lookup must not start a company after this
    }
    function close() {
      release();
      if (!window.isDestroyed()) window.destroy();
    }
    current = { window, close, loaded: false };
    try {
      if (process.platform !== 'darwin') window.setMenu(null);
      window.once('close', release);
      window.once('closed', release);
      contents.once('destroyed', release);
      contents.once('render-process-gone', close);
      contents.once('preload-error', close);
      contents.setWindowOpenHandler(() => ({ action: 'deny' }));
      contents.on('will-navigate', event => event.preventDefault());
      contents.on('will-frame-navigate', event => event.preventDefault());
      contents.on('will-redirect', event => event.preventDefault());

      // Even a reload to this exact URL must not inherit the previous document's selection.
      let started = false;
      function invalidate() {
        release();
        setImmediate(close); // leave the navigation callback before destroying native objects
      }
      contents.on('did-start-navigation', event => {
        if (started || !event.isMainFrame || event.url !== page) invalidate();
        started = true;
      });
      contents.on('did-navigate-in-page', invalidate);
      contents.once('did-navigate', (_event, url) => {
        if (started && url === page) frame = contents.mainFrame;
      });

      // Scoped to these contents, not ipcMain. Pin the committed top frame, also across awaits.
      const trusted = (event: IpcMainInvokeEvent) => current?.window === window && options.link.isUp
        && !contents.isDestroyed() && event.sender === contents && !!frame && event.senderFrame === frame
        && contents.mainFrame === frame && !frame.detached && frame.url === page;
      contents.ipc.handle(LOCAL_USERS_CHANNEL, async (event, ...values): Promise<PickerResult> => {
        try {
          if (values.length !== 1 || !trusted(event)) return denied;
          const result = await controller.handle(values[0]);
          return trusted(event) ? result : denied;
        } catch { return denied; } // disposed frame or unexpected error: no details cross the channel
      });
      await window.loadURL(page);
      if (current?.window !== window || !frame) return close();
      current.loaded = true;
      window.show();
    } catch (error) {
      close();
      throw error; // IPC.showLocalUsers replaces launch errors with a fixed message
    }
  }

  return {
    show,
    keeps: () => !!current, // even while loading or minimized, independent of the company window
    dispose: () => { disposed = true; off(); current?.close(); },
  };
}
