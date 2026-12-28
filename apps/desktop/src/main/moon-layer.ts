// Moonwalk writes and draws over the whole screen: texts, circles and arrows ('moonwalk.marks'), each with a small ✕.
// One transparent, never focused window per display, open only while something stands there. Every press goes through to
// the program below, except on a ✕: the page sees the pointer move (forward) and takes the mouse just for that spot.
// Out of every screenshot (content protection), so no model reads its own drawing as part of the screen.
// Windows and macOS: on Linux a click-through window hears no pointer, and the helper's app-window guard would refuse every press.
// Owns: those windows, physical px to each display's own, the person's ✕. Never: decides what is drawn (runtime/moonwalk/marks.ts).

import type { BrowserWindow, BrowserWindowConstructorOptions, Session } from 'electron';
import { markPlace, type MarkPoint, type MoonMark, type MoonMarks } from '../shared/model/moon-marks.ts';
import type { FloatRpc } from './float-bar-types.ts';
import { layerPage } from './moon-layer-page.ts';
import { displayAt, type CursorDisplay } from './screen-cursor.ts';

const URL = 'wf-file://marks/';
const PANEL_GAP = 12;

export interface LayerDisplay extends CursorDisplay { workArea: { x: number; y: number; width: number; height: number } }

export interface MoonLayerDeps {
  electron: {
    BrowserWindow: new (options: BrowserWindowConstructorOptions) => BrowserWindow;
    session: { fromPartition(name: string, options: { cache: boolean }): Session };
    screen: { getAllDisplays(): LayerDisplay[]; getCursorScreenPoint(): MarkPoint; screenToDipPoint(point: MarkPoint): MarkPoint };
  };
  platform: NodeJS.Platform;
  rpc: FloatRpc;
  follow(take: (state: MoonMarks) => void): () => void;
  /** The panel's place on the screen (DIP) while it is open: a text without a place stands below it. */
  panel(): { x: number; y: number; width: number; height: number } | undefined;
  log(line: string): void;
}

/** A mark in the px of its display's own window; a text without a place gets the top centre. */
export function placed(mark: MoonMark, display: LayerDisplay, toDip: (point: MarkPoint) => MarkPoint, panel?: ReturnType<MoonLayerDeps['panel']>): MoonMark & { top?: MarkPoint } {
  const { x: left, y: top } = display.bounds;
  const local = (point: MarkPoint): MarkPoint => { const dip = toDip(point); return { x: Math.round(dip.x - left), y: Math.round(dip.y - top) }; };
  if (mark.kind === 'arrow') return { ...mark, to: local(mark.to), ...(mark.from ? { from: local(mark.from) } : {}) };
  if (mark.kind === 'circle') {
    const from = local(mark.box);
    const to = local({ x: mark.box.x + mark.box.width, y: mark.box.y + mark.box.height });
    return { ...mark, box: { ...from, width: to.x - from.x, height: to.y - from.y } };
  }
  if (mark.at) return { ...mark, at: local(mark.at) };
  const area = display.workArea;
  const here = panel && displayAt([display], panel) && panel.x >= left && panel.x < left + display.bounds.width && panel.y >= top && panel.y < top + display.bounds.height;
  return { ...mark, top: here
    ? { x: Math.round(panel.x + panel.width / 2 - left), y: Math.round(panel.y + panel.height + PANEL_GAP - top) }
    : { x: Math.round(area.x + area.width / 2 - left), y: Math.round(area.y + PANEL_GAP - top) } };
}

interface Sheet { win: BrowserWindow; key: string; ready: boolean; marks: ReturnType<typeof placed>[] }

export function moonLayer(deps: MoonLayerDeps): { close(): void } {
  const { screen } = deps.electron;
  const sheets = new Map<number, Sheet>();
  if (deps.platform === 'linux') return { close: () => undefined };
  const toDip = deps.platform === 'win32' ? (point: MarkPoint) => screen.screenToDipPoint(point) : (point: MarkPoint) => point;
  /** The display a text without a place was first put on: it does not follow the pointer around. */
  const homes = new Map<string, number>();
  let session: Session | undefined;
  let at = -1;
  let closed = false;

  const take = (state: MoonMarks): void => {
    if (closed || state.at < at) return;
    at = state.at;
    const displays = screen.getAllDisplays();
    const each = new Map<number, Sheet['marks']>();
    for (const mark of state.marks) {
      const place = markPlace(mark);
      const display = (place ? displayAt(displays, toDip(place)) : displays.find(({ id }) => id === homes.get(mark.id)) ?? displayAt(displays, deps.panel() ?? screen.getCursorScreenPoint())) as LayerDisplay | undefined;
      if (!display) continue;
      if (!place) homes.set(mark.id, display.id);
      each.set(display.id, [...(each.get(display.id) ?? []), placed(mark, display, toDip, deps.panel())]);
    }
    const here = new Set(state.marks.map(({ id }) => id));
    for (const id of homes.keys()) if (!here.has(id)) homes.delete(id);
    for (const [id, sheet] of sheets) if (!each.has(id)) { sheets.delete(id); sheet.win.destroy(); }
    for (const [id, marks] of each) show(displays.find((display) => display.id === id)!, marks);
  };

  function show(display: LayerDisplay, marks: Sheet['marks']): void {
    const key = JSON.stringify(display.bounds);
    let sheet = sheets.get(display.id);
    if (sheet && (sheet.key !== key || sheet.win.isDestroyed())) { sheets.delete(display.id); if (!sheet.win.isDestroyed()) sheet.win.destroy(); sheet = undefined; }
    sheet ??= open(display, key);
    sheet.marks = marks;
    paint(sheet);
  }

  function paint(sheet: Sheet): void {
    if (sheet.ready && !sheet.win.isDestroyed()) void sheet.win.webContents.executeJavaScript(`paint(${JSON.stringify(sheet.marks)})`).catch(() => undefined);
  }

  function open(display: LayerDisplay, key: string): Sheet {
    const win = new deps.electron.BrowserWindow({
      ...display.bounds, show: false, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, roundedCorners: false,
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true, title: '',
      ...(deps.platform === 'darwin' ? { type: 'panel' } : {}),
      webPreferences: { session: session ??= prepare(), sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false, spellcheck: false, webgl: false, navigateOnDragDrop: false },
    });
    const sheet: Sheet = { win, key, ready: false, marks: [] };
    sheets.set(display.id, sheet);
    win.setIgnoreMouseEvents(true, { forward: true });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    win.setContentProtection(true);
    win.on('page-title-updated', (event) => event.preventDefault());
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('render-process-gone', () => { if (sheets.get(display.id) === sheet) sheets.delete(display.id); if (!win.isDestroyed()) win.destroy(); });
    win.webContents.once('did-finish-load', () => {
      if (win.isDestroyed()) return;
      win.setBounds(display.bounds); // once more on its own display (its scale is known now)
      sheet.ready = true;
      paint(sheet);
      win.showInactive();
    });
    win.loadURL(`${URL}${display.id}`).catch(() => { deps.log('moonwalk layer: its page did not load'); });
    return sheet;
  }

  function prepare(): Session {
    const own = deps.electron.session.fromPartition('wf-moon-marks', { cache: false });
    own.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    own.setPermissionCheckHandler(() => false);
    own.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith(URL) }));
    own.protocol.handle('wf-file', async (request) => {
      const sheet = sheets.get(Number(request.url.slice(URL.length)));
      if (!sheet) return new Response(null, { status: 404 });
      if (request.method === 'GET') return new Response(layerPage(), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
      try {
        const said = JSON.parse(await request.text()) as { over?: unknown; close?: unknown };
        if (typeof said.over === 'boolean' && !sheet.win.isDestroyed()) {
          if (said.over) sheet.win.setIgnoreMouseEvents(false); else sheet.win.setIgnoreMouseEvents(true, { forward: true });
        }
        if (typeof said.close === 'string') take(await deps.rpc.call('moonwalk.unmark', { id: said.close }));
      } catch { deps.log('moonwalk layer: a mark could not be closed'); }
      return new Response(null, { status: 204 });
    });
    return own;
  }

  const off = deps.follow(take);
  return {
    close() {
      closed = true;
      off();
      for (const { win } of sheets.values()) if (!win.isDestroyed()) win.destroy();
      sheets.clear();
      session?.protocol.unhandle('wf-file');
    },
  };
}
