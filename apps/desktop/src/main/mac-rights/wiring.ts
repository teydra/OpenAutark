// The Electron side of the Mac's rights (rights.ts): the small window, macOS's silent answers and System Settings.
// The window is a page like Autark's other boxes (box-in-window.ts): a native box would make macOS refuse a Dock quit.
// Owns: constructing MacRights and drawing its window. Never: decides when it shows (rights.ts) or what it says (page.ts).

import { readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, desktopCapturer, nativeImage, screen, shell, systemPreferences } from 'electron';
import { diskAccessInfo } from '../../host/mac-disk-access.ts';
import type { MacRightsStatus } from '../../shared/model/mac-rights.ts';
import { runCommand } from '../launcher-tasks.ts';
import { appBundleOf } from '../updates/mac-self-update.ts';
import { guidePage, guidePick } from './page.ts';
import { besideSettings } from './place.ts';
import { type GuideWindow, leftFile, MacRights, type MacRightsDeps } from './rights.ts';
import { MacRightsSystem } from './system.ts';

const WIDTH = 360;

export interface MacRightsWiring {
  testMode: boolean;
  /** The first company: only its window comes by itself, or each open company would ask. */
  first: boolean;
  /** The first company's folder: what the person left off counts for the Mac, not for a company. */
  dir: string;
  icon: string;
  /** This company's own start arguments, for the restart. */
  args: string[];
  changed(status: MacRightsStatus): void;
  quitting(): boolean;
  quit(): void;
  log(line: string): void;
}

/** The rights on an installed Mac; undefined elsewhere, in development (macOS would list Electron) and in a test profile. */
export function wireMacRights(input: MacRightsWiring): MacRights | undefined {
  if (process.platform !== 'darwin' || !app.isPackaged || input.testMode) return undefined;
  const system = new MacRightsSystem({
    run: runCommand,
    helper: path.join(path.dirname(app.getAppPath()), 'app.asar.unpacked', 'resources', 'computer', 'darwin', 'autark-mac-helper'),
    trusted: () => systemPreferences.isTrustedAccessibilityClient(false),
    seesScreen: () => systemPreferences.getMediaAccessStatus('screen') === 'granted',
    askScreen: () => desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }),
    disk: () => diskAccessInfo().diskAccess,
    openUrl: url => shell.openExternal(url),
    trash: file => shell.trashItem(file),
    names: folder => readdirSync(folder),
    home: homedir(),
    bundle: appBundleOf(process.execPath),
    languages: () => app.getPreferredSystemLanguages(),
  });
  return new MacRights({
    system, first: input.first, open: openGuide, changed: input.changed, quitting: input.quitting, log: input.log,
    left: leftFile(path.join(input.dir, 'mac-rights.json')),
    icon: nativeImage.createFromPath(input.icon).resize({ width: 40, height: 40 }).toDataURL(),
    reveal: file => shell.showItemInFolder(file),
    restart: () => { app.relaunch({ args: input.args }); input.quit(); }, // not this start's own arguments: one at sign-in shows no window
  });
}

const openGuide: MacRightsDeps['open'] = (on): GuideWindow => {
  const window = new BrowserWindow({ width: WIDTH, height: 320, useContentSize: true, center: true, title: 'Autark', show: false,
    resizable: false, minimizable: false, maximizable: false, fullscreenable: false });
  let drawn = '', loaded: Promise<unknown> | undefined;
  window.webContents.on('will-navigate', (event, url) => {
    event.preventDefault(); // the page never leaves; its buttons are addresses
    const pick = guidePick(url);
    if (pick) on.pick(pick);
  });
  window.on('closed', () => on.closed());
  /** The window is as high as its page. */
  const fit = async () => {
    const height = Number(await window.webContents.executeJavaScript('document.body.offsetHeight'));
    if (window.isDestroyed() || !(height > 0)) return;
    const [, before] = window.getContentSize();
    if (before !== height) window.setContentSize(WIDTH, Math.min(height, screen.getDisplayMatching(window.getBounds()).workArea.height - 40));
  };
  const then = (step: () => unknown) => {
    void (loaded ?? Promise.resolve()).then(() => (window.isDestroyed() ? undefined : step())).catch(() => undefined);
  };
  return {
    draw: body => {
      if (body === drawn) return;
      drawn = body;
      if (!loaded) {
        loaded = window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(guidePage(body))).then(fit);
        return;
      }
      then(async () => {
        if (body !== drawn) return; // a newer one follows
        await window.webContents.executeJavaScript(`document.body.innerHTML=${JSON.stringify(body)};0`);
        await fit();
      });
    },
    show: front => then(() => { if (front) window.show(); else window.showInactive(); }),
    aside: settings => {
      const { x, y } = besideSettings(settings, screen.getDisplayMatching(settings ?? window.getBounds()).workArea, window.getBounds());
      window.setAlwaysOnTop(true, 'floating');
      window.setPosition(x, y);
    },
    close: () => { if (!window.isDestroyed()) window.close(); },
  };
};
