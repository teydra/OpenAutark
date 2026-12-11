// Owns: the Electron window a box page shows in. Never: the page or its answer (box-in-window.ts).

import { BrowserWindow, app } from 'electron';
import { askInWindow, boxHeight, type BoxSpec } from './box-in-window.ts';

/** An ordinary window for a box: a native box makes macOS refuse a Dock quit (box-in-window.ts). No File/Edit bar. */
export function boxWindow(height: number): BrowserWindow {
  const window = new BrowserWindow({ width: 520, height, useContentSize: true, center: true, autoHideMenuBar: true,
    title: 'Autark', show: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false });
  window.removeMenu(); // Windows and Linux: the app menu would show above the box
  return window;
}

/** Shows the box in a new window of its own; the index of the button clicked. */
export const askInBox = (box: BoxSpec): Promise<number> => askInWindow(boxWindow(boxHeight(box)), box);

/** What tellInWindow and failStart need from Electron. */
export function inWindows() {
  return { whenReady: () => app.whenReady(), ask: askInBox };
}
