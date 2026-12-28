// Moonwalk's panel on the PC: a small window at the top of the screen, opened by its shortcut, the tray or "Hey Autark".
// The person speaks or types, watches the steps, stops, and reads the answers of one session in it. Lives with the company
// that holds the bubble, even with its dot hidden.
// Owns: a private audio-only session, the panel's place and the person's session (their orders with the answers).
// Never: reads agent orders or works a page or a program.
import type { BrowserWindow, Session } from 'electron';
import { MOON_KEYS } from '../shared/api/desktop.ts';
import { orderOf, sessionOrder, type MoonwalkEndKind, type MoonwalkJob, type MoonwalkSettings, type MoonwalkState } from '../shared/model/moonwalk.ts';
import type { FloatRpc } from './float-bar-types.ts';
import type { FloatElectron } from './float-bar-window.ts';
import { moonPage } from './moon-page.ts';

export interface MoonWindowDeps {
  rpc: FloatRpc;
  follow(take: (state: MoonwalkState) => void): () => void;
  hear(wav: string): Promise<string>;
  show(tab: string): void;
  settings?(): MoonwalkSettings | undefined;
  /** Opens Settings › Moonwalk in the app. */
  setup?(): void;
  log(line: string): void;
}

const URL = 'wf-file://moon/';
const WIDTH = 440;
const HEIGHT = { min: 132, max: 460 };
const TOP = 12;
/** After so long without a job the next words begin a new session. */
const SESSION_MS = 15 * 60_000;
const MAX_TURNS = 12;

type Electron = Pick<FloatElectron, 'BrowserWindow' | 'screen' | 'globalShortcut'> & { session: { fromPartition(name: string, options: { cache: boolean }): Session } };
type Area = { x: number; y: number; width: number; height: number };
type Side = NonNullable<MoonwalkSettings['panel']>;
interface Turn { id: string; order: string; text: string; kind: MoonwalkEndKind }

/** Where the panel stands at the top of this screen. */
export function panelAt(area: Area, width: number, side: Side): { x: number; y: number } {
  const room = area.width - width;
  return { x: area.x + (side === 'left' ? Math.min(TOP, room) : side === 'right' ? Math.max(0, room - TOP) : Math.round(room / 2)), y: area.y + Math.min(TOP, area.height) };
}

/** The side it was dropped nearest to. */
export function sideOf(area: Area, bounds: { x: number; width: number }): Side {
  const third = (bounds.x + bounds.width / 2 - area.x) / area.width;
  return third < 1 / 3 ? 'left' : third > 2 / 3 ? 'right' : 'center';
}

export function moonWindow(electron: Electron, deps: MoonWindowDeps) {
  let win: BrowserWindow | undefined;
  let session: Session | undefined;
  let job: MoonwalkJob | undefined;
  let turns: Turn[] = [];
  let lastAt = 0;
  let side: Side | undefined;
  let height = HEIGHT.min;
  let at = -1;
  let disposed = false;
  const started = new Set<string>(); // jobs that began here: their answer opens the panel again
  const running = (): boolean => !!job && !job.end;

  const draw = () => {
    if (win && !win.isDestroyed()) void win.webContents.executeJavaScript(`window.paint?.(${JSON.stringify({ job: job ?? null, order: job ? orderOf(job) : '', turns })})`).catch(() => {});
  };
  const take = (state: MoonwalkState) => {
    if (disposed || state.at < at) return;
    at = state.at;
    job = state.jobs.find(j => !j.agentId);
    if (job?.end && !turns.some(turn => turn.id === job!.id)) {
      if (Date.now() - lastAt > SESSION_MS) turns = [];
      lastAt = Date.now();
      turns = [...turns, { id: job.id, order: orderOf(job), text: job.end.text, kind: job.end.kind }].slice(-MAX_TURNS);
      if (started.delete(job.id) && !win && job.end.kind !== 'stopped') open(false); // closed meanwhile, but the answer was asked for
    }
    draw();
  };

  async function start(order: string): Promise<void> {
    if (Date.now() - lastAt > SESSION_MS) turns = [];
    const state = await deps.rpc.call('moonwalk.start', { job: sessionOrder(turns.map(turn => turn.order), order) });
    const mine = state.jobs.find(j => !j.agentId);
    if (mine) started.add(mine.id);
    take(state);
  }

  async function act(request: Request) {
    if (request.method !== 'POST' || request.url !== URL + 'act') return new Response(null, { status: 404 });
    try {
      const text = await request.text();
      if (text.length > 8_000_000) throw Error('That recording was too long.');
      const action = JSON.parse(text);
      const here = !!job && action.id === job.id;
      if (action.act === 'close') win?.destroy();
      else if (action.act === 'size' && typeof action.height === 'number') resize(action.height);
      else if (action.act === 'setup') deps.setup?.();
      else if (action.act === 'fresh' && !running()) { turns = []; draw(); }
      else if (action.act === 'show' && here && job!.tab) { deps.show(job!.tab); win?.destroy(); }
      else if (action.act === 'stop' && here && running()) take(await deps.rpc.call('moonwalk.stop', { id: job!.id }));
      else if (action.act === 'go' && here && job!.review) take(await deps.rpc.call('moonwalk.go', { id: job!.id }));
      else if (action.act === 'start' && typeof action.order === 'string' && action.order.trim()) {
        if (running() && job!.hears) take(await deps.rpc.call('moonwalk.say', { id: job!.id, text: action.order.trim() }));
        else await start(action.order.trim());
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

  const areaOf = (point: { x: number; y: number }): Area => electron.screen.getDisplayNearestPoint(point).workArea;
  const sideNow = (): Side => side ?? deps.settings?.()?.panel ?? 'center';

  /** The page tells how tall its words are; the panel grows downwards with them. */
  function resize(wanted: number): void {
    if (!win || win.isDestroyed()) return;
    const bounds = win.getBounds();
    height = Math.round(Math.max(HEIGHT.min, Math.min(wanted, HEIGHT.max, areaOf(bounds).height - 2 * TOP)));
    if (height !== bounds.height) win.setBounds({ ...bounds, height });
  }

  /** Dropped somewhere: it goes to the nearest place at the top and opens there from now on. */
  function dropped(panel: BrowserWindow): void {
    if (panel.isDestroyed()) return;
    const bounds = panel.getBounds();
    const area = areaOf({ x: bounds.x + Math.round(bounds.width / 2), y: bounds.y });
    const next = sideOf(area, bounds);
    const spot = panelAt(area, bounds.width, next);
    if (spot.x !== bounds.x || spot.y !== bounds.y) panel.setBounds({ ...bounds, ...spot });
    if (next === sideNow()) return;
    side = next;
    void deps.rpc.call('settings.update', { moonwalk: { panel: next } }).then(() => { side = undefined; }, () => deps.log('Moonwalk panel place not saved.'));
  }

  function open(focus = true) {
    if (disposed) return;
    if (!win) {
      const area = areaOf(electron.screen.getCursorScreenPoint());
      const width = Math.min(WIDTH, area.width);
      const panel = win = new electron.BrowserWindow({
        width, height: Math.min(height, area.height), ...panelAt(area, width, sideNow()),
        show: false, frame: false, resizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, title: 'Moonwalk',
        ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
        webPreferences: { session: session ??= prepare(), sandbox: true, contextIsolation: true, nodeIntegration: false,
          devTools: false, navigateOnDragDrop: false, webviewTag: false },
      });
      panel.on('closed', () => { if (win === panel) win = undefined; });
      panel.on('moved', () => dropped(panel));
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

  /** The shortcut opens the panel; while its job runs in sight, the same keys stop it from any program. */
  function pressed(): void {
    if (win && running()) void deps.rpc.call('moonwalk.stop', { id: job!.id }).then(take, () => deps.log('Moonwalk not stopped.'));
    else open();
  }

  const off = deps.follow(take);
  let keyed = false;
  try { keyed = electron.globalShortcut.register(MOON_KEYS, pressed); } catch { deps.log('Moonwalk shortcut not available.'); }
  return {
    keyed, open,
    /** Its place on the screen while it is open. */
    bounds: () => win && !win.isDestroyed() ? win.getBounds() : undefined,
    // Only the PC wake word needs a new window. A tab or phone already has its own controls.
    spoken(state: MoonwalkState) {
      take(state);
      if (!job || job.device || !state.jobs.some(j => j.id === job?.id)) return;
      if (!job.end) started.add(job.id);
      if (!win) open(false);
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
