// One side of the pairing proof: a process inside that side's network namespace and desktop session. It launches the
// packaged app (or the headless runtime) and does what run.mjs asks for, one JSON line each way; its answers start
// with `@@`, so that whatever else is printed cannot pass for one.
// A guest of a meeting has no app: there the page is a real browser's, and the same calls work on it.
// Owns: its app, headless and browser processes. Never: knows a story or a selector; prints what it typed or read.

import { spawn } from 'node:child_process';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import jsQR from 'jsqr';
import { chromium, _electron as electron } from 'playwright';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from '../ui/lib/runtime-info.mjs';
import { scrub } from './sides.mjs';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const shots = process.env.PROOF_SHOTS;
const executablePath = process.env.PROOF_APP;
let app, page, profile, rpc, headless, browser;
const sockets = new Map(); // host → how many the guest's page opened

// Chromium's own test camera and microphone: a moving picture and a beep.
const FAKE_MEDIA = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'];

/** In the page: keeps every peer connection it makes, so that `media` can ask them what arrived, and `tries` how each went. */
const watchPeers = () => {
  if (window.proofPeers) return;
  const Peer = window.RTCPeerConnection;
  window.proofPeers = [];
  window.RTCPeerConnection = class extends Peer {
    constructor(...args) {
      super(...args);
      window.proofPeers.push(this);
      const began = Date.now();
      const kinds = (sdp) => [...String(sdp).matchAll(/ typ (\w+)/g)].map(([, kind]) => kind);
      const went = this.proofWent = { passes: [args[0]?.iceServers ?? []].flat().flatMap((one) => one.urls).filter((url) => /^turns?:/.test(url)).length, mine: [], theirs: [], errors: [], states: [] };
      const state = (what) => went.states.push(`${what} ${((Date.now() - began) / 1000).toFixed(1)} s`);
      this.addEventListener('icecandidate', ({ candidate }) => { if (candidate?.type) went.mine.push(candidate.type === 'relay' ? `relay over ${/transport=(\w+)/.exec(candidate.url)?.[1] ?? candidate.relayProtocol ?? 'unknown'}` : candidate.type); });
      this.addEventListener('icecandidateerror', ({ url, errorCode, errorText }) => { went.errors.push(`${/^\w+/.exec(url)?.[0]} ${/transport=(\w+)/.exec(url)?.[1] ?? ''} code=${errorCode} ${errorText}`); });
      this.addEventListener('icegatheringstatechange', () => { if (this.iceGatheringState === 'complete') state('gathered'); });
      this.addEventListener('connectionstatechange', () => state(this.connectionState));
      this.addEventListener('signalingstatechange', () => { went.theirs = kinds(this.remoteDescription?.sdp); });
    }
    close() { this.proofWent.states.push('closed by the page'); super.close(); }
  };
};

const at = (selector) => page.locator(selector).first();

// Of a log line only these messages and fields are taken, and no address, id or number in them: the run's log is public.
const WAY_LINES = /^(peer direct try|direct rtc|peer dialed|peer connected|peer link (closed|moved)|server-used|no way over the public relays|heard on the public relays|no relay to be found|meeting relay|a PC of the company passes a link on)/;
const WAY_FIELDS = ['result', 'outcome', 'way', 'tried', 'reason', 'code', 'retry', 'cause', 'from', 'to', 'local', 'remote', 'error', 'port', 'ways', 'proven'];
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
  /** `media`: with a test camera and microphone, and its peer connections watched. */
  async launch({ media }) {
    app = await electron.launch({ executablePath, args: media ? FAKE_MEDIA : [], env: process.env, timeout: 90_000 });
    page = await app.firstWindow({ timeout: 90_000 });
    if (media) {
      await app.context().addInitScript(watchPeers);
      await page.evaluate(watchPeers);
    }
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

  /** A browser with nothing of ours in it. Before the link is opened it asks for `server` and, to compare, for `other`, by
   *  whatever way it finds names itself. */
  async browser({ server, other }) {
    browser = await chromium.launch({ headless: false, args: FAKE_MEDIA, timeout: 60_000 });
    const context = await browser.newContext({ viewport: { width: 1200, height: 860 }, locale: 'en-US' });
    await context.addInitScript(watchPeers);
    page = await context.newPage();
    page.setDefaultTimeout(20_000);
    page.on('websocket', (socket) => { const { host } = new URL(socket.url()); sockets.set(host, (sockets.get(host) ?? 0) + 1); });
    const answers = (host) => page.evaluate((url) => fetch(url, { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(20_000) }).then(() => true, () => false), `https://${host}/`);
    return { server: await answers(server), other: await answers(other), version: browser.version() };
  },
  async open({ link }) { await page.goto(link, { timeout: 60_000 }); },
  async where() { return page.url().split('#')[0]; },
  async sockets() { return [...sockets].map(([host, times]) => ({ host, times })); },

  /** What arrived over the peer connections that stand now, and by which kind of way. No address leaves the page. */
  async media({ video }) {
    return page.evaluate(async (selector) => {
      const sum = { audio: 0, energy: 0, frames: 0, width: 0, height: 0, bytes: 0, ways: [], picture: false };
      for (const peer of window.proofPeers.filter((one) => one.connectionState === 'connected')) {
        const stats = await peer.getStats();
        for (const one of stats.values()) {
          if (one.type !== 'inbound-rtp') continue;
          sum.bytes += one.bytesReceived ?? 0;
          if (one.kind === 'audio') { sum.audio += one.packetsReceived; sum.energy += one.totalAudioEnergy ?? 0; }
          else { sum.frames += one.framesDecoded ?? 0; sum.width = Math.max(sum.width, one.frameWidth ?? 0); sum.height = Math.max(sum.height, one.frameHeight ?? 0); }
        }
        const pair = stats.get([...stats.values()].find((one) => one.type === 'transport')?.selectedCandidatePairId);
        const mine = stats.get(pair?.localCandidateId), theirs = stats.get(pair?.remoteCandidateId);
        sum.ways.push({ for: peer.getTransceivers().length ? 'sound and picture' : 'words', mine: mine?.candidateType ?? 'unknown', theirs: theirs?.candidateType ?? 'unknown', protocol: mine?.relayProtocol ?? mine?.protocol ?? '' });
      }
      const shown = document.querySelector(selector);
      sum.picture = !!shown && shown.videoWidth > 0 && shown.currentTime > 0;
      return sum;
    }, video);
  },

  /** How each peer connection of this page went, a line each: kinds of candidates, errors, states. No address leaves the page. */
  async tries() {
    const all = await page.evaluate(() => (window.proofPeers ?? []).map((peer) => peer.proofWent));
    const count = (kinds) => [...new Set(kinds)].map((kind) => `${kinds.filter((one) => one === kind).length} ${kind}`).join(', ') || 'none';
    return all.slice(0, 20).map(({ passes, mine, theirs, errors, states }, i) => `connection ${i + 1}: ${passes} addresses to pass on at; own ways: ${count(mine)}; theirs: ${count(theirs)}; ${states.join(', ') || 'no state'}${errors.length ? `; errors: ${count(errors.map(clean))}` : ''}`);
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
      const what = [msg, ...fields.map((key) => `${key}=${key === 'port' ? Number(data[key]) : clean(data[key])}`)].join(' ');
      const entry = seen.get(what);
      if (entry) entry.times += 1;
      else seen.set(what, { at: String(t).slice(11, 19), ms: data?.ms, times: 1 });
    }
    return { files: files.length, lines: [...seen].slice(0, 40).map(([what, { at, ms, times }]) => `${at} ${what}${ms === undefined ? '' : ` ms=${Number(ms)}`}${times > 1 ? ` (${times}×)` : ''}`) };
  },

  async quit() {
    rpc?.close();
    headless?.kill('SIGKILL');
    if (browser) await Promise.race([browser.close(), new Promise((resolve) => setTimeout(resolve, 5_000))]).catch(() => undefined);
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
