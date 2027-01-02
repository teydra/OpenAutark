// Moonwalk's panel on the PC: a small window at the top of the screen, opened by its shortcut, the tray or "Hey Autark".
// It listens at once: the work starts while the person still speaks, and the answers stand in it. Lives with the company
// that holds the bubble, even with its dot hidden.
// Owns: a private audio-only session, the panel's place, and when it opens and listens. What is said goes to moon-talk.ts.
// Never: reads agent orders or works a page or a program.
import type { BrowserWindow, Session } from 'electron';
import { MOON_KEYS } from '../shared/api/desktop.ts';
import '../shared/api/methods-voice-line.ts'; // the method shape (module augmentation)
import type { MoonwalkSettings, MoonwalkState } from '../shared/model/moonwalk.ts';
import type { FloatRpc } from './float-bar-types.ts';
import type { FloatElectron } from './float-bar-window.ts';
import { moonPage } from './moon-page.ts';
import { moonTalk } from './moon-talk.ts';

/** `small`: only the small local model heard it, and nobody chose it. */
export interface MoonWords { words: string; small?: true }

export interface MoonWindowDeps {
  rpc: FloatRpc;
  follow(take: (state: MoonwalkState) => void): () => void;
  /** `before`: what was said just before it. `live`: the sentence is still being spoken. */
  hear(wav: string, take: { before: string; live: boolean }): Promise<MoonWords>;
  /** Its microphone opened or closed. */
  listening?(on: boolean): void;
  show(tab: string): void;
  /** Where the person chooses what hears them. */
  choose(): void;
  settings?(): MoonwalkSettings | undefined;
  log(line: string): void;
}

const URL = 'wf-file://moon/';
const WIDTH = 440;
const HEIGHT = { min: 132, max: 460 };
const TOP = 12;
/** So long the screen gets to draw itself anew without the panel. */
const REDRAW_MS = 100;
type Electron = Pick<FloatElectron, 'BrowserWindow' | 'screen' | 'globalShortcut'> & { session: { fromPartition(name: string, options: { cache: boolean }): Session } };
type Area = { x: number; y: number; width: number; height: number };
type Side = NonNullable<MoonwalkSettings['panel']>;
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
  let side: Side | undefined;
  let height = HEIGHT.min;
  let disposed = false;
  let listening = false; // the page's microphone is open
  let toListen = false; // the page still loads
  let pictures = 0; // Moonwalk takes so many of its own right now

  const run = (code: string) => { if (win && !win.isDestroyed()) void win.webContents.executeJavaScript(code, true).catch(() => {}); };
  const draw = () => {
    const { job, ...view } = talk.view();
    run(`window.paint?.(${JSON.stringify({ job: job ?? null, ...view, starting: talk.running() && (!job || !!job.end) })})`);
  };
  /** Recordings leave the panel out unless the person wants it in them; Moonwalk's own pictures always do. */
  const protect = () => { if (win && !win.isDestroyed()) win.setContentProtection(pictures > 0 || deps.settings?.()?.showInRecordings !== true); };
  const heard = (on: boolean) => { if (on !== listening) { listening = on; deps.listening?.(on); } };
  const listen = () => { if (win?.webContents.isLoading()) toListen = true; else run('window.listen(true)'); };
  const talk = moonTalk({
    start: job => deps.rpc.call('moonwalk.start', { job, pc: true }), // a person's job works on the whole device
    say: (id, text) => deps.rpc.call('moonwalk.say', { id, text }),
    stop: id => deps.rpc.call('moonwalk.stop', { id }),
    heard: told => { void deps.rpc.call('moonwalk.heard', told).catch(() => {}); }, // only for the log
    changed: draw,
    // closed meanwhile, but the answer was asked for
    ended: (turn, mine) => { if (mine && !win && turn.kind !== 'stopped') open({ focus: false, listen: false }); },
    asks: () => { if (!win) open({ focus: false, listen: false }); }, // closed meanwhile, and the job waits for them
    over: () => win?.destroy(),
    later: (then, ms) => { setTimeout(then, ms).unref?.(); },
    now: Date.now,
  });
  const take = (state: MoonwalkState) => { if (!disposed) talk.state(state); };

  async function act(request: Request) {
    if (request.method !== 'POST' || request.url !== URL + 'act') return new Response(null, { status: 404 });
    try {
      const text = await request.text();
      if (text.length > 8_000_000) throw Error('That recording was too long.');
      const action = JSON.parse(text);
      const job = talk.view().job;
      if (action.act === 'close') win?.destroy();
      else if (action.act === 'size' && typeof action.height === 'number') resize(action.height);
      else if (action.act === 'fresh') talk.fresh();
      else if (action.act === 'stop') talk.stop();
      else if (action.act === 'listen') heard(action.on === true && !!win);
      else if (action.act === 'words' && typeof action.text === 'string') talk.words(action.text, action.how ?? { way: 'typed' });
      else if (action.act === 'partly' && typeof action.words === 'string') {
        // They still speak: a program they surely ask for opens already, and a step of the running job that can't be undone waits.
        if (!win) return Response.json({});
        if (!talk.running()) void deps.rpc.call('moonwalk.warm', { pc: true, words: action.words }).catch(() => {});
        await deps.rpc.call('moonwalk.warm', { pc: true, words: action.words, ends: true });
      } else if (action.act === 'choose') deps.choose();
      else if (action.act === 'show' && job?.tab && action.id === job.id) { deps.show(job.tab); win?.destroy(); }
      else if (action.act === 'hear' && typeof action.wav === 'string') {
        // They pause and may be done: the job's first look runs beside the reading of their words.
        if (action.live === true && !talk.running()) void deps.rpc.call('moonwalk.warm', { pc: true, look: true }).catch(() => {});
        return Response.json(await deps.hear(action.wav, { before: String(action.before ?? ''), live: action.live === true }));
      } else if (action.act === 'line' && action.step) return Response.json(await deps.rpc.call('voice.line', action.step, 10_000));
      else throw Error('This job has changed.');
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

  function open({ focus = true, listen: hears = true } = {}) {
    if (disposed) return;
    // While they still speak, the model's program starts. A running job has its own, and the panel hears words for that one.
    if (hears && !talk.running()) void deps.rpc.call('moonwalk.warm', { pc: true }).catch(() => {}); // the job says what is wrong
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
      panel.on('closed', () => {
        if (win !== panel) return;
        win = undefined; toListen = false; heard(false);
        if (!talk.running()) void deps.rpc.call('moonwalk.warm', { pc: true, words: '' }).catch(() => {}); // what they had begun to say opens nothing any more
      });
      panel.on('moved', () => dropped(panel));
      pictures = 0;
      protect();
      panel.setAlwaysOnTop(true, 'pop-up-menu');
      panel.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
      panel.webContents.on('will-navigate', event => event.preventDefault());
      panel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      panel.webContents.on('render-process-gone', () => panel.destroy());
      panel.webContents.on('did-finish-load', () => { draw(); if (toListen) { toListen = false; run('window.listen(true)'); } });
      toListen = hears;
      void panel.loadURL(URL).catch(() => { if (!panel.isDestroyed()) panel.destroy(); });
    } else if (hears) listen();
    if (focus) {
      win.show(); win.focus();
      void deps.rpc.call('moonwalk.state').then(take, () => deps.log('Moonwalk state not available.'));
    } else win.showInactive();
  }

  /** The shortcut opens the panel and it listens, also for the answer to a question of its job; pressed again, the same keys
   *  stop its job from any program, or put the panel away. */
  function pressed(): void {
    if (win && !listening && talk.running() && talk.view().job?.ask) open();
    else if (win && talk.running()) { run('window.halt()'); talk.stop(); }
    else if (win && listening) win.destroy();
    else open();
  }

  const off = deps.follow(take);
  let keyed = false;
  try { keyed = electron.globalShortcut.register(MOON_KEYS, pressed); } catch { deps.log('Moonwalk shortcut not available.'); }
  return {
    keyed, open,
    /** Its place on the screen while it is open. */
    bounds: () => win && !win.isDestroyed() ? win.getBounds() : undefined,
    /** Before (true) and after (false) a picture Moonwalk takes of the screen: the panel is not in it. */
    async aside(on: boolean): Promise<void> {
      pictures = Math.max(0, pictures + (on ? 1 : -1));
      protect();
      if (on && win) await new Promise(done => setTimeout(done, REDRAW_MS));
    },
    // Only the PC wake word needs a new window. A tab or phone already has its own controls.
    spoken(state: MoonwalkState) {
      if (disposed) return;
      talk.state(state, true);
      const job = talk.view().job;
      if (job && state.jobs.some(one => one.id === job.id)) open({ focus: false });
    },
    /** Its microphone is open: nothing else on this PC listens then. */
    hearing: () => listening,
    close() {
      disposed = true;
      off();
      if (keyed) electron.globalShortcut.unregister(MOON_KEYS);
      win?.destroy();
      session?.protocol.unhandle('wf-file');
    },
  };
}
