// A call's seat in the PC's own Chrome or Edge (2.1.2027): Google Meet lets nobody in who is not signed in, and Google's
// sign-in takes no app's built-in window, only a real browser. So this seat is that browser, with a lasting profile of its own
// (never the person's), steered over its pipe: no port another program could reach. It says what it is; nothing is disguised.
// Two lives of one profile: steered and unseen for the meeting, or plain and on the screen for a step only the person can do
// (Google takes a sign-in only from a browser nobody steers). Never both: a profile belongs to one running browser.
// Owns: that process, its one page and its end, also when it grows too big. Never: reads or presses anything by itself
// (meeting-window.ts does), types into a sign-in, or touches the person's own browser profile.

import type { Readable, Writable } from 'node:stream';
import { WorkforceError } from '../shared/errors.ts';
import { spawnDesktopApp, type ChildProcess } from '../host/child-process.ts';

export interface SeatBrowserInit {
  /** chrome.exe or msedge.exe, and the seat's own profile folder. */
  file: string;
  profile: string;
  /** Runs in each page before the service's own code (app/meeting-seat-page.js). */
  script: string;
  spawn?: typeof spawnDesktopApp;
}

interface Said { id?: number; method?: string; params?: Record<string, any>; result?: any; error?: { message: string }; sessionId?: string }

const START_MS = 20_000;
const END_MS = 4_000;
const gone = () => new WorkforceError('unavailable', 'The browser of this seat is closed.');
const STEERED = [
  '--remote-debugging-pipe', '--no-startup-window', '--lang=en-US', // the words of meeting-steps.ts
  '--headless=new', '--window-size=1280,860', '--mute-audio', '--autoplay-policy=no-user-gesture-required',
  '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
];
export const PLAIN = ['--no-first-run', '--no-default-browser-check', '--hide-crash-restore-bubble'];

/** One steered browser with one page. */
export class SeatBrowser {
  private readonly init: SeatBrowserInit;
  private child: ChildProcess | null = null;
  private page = '';
  private session = '';
  private at = '';
  private last = 0;
  private readonly asked = new Map<number, { done(value: any): void; fail(error: Error): void }>();
  /** Set once the browser has ended, by itself or through end(). */
  over = false;

  constructor(init: SeatBrowserInit) { this.init = init; }

  get pid(): number | undefined { return this.child?.pid; }
  /** The address of the page now. */
  url(): string { return this.at; }

  async open(url: string): Promise<void> {
    const { file, profile, script } = this.init;
    const child = this.child = (this.init.spawn ?? spawnDesktopApp)(file, [`--user-data-dir=${profile}`, ...PLAIN, ...STEERED], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    const ended = () => { this.over = true; for (const one of this.asked.values()) one.fail(gone()); this.asked.clear(); };
    child.once('exit', ended);
    child.once('error', ended);
    (child.stdio[3] as Writable).on('error', () => undefined); // the end says it
    this.listen(child.stdio[4] as Readable);
    const late = setTimeout(() => this.kill(), START_MS);
    try {
      this.page = (await this.send('Target.createTarget', { url: 'about:blank', newWindow: true, background: true }, '')).targetId;
      this.session = (await this.send('Target.attachToTarget', { targetId: this.page, flatten: true }, '')).sessionId;
      await this.send('Target.setDiscoverTargets', { discover: true }, '');
      await this.send('Browser.setDownloadBehavior', { behavior: 'deny' }, '');
      await this.send('Page.enable');
      await this.send('Page.addScriptToEvaluateOnNewDocument', { source: script });
      await this.load(url);
    } finally { clearTimeout(late); }
  }

  async load(url: string): Promise<void> {
    const { errorText } = await this.send('Page.navigate', { url });
    if (errorText) throw new WorkforceError('unavailable', errorText);
  }

  /** As if a person had clicked: sound and the camera need that. */
  async run<T>(code: string): Promise<T> {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true, userGesture: true });
    if (exceptionDetails) throw new WorkforceError('unavailable', String(exceptionDetails.exception?.description ?? exceptionDetails.text));
    return result.value as T;
  }

  /** The processes that are this browser, for the one who watches its size. */
  async processes(): Promise<number[]> {
    const { processInfo } = await this.send('SystemInfo.getProcessInfo', {}, '');
    return (processInfo as Array<{ id: number }>).map(({ id }) => id);
  }

  /** Its own way out first: only then is the profile (who is signed in) written in full. */
  async end(): Promise<void> {
    const child = this.child;
    if (!child || this.over) return;
    const ended = new Promise<void>((done) => { child.once('exit', () => done()); });
    void this.send('Browser.close', {}, '').catch(() => undefined);
    const late = setTimeout(() => this.kill(), END_MS);
    await ended;
    clearTimeout(late);
  }

  kill(): void { if (!this.over) this.child?.kill('SIGKILL'); }

  send(method: string, params: object = {}, sessionId = this.session): Promise<any> {
    if (this.over || !this.child) return Promise.reject(gone());
    const id = ++this.last;
    return new Promise((done, fail) => {
      this.asked.set(id, { done, fail });
      (this.child!.stdio[3] as Writable).write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
    });
  }

  private listen(from: Readable): void {
    let rest = '';
    from.setEncoding('utf8');
    from.on('data', (text: string) => {
      const parts = (rest + text).split('\0');
      rest = parts.pop()!;
      for (const part of parts) this.heard(JSON.parse(part) as Said);
    });
  }

  private heard({ id, method, params, result, error }: Said): void {
    if (id !== undefined) {
      const asked = this.asked.get(id);
      this.asked.delete(id);
      if (error) asked?.fail(new WorkforceError('unavailable', error.message));
      else asked?.done(result);
      return;
    }
    if (method === 'Page.frameNavigated' && !params!.frame.parentId) this.at = params!.frame.url;
    // "Leave this page?" is asked of nobody, and a page opens no second one.
    if (method === 'Page.javascriptDialogOpening') void this.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => undefined);
    if (method === 'Target.targetCreated' && params!.targetInfo.type === 'page' && params!.targetInfo.openerId) void this.send('Target.closeTarget', { targetId: params!.targetInfo.targetId }, '').catch(() => undefined);
    if ((method === 'Target.targetDestroyed' || method === 'Target.targetCrashed') && params!.targetId === this.page) this.kill();
  }
}
