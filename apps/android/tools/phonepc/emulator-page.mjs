// What emulator-phone.mjs reaches the emulator with: adb, the pipe the meeting server goes through, and Autark's page in the app's
// WebView over its DevTools. Owns: these three. Never: what a person does with them (emulator-phone.mjs).

import { execFile } from 'node:child_process';
import net from 'node:net';
import { clip, sleep } from './stand-in.mjs';

export const APP = 'com.teydralab.autark.android.phonepc';

/** The proofs look and act as root, and adbd is root itself until one gives that up (EmulatorPhone.unroot): from then on a line goes
 *  through `su`, which the google_apis images have. `asShell` leaves the line to whoever adbd is then: the user shell. */
export const root = { su: false };
export const asRoot = (args) => (root.su && ['shell', 'exec-out'].includes(args[0]) ? [args[0], `su 0 sh -c ${quoted(args.slice(1).join(' '))}`] : args);

export const run = (args, ms = 120_000, { asShell = false } = {}) => new Promise((resolve, reject) => {
  execFile('adb', asShell ? args : asRoot(args), { timeout: ms, maxBuffer: 64 << 20, encoding: 'buffer' }, (error, stdout, stderr) => {
    // never the whole line: a code can stand in it
    if (error) reject(new Error(`adb ${args.slice(0, 2).join(' ').slice(0, 60)}: ${clip(String(stderr) || String(stdout) || (error.killed ? `no end within ${ms / 1000} s` : `exit ${error.code}`), 400)}`)); else resolve(stdout);
  });
});
export const adb = async (...args) => String(await run(args)).trim();
export const shell = (line, ms) => run(['shell', line], ms).then((out) => String(out).replaceAll('\r', '').trim());
/** The same for a look where finding nothing is an answer (grep and pidof end with 1 then). */
export const look = (line, ms) => shell(`${line}; true`, ms);
/** Width and height as the apps see them; a size set over the screen's own stands last. */
export const screenSize = async () => [...(await shell('wm size')).matchAll(/(\d+)x(\d+)/g)].at(-1).slice(1).map(Number);
export const quoted = (text) => `'${String(text).replaceAll("'", "'\\''")}'`;

/** The meeting server's way to the phone; `cut` drops every connection and takes no new one. */
export class Cable {
  constructor(to) {
    this.sockets = new Set(); this.off = false;
    this.server = net.createServer((near) => {
      if (this.off) { near.destroy(); return; }
      const far = net.connect(to, '127.0.0.1');
      for (const [one, other] of [[near, far], [far, near]]) {
        this.sockets.add(one); one.on('error', () => other.destroy()); one.on('close', () => { this.sockets.delete(one); other.destroy(); }); one.pipe(other);
      }
    });
  }
  async listen() { await new Promise((resolve) => this.server.listen(0, '127.0.0.1', resolve)); return this.server.address().port; }
  cut(off) { this.off = off; if (off) for (const socket of this.sockets) socket.destroy(); }
  close() { this.cut(true); this.server.close(); }
}

/** How long the page may take for one answer: as long as adb. A page that is not on the screen draws no frame, and a touch is only answered
 *  with one: the home screen lay over the app, and the proof stood still for an hour (24.12.2026, screen). */
const ANSWERS = 120_000;

/** Autark's page in the app's WebView. */
export class Page {
  static async open(until) {
    const pid = await until(() => shell(`pidof ${APP}`), (text) => /^\d+$/.test(text), 'the app’s process', 30_000);
    const port = await adb('forward', 'tcp:0', `localabstract:webview_devtools_remote_${pid}`);
    const there = async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((entry) => entry.type === 'page' && /^http/.test(entry.url));
    const target = await until(there, (found) => Boolean(found?.webSocketDebuggerUrl), 'the page in the WebView', 60_000);
    const page = new Page();
    page.there = there; // whether the app has any page open, also after this one has ended
    page.waiting = new Map(); page.next = 1; page.errors = [];
    page.socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      const no = () => { page.socket.close(); reject(new Error('the page’s DevTools did not open')); }, late = setTimeout(no, ANSWERS);
      page.socket.onopen = () => { clearTimeout(late); resolve(); }; page.socket.onerror = () => { clearTimeout(late); no(); };
    });
    page.socket.onmessage = ({ data }) => {
      const message = JSON.parse(data), waits = page.waiting.get(message.id);
      if (message.method === 'Runtime.exceptionThrown') page.errors.push(clip(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text, 300));
      if (waits) { page.waiting.delete(message.id); if (message.error) waits.reject(new Error(message.error.message)); else waits.resolve(message.result); }
    };
    page.socket.onclose = () => { for (const waits of page.waiting.values()) waits.reject(new Error('the page is gone')); page.waiting.clear(); };
    await page.ask('Runtime.enable');
    return page;
  }
  ask(method, params = {}) {
    if (this.socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error('the page is gone'));
    const id = this.next++;
    return new Promise((resolve, reject) => {
      const late = setTimeout(() => { this.waiting.delete(id); reject(new Error(`the page gave no answer to ${method} within ${ANSWERS / 1000} s; is the app in front?`)); }, ANSWERS);
      const ends = (by) => (value) => { clearTimeout(late); by(value); };
      this.waiting.set(id, { resolve: ends(resolve), reject: ends(reject) });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const { result, exceptionDetails } = await this.ask('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(clip(exceptionDetails.exception?.description ?? exceptionDetails.text, 300));
    return result.value;
  }
  text() { return this.eval('document.body.innerText'); }
  /** To that place of the page, once it has loaded. Android's WebView calls a page finished at a change of its hash too, however little of it is
   *  there (AwWebContentsObserver); the app hands the page its port then, nobody listens yet, and the page never hears of the PC (28.12.2026). */
  go(hash) { return this.eval(`new Promise((loaded) => { if (document.readyState === 'complete') loaded(); else addEventListener('load', () => loaded(), { once: true }); }).then(() => { location.hash = ${JSON.stringify(hash)}; })`); }
  /** Where that button, switch or menu item is on the screen and whether a finger would hit it. */
  find(role, name) { return this.spot(role === 'button' ? 'button:not([role])' : `[role="${role}"]`, name); }
  /** The same for anything a selector names; without a name the first one that is drawn. */
  spot(selector, name) {
    return this.eval(`(() => {
      const named = (el) => ${name === undefined ? 'true' : `(el.getAttribute('aria-label') || el.textContent).trim() === ${JSON.stringify(name)}`};
      const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((one) => named(one) && one.getClientRects().length && !one.disabled);
      if (!el) return null;
      const at = () => { const box = el.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2; return { x, y, hit: el.contains(document.elementFromPoint(x, y)) }; };
      const seen = el.getBoundingClientRect();
      // Covered counts too: a card's fixed foot reaches higher than any margin named here (87 px on 27.12.2026), and a person scrolls then.
      if (seen.top < 80 || seen.bottom > innerHeight - 80 || !at().hit) el.scrollIntoView({ block: 'center' });
      window.aimedAt = el;
      return { ...at(), checked: el.getAttribute('aria-checked') };
    })()`);
  }
  /** Down and up go out together: each is let through by the page's next frame, so one after the other the finger rested 752 ms on Send
   *  on a slow emulator and opened its long-press menu (23.12.2026). */
  async tap(x, y) {
    await Promise.all([
      this.ask('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }),
      this.ask('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }),
    ]);
  }
  /** Taps what `spot` found last. Gives how many pixels it had moved away when the tap missed it (the keyboard slides in, the page
   *  gets shorter), else 0: also for a tap that came and did nothing, which is a fault of the app and not of the finger. A tap that gave
   *  no click anywhere never came: at least 1, also when the keyboard slid out again and the button stands where it stood, or the page has
   *  drawn itself anew and the button is another element (28.12.2026: frames of 1 s, the tap on plus was lost and counted as done). */
  async tapAimed({ x, y }) {
    await this.eval(`void (() => { const came = window.tapCame = { on: null }; addEventListener('click', (event) => { came.on = event.composedPath().includes(window.aimedAt); }, { capture: true, once: true }); })()`);
    await this.tap(x, y);
    for (let look = 0; look < 15; look += 1) {
      const on = await this.eval('window.tapCame ? window.tapCame.on : true'); // no tapCame: the tap led to another page
      if (on === true) return 0;
      if (on === false) break;
      await sleep(200);
    }
    return this.eval(`(() => {
      const el = window.aimedAt, lost = window.tapCame?.on === null ? 1 : 0;
      if (!el?.isConnected || !el.getClientRects().length) return lost;
      const box = el.getBoundingClientRect(), far = Math.hypot(box.left + box.width / 2 - ${x}, box.top + box.height / 2 - ${y});
      return far > 2 ? Math.round(far) : lost;
    })()`);
  }
  /** Into the field that has the focus, in place of what stands there, as a keyboard's word comes; gives what the field holds then. */
  async type(text) {
    await this.eval('void document.activeElement?.select?.()');
    await this.ask('Input.insertText', { text });
    return this.eval('document.activeElement?.value ?? null');
  }
  close() { this.socket.close(); }
  /** Once the app has closed this page: DevTools offers it until then and ends its socket with it. */
  ended(ms = 60_000) {
    return new Promise((resolve, reject) => {
      if (this.socket.readyState === WebSocket.CLOSED) { resolve(); return; }
      const late = setTimeout(() => reject(new Error(`the page did not end within ${ms / 1000} s`)), ms);
      this.socket.addEventListener('close', () => { clearTimeout(late); resolve(); }, { once: true });
    });
  }
}
