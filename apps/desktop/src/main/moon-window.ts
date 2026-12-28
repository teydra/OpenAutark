// The PC's Moonwalk shortcut and small window. Lives with the company that holds the bubble, even with its dot hidden.
// Owns: a private audio-only session and the person's view. Never: reads agent orders or drives a page.
import type { BrowserWindow, Session } from 'electron';
import { MOON_KEYS } from '../shared/api/desktop.ts';
import type { MoonwalkJob, MoonwalkState } from '../shared/model/moonwalk.ts';
import type { FloatRpc } from './float-bar-types.ts';
import type { FloatElectron } from './float-bar-window.ts';
import { moonPage } from './moon-page.ts';

export interface MoonWindowDeps {
  rpc: FloatRpc;
  follow(take: (state: MoonwalkState) => void): () => void;
  hear(wav: string): Promise<string>;
  show(tab: string): void;
  log(line: string): void;
}

const URL = 'wf-file://moon/';
type Electron = Pick<FloatElectron, 'BrowserWindow' | 'screen' | 'globalShortcut'> & { session: { fromPartition(name: string, options: { cache: boolean }): Session } };

export function moonWindow(electron: Electron, deps: MoonWindowDeps) {
  let win: BrowserWindow | undefined;
  let session: Session | undefined;
  let job: MoonwalkJob | undefined;
  let at = -1;
  let disposed = false;
  const draw = () => {
    if (win && !win.isDestroyed()) void win.webContents.executeJavaScript(`window.paint?.(${JSON.stringify(job ?? null)})`).catch(() => {});
  };
  const take = (state: MoonwalkState) => {
    if (disposed || state.at < at) return;
    at = state.at;
    job = state.jobs.find(j => !j.agentId);
    draw();
  };

  async function act(request: Request) {
    if (request.method !== 'POST' || request.url !== URL + 'act') return new Response(null, { status: 404 });
    try {
      const text = await request.text();
      if (text.length > 8_000_000) throw Error('That recording was too long.');
      const action = JSON.parse(text);
      if (action.act === 'close') win?.destroy();
      else if (action.act === 'show' && job?.tab && action.id === job.id) { deps.show(job.tab); win?.destroy(); }
      else if (action.act === 'stop' && job && !job.end && action.id === job.id) take(await deps.rpc.call('moonwalk.stop', { id: job.id }));
      else if (action.act === 'start' && typeof action.order === 'string' && action.order.trim()) {
        take(await deps.rpc.call('moonwalk.start', { job: action.order.trim() }));
      } else if (action.act === 'hear' && typeof action.wav === 'string') {
        const words = await deps.hear(action.wav);
        if (!words) throw Error('Nothing heard. Try again or type your job.');
        return Response.json({ words });
      } else throw Error('This job has changed.');
      return Response.json({});
    } catch (error) { return Response.json({ error: error instanceof Error ? error.message : 'Try again.' }); }
  }

  function prepare() {
    const own = electron.session.fromPartition('wf-moon', { cache: false });
    own.setPermissionRequestHandler((_contents, permission, callback, details) => {
      callback(permission === 'media' && 'mediaTypes' in details && details.mediaTypes?.length === 1 && details.mediaTypes[0] === 'audio');
    });
    own.setPermissionCheckHandler((_contents, permission) => permission === 'media');
    own.setDevicePermissionHandler(() => false);
    own.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith(URL) }));
    own.protocol.handle('wf-file', request => request.url === URL && request.method === 'GET'
      ? new Response(moonPage(), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
      : act(request));
    return own;
  }

  function open(focus = true) {
    if (disposed) return;
    const area = electron.screen.getDisplayNearestPoint(electron.screen.getCursorScreenPoint()).workArea;
    const width = Math.min(420, area.width);
    const height = Math.min(196, area.height);
    if (!win) {
      const panel = win = new electron.BrowserWindow({
        width, height, x: area.x + Math.round((area.width - width) / 2), y: area.y + Math.round((area.height - height) / 3),
        show: false, frame: false, resizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, title: 'Moonwalk',
        ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
        webPreferences: { session: session ??= prepare(), sandbox: true, contextIsolation: true, nodeIntegration: false,
          devTools: false, navigateOnDragDrop: false, webviewTag: false },
      });
      panel.on('closed', () => { if (win === panel) win = undefined; });
      panel.setContentProtection(true);
      panel.setAlwaysOnTop(true, 'pop-up-menu');
      panel.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
      panel.webContents.on('will-navigate', event => event.preventDefault());
      panel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      panel.webContents.on('render-process-gone', () => panel.destroy());
      panel.webContents.on('did-finish-load', draw);
      void panel.loadURL(URL).catch(() => { if (!panel.isDestroyed()) panel.destroy(); });
    }
    if (focus) {
      win.show(); win.focus();
      void deps.rpc.call('moonwalk.state').then(take, () => deps.log('Moonwalk state not available.'));
    } else win.showInactive();
  }
  const off = deps.follow(take);
  let keyed = false;
  try { keyed = electron.globalShortcut.register(MOON_KEYS, () => open()); } catch { deps.log('Moonwalk shortcut not available.'); }
  return {
    keyed, open,
    // Only the PC wake word needs a new window. A tab or phone already has its own controls.
    spoken(state: MoonwalkState) {
      take(state);
      if (!win && job && !job.device && state.jobs.some(j => j.id === job?.id)) open(false);
    },
    close() {
      disposed = true;
      off();
      if (keyed) electron.globalShortcut.unregister(MOON_KEYS);
      win?.destroy();
      session?.protocol.unhandle('wf-file');
    },
  };
}
