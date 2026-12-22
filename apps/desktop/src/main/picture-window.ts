// The hidden window behind an agent's picture in a call (22.12.2026, owner: "in every call the agent is there with a picture it
// fills itself"): it captures the one screen, window or area the runtime named, or plays the one file, and its page
// (ui/meeting/picture-page.ts) sends that to the call's devices. While an agent shows only its look there is no such window.
// Owns: these windows, what they may reach (their page, the one shown file; WebRTC alone goes out) and the short moment in
// which the page may capture – exactly the chosen source. Never: a camera or microphone, a sound on this PC, whether an agent
// may show something (the tool's permission), or imports electron values (desktop.ts injects them).

import type { ReadStream } from 'node:fs';
import type { BrowserWindow, DesktopCapturerSource } from 'electron';
import { WorkforceError } from '../shared/errors.ts';
import type { PictureAsk, PictureCrop, PictureNews, PicturePage, PictureSource, PictureTell } from '../shared/model/call-picture.ts';
import { NEWS_MS } from '../shared/model/call-picture.ts';
import { pickSource, type CaptureSourceDeps } from './capture-source.ts';
import { body, fileSize, status, streamBlob } from './hidden-jobs.ts';
import type { ElectronAnalyzerDeps } from './media-analyzer-window.ts';

const ORIGIN = 'wf-file://call-picture';
const HTML = '<!doctype html><html><head><meta charset="utf-8"><title>picture</title></head><body><script src="/page.js"></script></body></html>';
const CSP = "default-src 'none'; script-src 'self'; img-src 'self'; media-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
const PAGE_MS = 10_000;
/** Each picture is a window of its own that sends to every device: more at once would slow this PC down for everyone. */
const MOST = 4;
/** The runtime asks for news again as soon as it was answered; a window nobody asks any more closes by itself (a runtime that exits ends them at once: call-windows.ts). */
export const FORGOTTEN_MS = 10_000;

export interface PictureWindowDeps extends ElectronAnalyzerDeps, CaptureSourceDeps {
  /** The page's script (scripts/build.mjs: app/call-picture-page.js). */
  pictureScript(): string;
}

export class PictureWindows {
  private readonly deps: PictureWindowDeps;
  private readonly open = new Map<string, PictureWindow>();

  constructor(deps: PictureWindowDeps) { this.deps = deps; }

  async ask(ask: PictureAsk): Promise<PictureTell> {
    if (!/^[\w-]{1,100}$/.test(ask.id)) throw new WorkforceError('bad_request', 'This picture has no valid id.');
    const own = this.open.get(ask.id);
    if (ask.do === 'close') { own?.destroy(); return {}; }
    if (ask.do === 'show') return await this.show(ask.id, own, ask.source);
    if (!own) return { over: 'closed' };
    own.asked();
    if (ask.do === 'news') return await own.news();
    await own.page('meet', ask.people);
    return {};
  }

  /** Ends every picture; a later ask opens a new window. */
  dispose(): void { for (const window of [...this.open.values()]) window.destroy(); }

  private async show(id: string, own: PictureWindow | undefined, source: PictureSource): Promise<PictureTell> {
    // found before a window opens: a wrong title costs nothing, and what is shown stays
    const picked = 'choice' in source ? await pickSource(this.deps, source.choice) : null;
    const size = 'file' in source ? await fileSize(source.file) : 0;
    if (size === null) throw new WorkforceError('not_found', 'This file is not there any more.');
    if (!own && this.open.size >= MOST) throw new WorkforceError('unavailable', `${MOST} pictures are shown in calls from this PC already; one has to end first.`);
    const window = own ?? new PictureWindow(this.deps, id, () => { if (this.open.get(id) === window) this.open.delete(id); });
    this.open.set(id, window);
    window.asked();
    try {
      const { width, height } = await window.next(() => picked ? window.capture(picked) : window.play(source as Extract<PictureSource, { file: string }>, size));
      return { shown: `${picked?.shown ?? (source as { name: string }).name} (${width}×${height})` };
    } catch (error) {
      if (!own) window.destroy();
      throw error;
    }
  }
}

class PictureWindow {
  private readonly window: BrowserWindow;
  private readonly ready: Promise<void>;
  private readonly gone: Promise<void>;
  private armed: DesktopCapturerSource | null = null;
  private file: { url: string; file: string; size: number; mime: string; streams: Set<ReadStream> } | null = null;
  private files = 0;
  private turn: Promise<unknown> = Promise.resolve();
  private forgotten?: ReturnType<typeof setTimeout>;

  constructor(deps: PictureWindowDeps, id: string, closed: () => void) {
    const session = deps.fromPartition(`call-picture-${id}`, { cache: false });
    this.window = new deps.BrowserWindow({
      width: 160, height: 90, show: false, frame: false, skipTaskbar: true, focusable: false,
      webPreferences: {
        session, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, webviewTag: false, backgroundThrottling: false,
        spellcheck: false, safeDialogs: true, navigateOnDragDrop: false, autoplayPolicy: 'no-user-gesture-required',
      },
    });
    const contents = this.window.webContents;
    session.setPermissionRequestHandler((_contents, permission, answer, details) => answer(details.isMainFrame && this.armed !== null && String(permission) === 'display-capture'));
    session.setPermissionCheckHandler((_contents, permission) => permission === 'media'); // WebRTC names this PC's address only then: the same network works without a server
    session.setDevicePermissionHandler(() => false);
    session.setDisplayMediaRequestHandler((request, answer) => answer(this.armed && request.frame === contents.mainFrame ? { video: this.armed } : {}));
    session.webRequest.onBeforeRequest(({ url }, answer) => answer({ cancel: !url.startsWith(`${ORIGIN}/`) }));
    session.protocol.handle('wf-file', (request) => {
      if (request.url === `${ORIGIN}/page.js`) return body(deps.pictureScript(), 'text/javascript; charset=utf-8');
      if (request.url === `${ORIGIN}/`) return body(HTML, 'text/html; charset=utf-8', { 'Content-Security-Policy': CSP });
      return this.file && request.url === this.file.url ? streamBlob(this.file, request) : status(404);
    });
    contents.setAudioMuted(true); // the call's windows play it, this one never
    contents.on('will-navigate', (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('render-process-gone', () => this.destroy());
    this.gone = new Promise((done) => { this.window.once('closed', () => { clearTimeout(this.forgotten); this.put(null); closed(); done(); }); });
    this.ready = this.window.loadURL(`${ORIGIN}/`);
    this.ready.catch(() => undefined); // each call says it
  }

  asked(): void {
    clearTimeout(this.forgotten);
    this.forgotten = setTimeout(() => this.destroy(), FORGOTTEN_MS + NEWS_MS);
    this.forgotten.unref?.();
  }

  /** One source after the other, in the order they were asked for: what may be captured is armed for one alone. */
  next<T>(show: () => Promise<T>): Promise<T> {
    const turn = this.turn.then(show);
    this.turn = turn.catch(() => undefined);
    return turn;
  }

  async capture({ source, crop, shown }: { source: DesktopCapturerSource; crop: PictureCrop | null; shown: string }): Promise<{ width: number; height: number }> {
    this.armed = source;
    try {
      const size = await this.page('show', { shown, crop });
      this.put(null);
      return size;
    } finally { this.armed = null; }
  }

  async play({ file, mime, name, loop = false }: { file: string; mime: string; name: string; loop?: boolean }, size: number): Promise<{ width: number; height: number }> {
    const last = this.file;
    const next = { url: `${ORIGIN}/file-${++this.files}`, file, size, mime, streams: new Set<ReadStream>() };
    this.file = next;
    try {
      const shown = await this.page('show', { shown: name, file: { url: next.url, video: mime.startsWith('video/'), loop }, crop: null });
      drop(last);
      return shown;
    } catch (error) {
      if (this.file === next) { this.file = last; drop(next); }
      throw error;
    }
  }

  /** What the page has to tell; a window that is gone tells just that. */
  async news(): Promise<PictureNews> {
    const over: PictureNews = { sends: [], linked: [], over: 'closed' };
    if (this.window.isDestroyed()) return over;
    return await Promise.race([this.page('news', undefined, NEWS_MS + PAGE_MS), this.gone.then(() => over)]);
  }

  destroy(): void { if (!this.window.isDestroyed()) this.window.destroy(); }

  /** Calls the page (as if a person had clicked: a capture needs that). */
  async page<C extends keyof PicturePage>(call: C, arg?: Parameters<PicturePage[C]>[0], ms = PAGE_MS): Promise<Awaited<ReturnType<PicturePage[C]>>> {
    await this.ready;
    if (this.window.isDestroyed()) throw new WorkforceError('unavailable', 'The window that shows the picture is gone.');
    const code = `(async () => { try { return { value: await window.autarkPicture.${call}(${arg === undefined ? '' : JSON.stringify(arg)}) }; } catch (error) { return { error: String(error?.message ?? error) }; } })()`;
    let late: ReturnType<typeof setTimeout>;
    const done = await Promise.race([
      this.window.webContents.executeJavaScript(code, true) as Promise<{ value: Awaited<ReturnType<PicturePage[C]>> } | { error: string }>,
      new Promise<never>((_done, fail) => { late = setTimeout(() => fail(new WorkforceError('unavailable', 'The window that shows the picture does not answer.')), ms); }),
    ]).finally(() => clearTimeout(late));
    if ('error' in done) throw new WorkforceError('unavailable', `This could not be shown: ${done.error}`);
    return done.value;
  }

  private put(file: PictureWindow['file']): void { drop(this.file); this.file = file; }
}

/** A file no longer shown is no longer read. */
function drop(file: PictureWindow['file']): void { for (const stream of file?.streams ?? []) stream.destroy(); }
