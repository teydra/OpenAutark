// One side of the pairing proof: a process inside that side's network namespace and desktop session. It launches the
// packaged app (or the headless runtime) and does what run.mjs asks for, one JSON line each way; its answers start
// with `@@`, so that whatever else is printed cannot pass for one.
// Owns: its app and headless processes. Never: knows a story or a selector; prints what it typed or read.

import { spawn } from 'node:child_process';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import jsQR from 'jsqr';
import { _electron as electron } from 'playwright';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from '../ui/lib/runtime-info.mjs';
import { scrub } from './sides.mjs';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const shots = process.env.PROOF_SHOTS;
const executablePath = process.env.PROOF_APP;
let app, page, profile, rpc, headless;

const at = (selector) => page.locator(selector).first();

// Of a log line only these messages and fields are taken, and no address, id or number in them: the run's log is public.
const WAY_LINES = /^(peer direct try|direct rtc|peer dialed|peer connected|peer link (closed|moved)|server-used|no way over the public relays|heard on the public relays|no relay to be found)/;
const WAY_FIELDS = ['result', 'outcome', 'way', 'tried', 'reason', 'code', 'retry', 'cause', 'from', 'to', 'local', 'remote', 'error'];
const clean = (value) => scrub((typeof value === 'string' ? value : JSON.stringify(value))
  .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, 'an-address')
  .replace(/(?:[0-9a-f]{0,4}:){3,}[0-9a-f]{0,4}/gi, 'an-address')
  .replace(/[\w-]+\.local\b/g, 'a-local-name')).slice(0, 300);

async function runtimeLogs(dir, found = []) {
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory()) await runtimeLogs(path.join(dir, entry.name), found);
    else if (/^runtime(\.\d+)?\.log$/.test(entry.name)) found.push(path.join(dir, entry.name));
  }
  return found;
}

async function client() {
  if (!rpc) {
    const info = await runtimeInfo(profile);
    rpc = await connect(info.port, info.token, 'cli');
  }
  return rpc;
}

const ops = {
  async launch() {
    app = await electron.launch({ executablePath, args: [], env: process.env, timeout: 90_000 });
    page = await app.firstWindow({ timeout: 90_000 });
    page.setDefaultTimeout(20_000);
    profile = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'));
    await at('.shell, .repair-card, .first-run-view').waitFor({ timeout: 90_000 });
    await app.evaluate(({ BrowserWindow }) => { for (const win of BrowserWindow.getAllWindows()) if (win.isVisible()) win.setContentSize(1200, 860); });
    return { repair: await page.locator('.repair-card').count() > 0, packaged: await app.evaluate(({ app: electronApp }) => electronApp.isPackaged) };
  },

  /** The headless runtime with a join code, as on a PC with nobody at it. The code goes in by the environment only. */
  async headless({ join, dir }) {
    const args = [path.join(desktop, 'app', 'runtime-cli.mjs'), '--data', path.join(dir, 'data'), '--workspace', path.join(dir, 'workspace'),
      '--resources', path.join(desktop, 'resources'), '--ui', path.join(desktop, 'app', 'ui'), '--port', '0'];
    headless = spawn(process.execPath, args, { cwd: desktop, env: { ...process.env, AUTARK_JOIN: join }, stdio: ['ignore', 'pipe', 'ignore'] });
    const info = await new Promise((resolve, reject) => {
      let out = '';
      const timer = setTimeout(() => reject(new Error('the headless runtime did not start within 90 s')), 90_000);
      headless.stdout.on('data', (chunk) => {
        out += chunk;
        const line = out.split('\n').find((entry) => entry.trim().startsWith('{') && entry.trim().endsWith('}'));
        if (line) { clearTimeout(timer); resolve(JSON.parse(line)); }
      });
      headless.once('exit', (code) => { clearTimeout(timer); reject(new Error(`the headless runtime ended (${code})`)); });
    });
    rpc = await connect(info.port, info.token, 'cli');
    return {};
  },

  async visible({ selector, timeout }) {
    return at(selector).waitFor({ state: 'visible', timeout }).then(() => true, () => false);
  },
  async wait({ selector, timeout, state = 'visible' }) { await at(selector).waitFor({ state, timeout }); },
  async click({ selector, timeout }) { await at(selector).click({ timeout }); },
  /** Typed key by key, so that one field and a row of boxes are served alike. */
  async type({ selector, value }) {
    await at(selector).click();
    await page.keyboard.type(value);
  },
  /** The person's Ctrl+V into the field. */
  async paste({ selector }) { await at(selector).focus(); await page.keyboard.press('Control+V'); },
  async press({ key }) { await page.keyboard.press(key); },
  /** What a person reads there, with the label a screen reader would say. */
  async read({ selector }) {
    return at(selector).evaluate((element) => `${element.getAttribute('aria-label') ?? ''}\n${element.textContent ?? ''}`);
  },
  async shot({ name }) {
    if (!page) return false;
    await mkdir(shots, { recursive: true });
    await page.screenshot({ path: path.join(shots, `${name}.png`), timeout: 30_000 });
    return true;
  },
  async rpc({ method, params }) { return (await client()).call(method, params); },

  /** The text of the QR code that an <img> shows, as a camera would read it. */
  async qrText({ selector }) {
    const image = await at(selector).evaluate(async (element) => {
      await element.decode();
      const size = 800;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, size, size);
      context.imageSmoothingEnabled = false;
      context.drawImage(element, 40, 40, size - 80, size - 80);
      return { size, data: Array.from(context.getImageData(0, 0, size, size).data) };
    });
    const found = jsQR(new Uint8ClampedArray(image.data), image.size, image.size);
    if (!found) throw new Error('the picture holds no readable QR code');
    return found.data;
  },

  async clipboard({ write }) {
    if (write === undefined) return app.evaluate(({ clipboard }) => clipboard.readText());
    await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), write);
    return '';
  },

  /** How often each of `words` stands in a file of the built app. */
  async built({ file, words }) {
    const text = await readFile(path.join(desktop, file), 'utf8');
    return words.filter((word) => text.includes(word)).length;
  },

  /** The lines of the app's own runtime logs on this side that say which way a link went, or why there was none. */
  async ways() {
    const files = await runtimeLogs(path.dirname(process.env.HOME));
    const lines = [];
    for (const file of files) {
      for (const text of (await readFile(file, 'utf8')).split('\n')) {
        try { lines.push(JSON.parse(text)); } catch { /* an empty or cut line */ }
      }
    }
    lines.sort((a, b) => String(a.t).localeCompare(String(b.t)));
    const seen = new Map();
    for (const { t, msg, data } of lines) {
      if (!WAY_LINES.test(msg)) continue;
      const fields = WAY_FIELDS.filter((key) => data?.[key] !== undefined && !(key === 'remote' && msg === 'peer connected'));
      const what = [msg, ...fields.map((key) => `${key}=${clean(data[key])}`)].join(' ');
      const entry = seen.get(what);
      if (entry) entry.times += 1;
      else seen.set(what, { at: String(t).slice(11, 19), ms: data?.ms, times: 1 });
    }
    return { files: files.length, lines: [...seen].slice(0, 40).map(([what, { at, ms, times }]) => `${at} ${what}${ms === undefined ? '' : ` ms=${Number(ms)}`}${times > 1 ? ` (${times}×)` : ''}`) };
  },

  async quit() {
    rpc?.close();
    headless?.kill('SIGKILL');
    if (app) await Promise.race([app.close(), new Promise((resolve) => setTimeout(resolve, 10_000))]).catch(() => undefined);
    setTimeout(() => process.exit(0), 100);
  },
};

const say = (answer) => process.stdout.write(`\n@@${JSON.stringify(answer)}\n`);

// One after another, as a person does one thing at a time.
let queue = Promise.resolve();
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, op, args } = JSON.parse(line);
  queue = queue.then(async () => {
    try { say({ id, ok: true, result: await ops[op](args ?? {}) }); }
    catch (error) { say({ id, ok: false, error: String(error?.message ?? error) }); }
  });
}).on('close', () => { void ops.quit(); });
