// Owns: a message box shown as a page in an ordinary window, and the start-error notices that use it. Never a native box.
// Why: the real-Mac check of 09.12.2026 – any native NSAlert (app-modal or a sheet) makes AppKit answer the quit Apple
// Event (Dock › Quit, osascript, logout) with "cancelled" without asking the app, so 'before-quit' never comes. An
// ordinary window lets every quit reach the app. So no code in src/main may call dialog.showMessageBox or showErrorBox
// for a box that can show while the app is up (test/unit/main/box-in-window.test.ts guards all of src/main; only the
// Windows-only broker-consent.ts keeps its native box). The Electron window itself: box-window.ts.

/** One box: what Electron's message box takes, as plain text. The button at `defaultId` is on the right; Escape picks `cancelId`. */
export interface BoxSpec {
  message: string;
  detail: string;
  buttons: readonly string[];
  defaultId: number;
  cancelId: number;
  /** Buttons that stay out of the page (their index answers as cancelId). */
  hide?: readonly number[];
  /** A choice between equals (accounts): the buttons one under the other in their order, none in colour. */
  stacked?: true;
}

/** One OK button: a notice. */
export const noticeBox = (message: string, detail: string): BoxSpec =>
  ({ message, detail, buttons: ['OK'], defaultId: 0, cancelId: 0 });

/** Where the page's buttons navigate; the window stops the navigation and reads the button's index from the path. */
export const PICK_URL = 'https://autark.invalid/pick/';

export const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The page for a box. `actions` replaces the buttons (the waiting guide has none). */
export function boxPage(message: string, detail: string, actions = ''): string {
  const paragraphs = detail.split('\n\n').map(line => `<p>${escapeHtml(line)}</p>`).join('');
  return '<!doctype html><html><head><meta charset="utf-8"><title>Autark</title><style>'
    + ':root{color-scheme:light dark}body{font:13px -apple-system,system-ui,sans-serif;margin:0;padding:20px 24px;line-height:1.4;background:Canvas;color:CanvasText;overflow-wrap:anywhere}'
    + 'h1{font-size:15px;margin:0 0 6px}p{margin:0 0 10px}.buttons{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}'
    + 'button{font:inherit;padding:4px 14px;border-radius:6px}button.main{background:#0a64d8;color:#fff;border:1px solid #0a64d8}'
    + '.stacked{flex-direction:column}.stacked button{padding:7px 14px;text-align:left}'
    + `</style></head><body><h1>${escapeHtml(message)}</h1>${paragraphs}${actions}</body></html>`;
}

/** The page of a box with its buttons: the default one last (right) unless stacked, Enter picks it, Escape picks cancelId. */
export function specPage(box: BoxSpec): string {
  const shown = box.buttons.map((_, index) => index).filter(index => !box.hide?.includes(index))
    .sort((a, b) => (box.stacked ? 0 : Number(a === box.defaultId) - Number(b === box.defaultId)));
  const button = (index: number) =>
    `<button${index === box.defaultId ? `${box.stacked ? '' : ' class="main"'} autofocus` : ''} onclick="location.href='${PICK_URL}${index}'">${escapeHtml(box.buttons[index]!)}</button>`;
  return boxPage(box.message, box.detail,
    `<div class="buttons${box.stacked ? ' stacked' : ''}">${shown.map(button).join('')}</div>`
    + `<script>addEventListener('keydown',e=>{if(e.key==='Escape')location.href='${PICK_URL}${box.cancelId}'})</script>`);
}

/** A window height for the box's text and stacked buttons (content size; only a long list of those scrolls). */
export function boxHeight(box: BoxSpec): number {
  const lines = box.detail.split('\n\n').reduce((sum, paragraph) => sum + Math.ceil(paragraph.length / 62), 0);
  const list = box.stacked ? 42 * (box.buttons.length - 1) : 0;
  return Math.min(520, 120 + 19 * lines + 10 * box.detail.split('\n\n').length + list);
}

/** The part of an Electron BrowserWindow the page needs (tests pass a fake). */
export interface BoxWindow {
  loadURL(url: string): Promise<void>;
  once(event: 'ready-to-show', listener: () => void): void;
  on(event: 'closed', listener: () => void): void;
  show(): void;
  close(): void;
  isDestroyed(): boolean;
  webContents: { on(event: 'will-navigate', listener: (event: { preventDefault(): void }, url: string) => void): void };
}

/** Shows the box in the window; the index of the button clicked – closing the window counts as cancelId. Once answered
 *  the window closes: in a running app nothing else would (the start-error paths end the process, a notice does not). */
export function askInWindow(window: BoxWindow, box: BoxSpec): Promise<number> {
  return new Promise(resolve => {
    const answer = (index: number) => {
      resolve(index);
      if (!window.isDestroyed()) window.close();
    };
    window.webContents.on('will-navigate', (event, url) => {
      event.preventDefault(); // the page never leaves; any other address is no answer
      if (!url.startsWith(PICK_URL)) return;
      const index = Number(url.slice(PICK_URL.length));
      answer(Number.isInteger(index) && index >= 0 && index < box.buttons.length && !box.hide?.includes(index) ? index : box.cancelId);
    });
    window.on('closed', () => resolve(box.cancelId));
    window.once('ready-to-show', () => window.show()); // no empty white window before the page is drawn
    window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(specPage(box))).catch(() => answer(box.cancelId));
  });
}

/** What the notices need from Electron (main/index.ts passes app and its windows; tests pass fakes). */
export interface NoticeStart {
  whenReady(): Promise<unknown>;
  /** Shows the box in a new window; the index of the button clicked. */
  ask(box: BoxSpec): Promise<number>;
  exit(code: number): void;
  /** A quit from the menu, the Dock or another app (Electron's 'before-quit'). */
  onQuit(listener: () => void): void;
}

/** A notice after the app started: shown once the app is ready; it never keeps a quit from ending the app. */
export async function tellInWindow(start: Pick<NoticeStart, 'whenReady' | 'ask'>, message: string, detail: string): Promise<void> {
  try {
    await start.whenReady();
    await start.ask(noticeBox(message, detail));
  } catch { /* a notice that cannot show must not fail the start that already worked */ }
}

/** The start failed: say so in a window, then the process ends – by the button, closing the window or any quit. */
export async function failStart(start: NoticeStart, message: string, detail: string): Promise<void> {
  let ended = false;
  const end = () => { if (!ended) { ended = true; start.exit(1); } };
  start.onQuit(end); // exit, not quit: a Dock quit while the box shows must end the process at once
  try {
    await start.whenReady(); // a window needs a ready app
    await start.ask(noticeBox(message, detail));
  } catch { /* no window possible: the process still ends */ }
  end();
}
