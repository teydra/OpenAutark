// The hidden window that carries a whole call's sound to and from an outside meeting (19.12.2026): beside the seat's own
// window (meeting-window.ts), with a session in memory only. It runs one page of ours (ui/meeting/bridge-page.ts) and so
// keeps what the call's windows tell it – their addresses, the guests' line – out of the meeting service's page.
// Owns: that window, what it may reach (its own page; WebRTC alone goes out) and the two calls into it. Never: a real
// microphone or screen, a sound on this PC, or imports electron values (desktop.ts injects them).

import type { BrowserWindow } from 'electron';
import { WorkforceError } from '../shared/errors.ts';
import type { BridgePage, BridgePeople, BridgeTold } from '../shared/model/outside-meeting.ts';
import type { ElectronAnalyzerDeps } from './media-analyzer-window.ts';

const ORIGIN = 'wf-file://meeting-bridge';
const HTML = '<!doctype html><html><head><meta charset="utf-8"><title>bridge</title></head><body><script src="/page.js"></script></body></html>';
const CSP = "default-src 'none'; script-src 'self'; media-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
const PAGE_MS = 8_000;

export interface BridgeWindowDeps extends ElectronAnalyzerDeps {
  /** The page's script (scripts/build.mjs: app/meeting-bridge-page.js). */
  bridgeScript(): string;
}

export class BridgeWindow {
  private readonly window: BrowserWindow;
  private readonly ready: Promise<void>;

  constructor(deps: BridgeWindowDeps, id: string) {
    const session = deps.fromPartition(`meeting-bridge-${id}`, { cache: false });
    session.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
    session.setPermissionCheckHandler((_contents, permission) => permission === 'media'); // WebRTC names this PC's address only then: the same network works without a server
    session.setDevicePermissionHandler(() => false);
    session.webRequest.onBeforeRequest(({ url }, answer) => answer({ cancel: !url.startsWith(`${ORIGIN}/`) }));
    session.protocol.handle('wf-file', ({ url }) => (url === `${ORIGIN}/page.js`
      ? new Response(deps.bridgeScript(), { headers: { 'Content-Type': 'text/javascript; charset=utf-8' } })
      : new Response(HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': CSP } })));
    this.window = new deps.BrowserWindow({
      width: 160, height: 90, show: false, frame: false, skipTaskbar: true, focusable: false,
      webPreferences: {
        session, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, webviewTag: false, backgroundThrottling: false,
        spellcheck: false, safeDialogs: true, navigateOnDragDrop: false, autoplayPolicy: 'no-user-gesture-required',
      },
    });
    const contents = this.window.webContents;
    contents.setAudioMuted(true); // the call's windows play it, this one never
    contents.on('will-navigate', (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('render-process-gone', () => this.destroy());
    this.ready = this.window.loadURL(`${ORIGIN}/`);
    this.ready.catch(() => undefined); // each call says it
  }

  exchange(people: BridgePeople): Promise<BridgeTold> { return this.page('exchange', people); }
  answer(sdp: string): Promise<string> { return this.page('answer', sdp); }
  destroy(): void { if (!this.window.isDestroyed()) this.window.destroy(); }

  private async page<T>(call: keyof BridgePage, arg: unknown): Promise<T> {
    await this.ready;
    if (this.window.isDestroyed()) throw new WorkforceError('unavailable', 'The window that carries the sound is gone.');
    let late: ReturnType<typeof setTimeout>;
    return Promise.race([
      this.window.webContents.executeJavaScript(`window.autarkBridge.${call}(${JSON.stringify(arg)})`, true) as Promise<T>,
      new Promise<never>((_done, fail) => { late = setTimeout(() => fail(new WorkforceError('unavailable', 'The window that carries the sound does not answer.')), PAGE_MS); }),
    ]).finally(() => clearTimeout(late));
  }
}
