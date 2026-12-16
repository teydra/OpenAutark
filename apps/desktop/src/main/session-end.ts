// Owns: reporting session-end events. Never: deciding to quit or writing run state.
// Report a confirmed session end to the desktop stop, not the cancellable query.
// Windows needs a hidden window even in tray mode. Linux uses logind. On macOS
// powerMonitor also reports ordinary Cmd+Q, so only before-quit handles it.

import type { App, BaseWindow, PowerMonitor } from 'electron';

export interface SessionEndElectron {
  platform: string;
  app: Pick<App, 'on'>;
  powerMonitor: Pick<PowerMonitor, 'on'>;
  BaseWindow: typeof BaseWindow;
}

let watcher: BaseWindow | undefined; // held for the app's lifetime

/** Calls `ended` (synchronously, once per event) when the system ends the session; never throws. */
export function watchSessionEnd(electron: SessionEndElectron, ended: () => void, log?: (line: string) => void): void {
  if (electron.platform === 'linux') electron.powerMonitor.on('shutdown', () => ended());
  if (electron.platform !== 'win32') return;
  electron.app.on('browser-window-created', (_event, window) => { window.on('session-end', () => ended()); });
  try {
    watcher = new electron.BaseWindow({ show: false, width: 1, height: 1, frame: false, skipTaskbar: true, focusable: false });
    watcher.on('session-end', () => ended());
  } catch (error) {
    log?.(`session end window not created: ${(error as Error)?.message ?? 'error'}`); // an open window still reports it
  }
}
