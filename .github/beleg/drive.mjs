// Evidence driver (not for main): one case per runner. Starts a local meeting server behind the throwaway TLS front
// and two headless test PCs, drives the real app on the emulator, plants marks, dumps the app's private storage.
// Never: prints or uploads a token, a seed or a dump.
import { execFile, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import { pathToFileURL } from 'node:url';

const CASE = JSON.parse(process.env.CASE_JSON);
const ROOT = process.cwd();
const OUT = path.join(ROOT, 'out');
const WORK = path.join(process.env.RUNNER_TEMP, 'work');
const APP = path.join(ROOT, 'pc', 'apps', 'desktop');
const APK = path.join(WORK, 'dl', 'app.apk');
const PKG = 'com.teydralab.autark.android';
const RELAY = 'ws://127.0.0.1:8787/autark';
fs.mkdirSync(OUT, { recursive: true });

const secrets = new Set();
const results = { case: CASE, checks: [], facts: {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const scrub = (text) => { let t = String(text); for (const s of secrets) t = t.split(s).join('[redacted]'); return t; };
const now = () => new Date().toISOString().slice(11, 23) + 'Z';
function log(text) {
  const line = scrub(`${now()} ${text}`);
  console.log(line);
  fs.appendFileSync(path.join(OUT, 'steps.log'), line + '\n');
}
function check(name, status, detail = '') {
  results.checks.push({ name, status, detail: scrub(detail) });
  log(`CHECK [${status}] ${name} :: ${detail}`);
  if (CASE.flow === 'c') console.log(`::notice title=${CASE.name} ${results.checks.length}::${scrub(`[${status}] ${name} :: ${detail}`).replace(/%/g, '%25').replace(/\r?\n/g, '%0A').slice(0, 1500)}`);
  save();
}
const save = () => fs.writeFileSync(path.join(OUT, 'result.json'), scrub(JSON.stringify(results, null, 1)));
const rand = (n) => Array.from({ length: n }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[Math.floor(Math.random() * 31)]).join('');

// ------------------------------------------------------------------ adb and the screen
function run(cmd, args, { timeout = 120000, binary = false } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 256 * 1024 * 1024, encoding: binary ? 'buffer' : 'utf8' }, (error, stdout, stderr) => {
      resolve({ code: error ? error.code ?? 1 : 0, stdout, stderr });
    });
  });
}
const adb = (...args) => run('adb', ['-s', 'emulator-5554', ...args]);
const sh = async (command) => { const r = await adb('shell', command); return (r.stdout + r.stderr).replace(/\r/g, ''); };
const decode = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
async function screen() {
  for (let i = 0; i < 3; i++) {
    await sh('rm -f /sdcard/u.xml; uiautomator dump /sdcard/u.xml');
    const raw = (await run('adb', ['-s', 'emulator-5554', 'exec-out', 'cat', '/sdcard/u.xml'])).stdout;
    if (raw.includes('<hierarchy')) {
      const nodes = [...raw.matchAll(/<node ([^>]*?)\/?>/g)].map((m) => {
        const a = Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map((x) => [x[1], decode(x[2])]));
        const b = (a.bounds ?? '').match(/\d+/g)?.map(Number) ?? [0, 0, 0, 0];
        return { ...a, label: `${a.text ?? ''} ${a['content-desc'] ?? ''}`.trim(), x: (b[0] + b[2]) >> 1, y: (b[1] + b[3]) >> 1, w: b[2] - b[0], h: b[3] - b[1] };
      });
      return { nodes, raw };
    }
    await sleep(800);
  }
  return { nodes: [], raw: '' };
}
async function find(test, seconds = 0) {
  const match = test instanceof RegExp ? (n) => test.test(n.label) : test;
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const hit = (await screen()).nodes.find((n) => n.w > 0 && n.h > 0 && match(n));
    if (hit) return hit;
    if (Date.now() >= end) return null;
    await sleep(1200);
  }
}
const tapNode = (n) => sh(`input tap ${n.x} ${n.y}`);
async function tapOn(test, seconds, what) {
  const n = await find(test, seconds);
  if (!n) throw new Error(`not on screen: ${what ?? test}`);
  await tapNode(n);
  return n;
}
let shots = 0;
async function shot(name) {
  const id = `${String(++shots).padStart(2, '0')}-${name}`;
  const png = (await run('adb', ['-s', 'emulator-5554', 'exec-out', 'screencap', '-p'], { binary: true })).stdout;
  fs.writeFileSync(path.join(OUT, `${id}.png`), png);
  const { nodes, raw } = await screen();
  fs.writeFileSync(path.join(OUT, `${id}.xml`), scrub(raw));
  const seen = nodes.map((n) => n.label).filter(Boolean);
  log(`screen ${id}: ${JSON.stringify(seen.slice(0, 18)).slice(0, 700)}`);
  return seen;
}
const launch = () => sh(`monkey -p ${PKG} -c android.intent.category.LAUNCHER 1`);
const stopApp = () => sh(`am force-stop ${PKG}`);
const home = () => sh('input keyevent KEYCODE_HOME');
async function packageInfo() {
  const dump = await sh(`dumpsys package ${PKG}`);
  const one = (key) => dump.match(new RegExp(`${key}=([^\\n]*)`))?.[1].trim() ?? null;
  return { versionCode: Number(dump.match(/versionCode=(\d+)/)?.[1] ?? 0), versionName: one('versionName'), firstInstallTime: one('firstInstallTime'), lastUpdateTime: one('lastUpdateTime') };
}

// ------------------------------------------------------------------ the page inside the WebView (DevTools)
let cdpSeen = null;
async function pages() {
  const pid = (await sh(`pidof ${PKG}`)).trim().split(/\s+/)[0];
  if (!pid) return [];
  const unix = await sh('cat /proc/net/unix');
  const has = unix.includes(`@webview_devtools_remote_${pid}`);
  if (cdpSeen === null && /@webview_devtools_remote_/.test(unix)) cdpSeen = true;
  if (!has) return [];
  await adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`);
  try {
    const list = await (await fetch('http://127.0.0.1:9333/json/list', { signal: AbortSignal.timeout(5000) })).json();
    return list.filter((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  } catch { return []; }
}
function devtools(url, method, params) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => { ws.close(); reject(new Error(`DevTools timeout ${method}`)); }, 12000);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params }));
    ws.onerror = () => { clearTimeout(timer); reject(new Error('DevTools socket failed')); };
    ws.onmessage = (event) => {
      const m = JSON.parse(String(event.data));
      if (m.id !== 1) return;
      clearTimeout(timer); ws.close();
      if (m.error) reject(new Error(m.error.message)); else resolve(m.result);
    };
  });
}
async function pageAt(port) {
  return (await pages()).filter((p) => p.url.startsWith(`http://127.0.0.1:${port}/`)).at(-1) ?? null;
}
async function js(port, expression) {
  const page = await pageAt(port);
  if (!page) throw new Error(`no page on port ${port}`);
  const r = await devtools(page.webSocketDebuggerUrl, 'Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`page script failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value;
}
async function jsWait(port, expression, seconds, what) {
  const end = Date.now() + seconds * 1000;
  let last = '';
  while (Date.now() < end) {
    try { const v = await js(port, expression); if (v) return v; } catch (e) { last = e.message; }
    await sleep(700);
  }
  throw new Error(`timeout: ${what} ${last}`);
}
const DISMISS = /^(not now|later|deny|don.t allow|no thanks|nicht jetzt|ablehnen|gerade nicht)$/i;
async function dismiss(nodes) {
  const n = nodes.find((x) => DISMISS.test((x.text || x['content-desc'] || '').trim()));
  if (!n) return false;
  log(`dismissing "${n.label}"`);
  await tapNode(n);
  await sleep(1200);
  return true;
}
/** Waits until the company on `port` shows its app with the profile button; says how long it took. */
async function ready(port, seconds, title) {
  const start = Date.now();
  while (Date.now() - start < seconds * 1000) {
    const { nodes } = await screen();
    if (await dismiss(nodes)) continue;
    const button = nodes.find((n) => /Profile menu/i.test(n.label));
    let on = false;
    try { on = await js(port, '!!document.querySelector("button.profile-button") && document.visibilityState === "visible"'); } catch { /* not there yet */ }
    if (!on && button && !cdpSeen && Date.now() - start > 25000) { on = true; results.facts.readyByScreenOnly = true; }
    if (on && button) { const took = Math.round((Date.now() - start) / 100) / 10; log(`ready ${title} (port ${port}) after ${took} s`); return took; }
    await sleep(800);
  }
  await shot(`not-ready-${title}`);
  throw new Error(`company on port ${port} not ready after ${seconds} s (${title})`);
}

// ------------------------------------------------------------------ the meeting server and the test PCs
const children = [];
function startRelay() {
  const out = fs.openSync(path.join(WORK, 'relay.log'), 'a');
  const env = { ...process.env, RELAY_PORT: '8787', RELAY_HOST: '127.0.0.1', RELAY_MAX_PER_IP: '200', RELAY_REGISTRATIONS_PER_MINUTE: '600',
    RELAY_FINDS_PER_MINUTE: '600', RELAY_PAIRS_PER_MINUTE: '600', RELAY_PAIRS_IN_PER_MINUTE: '600', RELAY_BYTES_PER_SECOND: String(20 * 1024 * 1024),
    RELAY_TUNNEL_BYTES_PER_DAY: String(4 * 1024 ** 3), RELAY_CONTROL_PER_SECOND: '200' };
  children.push(spawn(process.execPath, [path.join(APP, 'app', 'meet.mjs')], { env, stdio: ['ignore', out, out] }));
  const cert = path.join(WORK, 'cert');
  tls.createServer({ key: fs.readFileSync(path.join(cert, 'server.key')), cert: fs.readFileSync(path.join(cert, 'server.crt')) }, (socket) => {
    const up = net.connect(8787, '127.0.0.1');
    socket.pipe(up).pipe(socket);
    socket.on('error', () => up.destroy());
    up.on('error', () => socket.destroy());
  }).on('tlsClientError', (e) => log(`tls front: client error ${e.code ?? e.message}`)).listen(8443, '127.0.0.1');
}

class Pc {
  constructor(letter, port) {
    this.letter = letter; this.port = port;
    this.dir = path.join(WORK, `pc-${letter}`);
    this.name = `${letter === 'A' ? 'Alpha' : 'Bravo'} ${rand(4)}`;
  }

  async start() {
    const { testNetworkEnv } = await import(pathToFileURL(path.join(APP, 'scripts', 'test-network-env.mjs')).href);
    const first = !fs.existsSync(this.dir);
    fs.mkdirSync(this.dir, { recursive: true });
    const err = fs.openSync(path.join(WORK, `pc-${this.letter}.log`), 'a');
    this.child = spawn(process.execPath, ['--max-old-space-size=1024', path.join(APP, 'app', 'runtime-cli.mjs'), '--data', this.dir,
      '--workspace', path.join(this.dir, 'workspace'), '--resources', path.join(APP, 'resources'), '--ui', path.join(APP, 'app', 'ui'),
      '--port', String(this.port), '--peer', 'lan', '--fake'],
    { cwd: this.dir, stdio: ['ignore', 'pipe', err], env: testNetworkEnv(this.dir, { WORKFORCE_ADB: 'none', WORKFORCE_TOKEN: '' }, { lan: true }) });
    children.push(this.child);
    const info = await new Promise((resolve, reject) => {
      let out = '';
      const timer = setTimeout(() => reject(new Error(`PC ${this.letter} start timeout`)), 60000);
      this.child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`PC ${this.letter} exited ${code}`)); });
      this.child.stdout.on('data', (chunk) => {
        out += chunk;
        const line = out.split('\n').find((x) => x.trim().startsWith('{'));
        if (line) { clearTimeout(timer); try { resolve(JSON.parse(line)); } catch { /* more to come */ } }
      });
    });
    secrets.add(info.token);
    this.http = info.port;
    await this.connect(info.token);
    if (first) {
      await this.rpc('settings.update', { profile: { name: `Tester ${this.letter}`, company: this.name }, onboarding: { completed: true, step: 'done' },
        usage: { count: false }, devices: { peerPort: 0, relay: RELAY, stun: [], findable: true } });
    }
    for (let i = 0; i < 40; i++) {
      const state = await this.rpc('remote.state');
      const relay = await this.rpc('remote.relay');
      this.id = state.self.companyId || state.self.myId || state.self.remoteId;
      this.relayStatus = relay.status;
      if (this.id && /connected|online|ready/i.test(String(relay.status)) && !/dis|ing$/i.test(String(relay.status))) break;
      await sleep(1000);
    }
    log(`PC ${this.letter} "${this.name}" runs, meeting server: ${this.relayStatus}`);
  }

  connect(token) {
    this.ws = new WebSocket(`ws://127.0.0.1:${this.http}/ws`);
    const pending = new Map();
    let seq = 0;
    this.ws.onmessage = (event) => {
      const f = JSON.parse(String(event.data));
      const e = pending.get(f.id);
      if (!e) return;
      pending.delete(f.id);
      if (f.error) e.reject(new Error(`${e.method}: ${f.error.message}`)); else e.resolve(f.result);
    };
    return new Promise((resolve, reject) => {
      this.ws.onerror = () => reject(new Error('control socket failed'));
      this.ws.onopen = () => {
        this.ws.send(JSON.stringify({ protocol: 1, token, client: 'cli' }));
        this.rpc = (method, params) => new Promise((ok, no) => {
          const id = ++seq;
          pending.set(id, { resolve: ok, reject: no, method });
          setTimeout(() => { if (pending.delete(id)) no(new Error(`RPC timeout ${method}`)); }, 20000).unref();
          this.ws.send(JSON.stringify({ id, method, params }));
        });
        resolve();
      };
    });
  }

  async stop() {
    const child = this.child;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const ended = new Promise((resolve) => child.once('exit', resolve));
    try { this.ws?.close(); } catch { /* closing */ }
    child.kill('SIGTERM');
    const hard = setTimeout(() => child.kill('SIGKILL'), 10000);
    await ended;
    clearTimeout(hard);
    log(`PC ${this.letter} stopped`);
  }

  async chats() {
    if (this.chatIds) return this.chatIds;
    let agent = (await this.rpc('agents.list'))[0];
    if (!agent) agent = await this.rpc('agents.create', { name: `Helfer ${this.letter}`, role: 'Test helper' });
    const one = await this.rpc('chats.direct', { memberId: agent.id });
    const two = await this.rpc('chats.create', { title: `Zweiter ${this.letter}`, agentIds: [agent.id] });
    this.chatIds = [one.id, two.id];
    return this.chatIds;
  }

  async hasMessage(chatId, mark) {
    const list = await this.rpc('messages.list', { conversationId: chatId, limit: 100 });
    return JSON.stringify(list).includes(mark);
  }
}

// ------------------------------------------------------------------ pairing and switching, with real taps
async function codeScreens(pc) {
  const usage = await find((n) => /Anonymous usage count/i.test(n.label) && n.checked === 'true');
  if (usage) await tapNode(usage);
  await tapOn(/Enter the code instead/i, 40, 'Enter the code instead');
  await tapOn((n) => /EditText/.test(n.class), 20, 'code field');
  await sleep(500);
  await sh(`input text ${String(pc.id).replace(/\D/g, '')}`);
  await sleep(800);
  await tapOn(/^Connect$/i, 10, 'Connect');
  let asked = false, entered = false;
  const start = Date.now();
  let code = null;
  while (Date.now() - start < 70000) {
    const { nodes } = await screen();
    const digits = nodes.map((n) => (n.text ?? '').replace(/\s/g, '')).find((t) => /^\d{4}$/.test(t));
    if (digits) code = digits;
    const state = await pc.rpc('remote.state');
    if (code && state.incoming.length === 1) {
      if (String(state.incoming[0].code) !== code) throw new Error('the codes on phone and PC differ');
      await shot(`pair-${pc.letter}-code`);
      await pc.rpc('remote.decide', { id: state.incoming[0].id, accept: true });
      asked = true;
      log(`PC ${pc.letter} accepted the phone (codes match)`);
      break;
    }
    if (!entered && Date.now() - start > 8000 && nodes.some((n) => /^Connect$/i.test(n.label)) && nodes.some((n) => /EditText/.test(n.class))) {
      entered = true;
      await sh('input keyevent 66');
    }
    await sleep(900);
  }
  if (!asked) { await shot(`pair-${pc.letter}-failed`); throw new Error(`pairing with PC ${pc.letter} did not reach the PC`); }
}
async function pairFirst(pc, appPort) {
  await launch();
  await find(/Connect to your PC|Enter the code instead/i, 60);
  await shot('start');
  await codeScreens(pc);
  await ready(appPort, 120, `paired-${pc.letter}`);
  await sleep(2500);
  await dismiss((await screen()).nodes);
  await shot(`paired-${pc.letter}`);
}
async function openProfile(port) {
  const button = await find(/Profile menu/i, 20);
  if (button) { await tapNode(button); await sleep(900); return 'tap'; }
  await js(port, 'document.querySelector("button.profile-button").click()');
  results.facts.profileMenuByScript = true;
  await sleep(900);
  return 'script';
}
async function pairSecond(fromPort, pc, appPort) {
  await openProfile(fromPort);
  await shot(`menu-before-add-${pc.letter}`);
  await tapOn(/Add a company/i, 15, 'Add a company');
  await codeScreens(pc);
  await ready(appPort, 120, `added-${pc.letter}`);
  await sleep(2500);
  await dismiss((await screen()).nodes);
  await shot(`added-${pc.letter}`);
}
/** Profile menu, then the other company's name: real taps. Returns seconds until that company is usable. */
async function switchTo(fromPort, pc, appPort, seconds = 120, title = '') {
  await openProfile(fromPort);
  let row = await find((n) => n.label.includes(pc.name), 10);
  if (!row) { await shot(`no-row-${pc.letter}`); throw new Error(`profile menu shows no row for company ${pc.letter}`); }
  const start = Date.now();
  await tapNode(row);
  await ready(appPort, seconds, `switch-to-${pc.letter}${title}`);
  return Math.round((Date.now() - start) / 100) / 10;
}

// ------------------------------------------------------------------ marks
const marks = { A: {}, B: {} };
const mark = (letter, kind) => (marks[letter][kind] ??= `FORGETTEST-${letter}-${rand(6)}-${kind}`);
async function openChat(port, chatId) {
  await js(port, `location.hash = ${JSON.stringify(`#/chat/${chatId}`)}; true`);
  await jsWait(port, '!!document.querySelector("textarea.composer-input")', 25, 'composer');
  await sleep(900);
}
async function typeLine(port, text) {
  await js(port, '(() => { const f = document.querySelector("textarea.composer-input"); f.focus(); f.select(); return true; })()');
  const page = await pageAt(port);
  await devtools(page.webSocketDebuggerUrl, 'Input.insertText', { text });
  await sleep(700);
}
async function sendLine(port, text) {
  await typeLine(port, text);
  await jsWait(port, '(() => { const b = document.querySelector("button.send-button"); if (!b || b.disabled) return false; b.click(); return true; })()', 10, 'send button');
  await sleep(1500);
}
const idbRead = `(async () => {
  const names = (await indexedDB.databases()).map((d) => d.name);
  const out = {};
  for (const name of names) {
    const db = await new Promise((ok, no) => { const r = indexedDB.open(name); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    out[name] = [];
    for (const store of db.objectStoreNames) {
      const rows = await new Promise((ok) => { const rows = []; const c = db.transaction(store).objectStore(store).openCursor(); c.onsuccess = () => { const cur = c.result; if (!cur) return ok(rows); rows.push([String(cur.key), JSON.stringify(cur.value)]); cur.continue(); }; });
      out[name].push(...rows);
    }
    db.close();
  }
  return out;
})()`;
async function plantStores(port, letter) {
  const m = { ls: mark(letter, 'LS'), ss: mark(letter, 'SS'), idb: mark(letter, 'IDB'), kv: mark(letter, 'KV'), cache: mark(letter, 'CACHE') };
  await js(port, `(async () => {
    localStorage.setItem('beleg.ls', ${JSON.stringify(m.ls)});
    sessionStorage.setItem('beleg.ss', ${JSON.stringify(m.ss)});
    const put = (name, store, key, value) => new Promise((ok, no) => {
      const r = indexedDB.open(name);
      r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(store)) r.result.createObjectStore(store); };
      r.onerror = () => no(r.error);
      r.onsuccess = () => { const tx = r.result.transaction(store, 'readwrite'); tx.objectStore(store).put(value, key); tx.oncomplete = () => { r.result.close(); ok(); }; tx.onerror = () => no(tx.error); };
    });
    await put('beleg-extra', 's', 'beleg', ${JSON.stringify(m.idb)});
    await put('workforce-pwa', 'kv', 'beleg:kv', ${JSON.stringify(m.kv)});
    const cache = await caches.open('beleg-cache');
    await cache.put('/beleg-entry', new Response(${JSON.stringify(m.cache)}));
    return true;
  })()`);
  const seen = await js(port, `(async () => ({ ls: localStorage.getItem('beleg.ls'), ss: sessionStorage.getItem('beleg.ss'), cache: await (await (await caches.open('beleg-cache')).match('/beleg-entry')).text(), idb: JSON.stringify(await ${idbRead}) }))()`);
  const ok = seen.ls === m.ls && seen.ss === m.ss && seen.cache === m.cache && seen.idb.includes(m.idb) && seen.idb.includes(m.kv);
  check(`${letter}: synthetic marks readable in the page (localStorage, sessionStorage, IndexedDB x2, Cache Storage)`, ok ? 'pass' : 'fail');
  const token = await js(port, 'localStorage.getItem("wf.token")');
  if (token) { secrets.add(token); needles[`${letter}.wf.token`] = token; }
  check(`${letter}: the page holds wf.token in localStorage`, token ? 'pass' : 'fail', `keys: ${await js(port, 'Object.keys(localStorage).sort().join(",")')}`);
  return token;
}
async function plantCompany(pc, port) {
  const [one, two] = await pc.chats();
  await openChat(port, two);
  await typeLine(port, mark(pc.letter, 'DRAFT'));
  await sleep(2500);
  await openChat(port, one);
  await sendLine(port, mark(pc.letter, 'SENT'));
  let arrived = false;
  for (let i = 0; i < 15 && !arrived; i++) { arrived = await pc.hasMessage(one, marks[pc.letter].SENT); if (!arrived) await sleep(1000); }
  check(`${pc.letter}: line sent from the phone arrived at its PC`, arrived ? 'pass' : 'fail');
  await shot(`sent-${pc.letter}`);
  pc.pageToken = await plantStores(port, pc.letter);
}
/** With the PC stopped: a line sent now waits in the page's outbox (IndexedDB chat-out:*), and a second one stays unsent. */
async function holdLine(pc, port, kind = 'HELD') {
  const [one] = await pc.chats();
  await openChat(port, one);
  await pc.stop();
  await sleep(4000);
  const held = mark(pc.letter, kind);
  await sendLine(port, held);
  let inBox = false;
  for (let i = 0; i < 12 && !inBox; i++) {
    const idb = await js(port, idbRead);
    inBox = (idb['workforce-pwa'] ?? []).some(([key, value]) => key.startsWith('chat-out:') && value.includes(held));
    if (!inBox) await sleep(1000);
  }
  check(`${pc.letter}: with the PC off the line ${kind} waits in the phone's outbox (IndexedDB chat-out)`, inBox ? 'pass' : 'fail');
  await typeLine(port, mark(pc.letter, 'ODRAFT'));
  await shot(`held-${pc.letter}-${kind}`);
}

// ------------------------------------------------------------------ the phone's own records, dumps, the PC's view
async function prefsText(file) {
  return (await run('adb', ['-s', 'emulator-5554', 'exec-out', 'cat', `/data/data/${PKG}/shared_prefs/${file}`])).stdout;
}
async function companies() {
  const xml = await prefsText('companies.xml');
  const value = (key) => { const m = xml.match(new RegExp(`<string name="${key}">([\\s\\S]*?)</string>`)); return m ? decode(m[1]) : null; };
  const list = JSON.parse(value('list') ?? '[]');
  for (const row of list) for (const v of [row.token, row.seed]) if (v) secrets.add(v);
  return { list, current: value('current'), next: value('next'), xml };
}
const needles = {};
async function takeNeedles(pcA, pcB) {
  const record = await companies();
  for (const [pc, port] of [[pcA, 47920], [pcB, 47921]]) {
    const row = record.list.find((r) => Number(r.port) === port);
    if (!row) throw new Error(`no record for port ${port}`);
    const L = pc.letter;
    Object.assign(needles, { [`${L}.rec.token`]: row.token, [`${L}.rec.seed`]: row.seed, [`${L}.rec.deviceId`]: row.deviceId,
      [`${L}.rec.pcFingerprint`]: row.pcs?.[0]?.fingerprint, [`${L}.rec.name`]: pc.name, [`${L}.origin`]: `127.0.0.1:${port}`, [`${L}.originDir`]: `127.0.0.1_${port}`,
      [`${L}.chatId`]: pc.chatIds?.[0] });
    pc.token = row.token;
    pc.phoneDevice = row.deviceId;
  }
  return record;
}
function writeNeedles() {
  for (const L of ['A', 'B']) for (const [kind, value] of Object.entries(marks[L])) needles[`${L}.mark.${kind}`] = value;
  fs.writeFileSync(path.join(WORK, 'needles.json'), JSON.stringify(needles));
}
const dumps = [];
async function dump(tag) {
  const said = await sh(`rm -f /data/local/tmp/d.tgz; cd / && tar -czf /data/local/tmp/d.tgz data/data/${PKG} data/user_de/0/${PKG} data/media/0/Android/data/${PKG} 2>/dev/null; echo tar-exit-$?; ls -l /data/local/tmp/d.tgz`);
  const file = path.join(WORK, `dump-${tag}.tgz`);
  await adb('pull', '/data/local/tmp/d.tgz', file);
  dumps.push(`${tag}=${file}`);
  log(`dump ${tag}: ${said.trim().split('\n')[0]} ${fs.statSync(file).size} bytes`);
}
async function quietDump(tag) {
  await home();
  await sleep(10000);
  await stopApp();
  await dump(tag);
}
async function oldToken(pc, title) {
  try {
    const response = await fetch(`http://127.0.0.1:${pc.http}/rpc`, { method: 'POST', headers: { authorization: `Bearer ${pc.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ id: 1, method: 'chats.list', params: {} }), signal: AbortSignal.timeout(10000) });
    const body = await response.json().catch(() => ({}));
    const text = body.error ? body.error.message : 'result';
    check(`${pc.letter}: old phone token at POST /rpc ${title}`, 'info', `HTTP ${response.status} ${text}`);
    return { status: response.status, text };
  } catch (e) { check(`${pc.letter}: old phone token at POST /rpc ${title}`, 'not-measured', e.message); return null; }
}
async function pcDevices(pc, title) {
  const running = pc.child.exitCode === null && pc.child.signalCode === null;
  const list = running ? await pc.rpc('devices.list') : [];
  const rows = list.filter((d) => !d.self).map((d) => ({ name: d.name, kind: d.kind, status: d.status, revoked: !!(d.revokedAt ?? d.revoked), isPhone: d.id === pc.phoneDevice }));
  let table = [];
  try {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(path.join(pc.dir, 'workforce.db'), { readOnly: true });
    table = db.prepare('select name, kind, status, revoked_at is not null as revoked from devices where self = 0').all();
    const tokens = db.prepare("select kind, revoked_at is not null as revoked, count(*) as n from tokens group by 1, 2").all();
    table = { devices: table, tokens };
    db.close();
  } catch (e) { table = e.message; }
  check(`${pc.letter}: PC's device list ${title}`, 'info', `rpc ${JSON.stringify(rows)} db ${JSON.stringify(table)}`);
}

// ------------------------------------------------------------------ Forget in Settings > Devices, with real taps
async function confirmForget(port) {
  try {
    await js(port, 'location.hash = "#/settings/devices"; true');
    await jsWait(port, '(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === "Forget"); if (!b) return false; b.scrollIntoView({ block: "center" }); return true; })()', 30, 'Forget row');
  } catch (e) {
    log(`no way to Devices through DevTools (${e.message}); using taps`);
    results.facts.devicesByTaps = true;
    await openProfile(port);
    await tapOn(/^Settings$/i, 10, 'Settings');
    await tapOn(/^Devices$/i, 15, 'Devices');
    for (let i = 0; i < 6 && !(await find((n) => /^forget$/i.test(n.label), 2)); i++) await sh('input swipe 500 1700 500 700 300');
  }
  await sleep(1000);
  await shot('settings-devices');
  await tapOn((n) => /^forget$/i.test(n.label), 15, 'Forget in Settings > Devices');
  await find(/^cancel$/i, 15);
  await shot('confirm-dialog');
  const yes = await find((n) => /^forget$/i.test(n.label) && /Button/.test(n.class) && n.package === PKG, 10);
  if (!yes) throw new Error('confirm dialog has no Forget button');
  const tapped = Date.now();
  await tapNode(yes);
  const tapDone = Date.now();
  log(`confirmed Forget (the tap command took ${tapDone - tapped} ms)`);
  return { tapped, tapDone };
}
async function watchNote(tapped) {
  const texts = new Set();
  let first = [];
  for (const at of [1, 4, 8, 14]) {
    await sleep(Math.max(0, tapped + at * 1000 - Date.now()));
    const seen = await shot(`after-forget-${at}s`);
    if (at === 8) first = seen;
    for (const t of seen) if (/did not confirm|could not be confirmed|Forgotten/i.test(t)) texts.add(t);
  }
  results.facts.forgetNote = [...texts];
  check('Note shown after Forget', 'info', texts.size ? [...texts].join(' | ') : `none seen at 1, 4, 8, 14 s; screen at 8 s: ${JSON.stringify(first.slice(0, 8))}`);
  check('Note "Your PC did not confirm it" shown', [...texts].some((t) => /did not confirm/i.test(t)) ? 'present' : 'absent', `PC ${CASE.mode}, PC source ${CASE.pc.slice(0, 8)}`);
  const ok = await find(/^ok$/i, 2);
  if (ok) await tapNode(ok);
}

// ------------------------------------------------------------------ flow: the PC fix's counter-check, one company
async function cFlow(pc) {
  await pairFirst(pc, 47920);
  const record = await companies();
  const row = record.list.find((r) => Number(r.port) === 47920);
  pc.token = row.token;
  pc.phoneDevice = row.deviceId;
  await oldToken(pc, 'before Forget');
  await pcDevices(pc, 'before Forget');
  const { tapped } = await confirmForget(47920);
  await watchNote(tapped);
  await shot('after-forget-settled');
  const kept = await companies();
  check('Companies on the phone after Forget', 'info', `${kept.list.length} records`);
  await sleep(3000);
  await pcDevices(pc, 'after Forget');
  await oldToken(pc, 'after Forget');
}

async function singleFlow(pc) {
  await pairFirst(pc, 47920);
  await plantCompany(pc, 47920);
  const row = (await companies()).list.find(r => Number(r.port) === 47920);
  if (!row || !row.token) throw new Error('paired record or token missing');
  Object.assign(needles, { 'A.rec.token': row.token, 'A.rec.seed': row.seed, 'A.rec.deviceId': row.deviceId, 'A.rec.pcFingerprint': row.pcs?.[0]?.fingerprint, 'A.rec.name': pc.name, 'A.origin': '127.0.0.1:47920', 'A.originDir': '127.0.0.1_47920', 'A.chatId': pc.chatIds?.[0] });
  pc.token = row.token; pc.phoneDevice = row.deviceId;
  await oldToken(pc, 'before Forget');
  writeNeedles();
  await home(); await sleep(10000); await dump('before');
  await launch(); await sleep(4000); await dismiss((await screen()).nodes);
  if (CASE.mode === 'control') {
    await jsWait(47920, 'document.readyState', 30, 'control page');
    const state = await js(47920, `(async () => ({ls: localStorage.getItem('beleg.ls'), token: !!localStorage.getItem('wf.token'), idb: JSON.stringify(await ${idbRead})}))()`);
    check('control: live LS, token and IndexedDB marks remain', state.ls === marks.A.LS && state.token && state.idb.includes(marks.A.IDB) ? 'pass' : 'fail');
  } else {
    const {tapped} = await confirmForget(47920); await watchNote(tapped);
    const kept = await companies();
    check('Companies on phone after Forget', kept.list.length === 0 ? 'pass' : 'fail', `${kept.list.length} records`);
    await pcDevices(pc, 'after Forget'); await oldToken(pc, 'after Forget');
  }
  await quietDump('after');
}

// ------------------------------------------------------------------ flow: Forget company A, company B stays
async function forgetFlow(pcA, pcB) {
  await pairFirst(pcA, 47920);
  await plantCompany(pcA, 47920);
  await sh('input keyevent KEYCODE_BACK');
  await sleep(1200);
  await pairSecond(47920, pcB, 47921);
  await plantCompany(pcB, 47921);
  await takeNeedles(pcA, pcB);

  if (CASE.m0) { // positive control of the method: a kept outbox line does arrive after pairing the same PC again on the same port
    await switchTo(47921, pcA, 47920, 90, '-m0');
    await holdLine(pcA, 47920, 'HELDK');
    await switchTo(47920, pcB, 47921, 90, '-m0');
    await stopApp();
    await pcA.start();
    await launch();
    await ready(47921, 120, 'm0-restart');
    const before = await pcA.hasMessage((await pcA.chats())[0], marks.A.HELDK);
    await pairSecond(47921, pcA, 47920);
    let arrived = false;
    for (let i = 0; i < 40 && !arrived; i++) { await openChat(47920, (await pcA.chats())[0]).catch(() => {}); arrived = await pcA.hasMessage((await pcA.chats())[0], marks.A.HELDK); if (!arrived) await sleep(1000); }
    check('M0 control: the kept outbox line arrives at PC A after pairing it again on the same port', !before && arrived ? 'pass' : 'fail', `before re-pair there: ${before}, after: ${arrived}`);
    await takeNeedles(pcA, pcB);
    pcA.pageToken = await plantStores(47920, 'A');
    await switchTo(47920, pcB, 47921, 90, '-m0b');
  }

  // Company B keeps an unsent outbox line too (PC B off while it waits), then PC B comes back while A is shown.
  await holdLine(pcB, 47921, 'HELD');
  await switchTo(47921, pcA, 47920, 90, '-before');
  await pcB.start();
  await openChat(47920, (await pcA.chats())[0]);
  await takeNeedles(pcA, pcB);
  await oldToken(pcA, 'before Forget');
  await pcDevices(pcA, 'before Forget');
  const name = `capture-${Date.now()}.jpg`;
  await sh(`d=/data/data/${PKG}; u=$(stat -c %u $d); mkdir -p $d/cache/capture; echo ${mark('A', 'CAPTURE')} > $d/cache/capture/${name}; chown -R $u:$u $d/cache; restorecon -R $d/cache`);
  if (CASE.mode === 'off') await holdLine(pcA, 47920, 'HELD');
  else check('A: unsent outbox line at the moment of Forget', 'not-measured', 'only in the PC-off cases (with the PC on a waiting line goes out at once)');

  const record = await takeNeedles(pcA, pcB);
  const nextBefore = record.next;
  await home();
  await sleep(10000);
  writeNeedles();
  await dump('before');
  await launch();
  await sleep(4000);
  await dismiss((await screen()).nodes);
  await shot('back-before-forget');
  const { tapped, tapDone } = await confirmForget(47920);

  if (CASE.mode === 'kill') {
    await sleep(250);
    await stopApp();
    const gap = Date.now() - tapped;
    check('M3: force-stop right after confirming', 'info', `force-stop returned ${gap} ms after the confirm tap was started, ${Date.now() - tapDone} ms after the tap command ended`);
    await dump('killed');
    await launch();
    await sleep(15000);
    await dismiss((await screen()).nodes);
    await shot('after-kill-restart');
  } else {
    await watchNote(tapped);
  }
  await ready(47921, 90, 'B-after-forget').catch((e) => check('B usable after Forget of A', 'fail', e.message));
  await shot('after-forget-settled');
  await quietDump('after');
  const kept = await companies();
  check('Companies on the phone after Forget', 'info', JSON.stringify(kept.list.map((r) => ({ port: r.port, hasToken: !!r.token }))) + ` current ${kept.current} next ${kept.next}`);

  if (CASE.mode === 'off') { await pcA.start(); await sleep(3000); }
  await pcDevices(pcA, 'after Forget');
  await oldToken(pcA, 'after Forget');

  await launch();
  await ready(47921, 120, 'B-again');
  const [bOne] = await pcB.chats();
  await openChat(47921, bOne);
  let flushed = false;
  for (let i = 0; i < 30 && !flushed; i++) { flushed = await pcB.hasMessage(bOne, marks.B.HELD); if (!flushed) await sleep(1000); }
  check('B unchanged: its unsent line still goes out to PC B after Forget of A', flushed ? 'pass' : 'fail');
  const bPage = await js(47921, `({ ls: localStorage.getItem('beleg.ls') === ${JSON.stringify(marks.B.LS)}, token: localStorage.getItem('wf.token') !== null })`);
  check('B unchanged: page still holds its mark and token', bPage.ls && bPage.token ? 'pass' : 'fail', JSON.stringify(bPage));
  await shot('B-still-works');

  if (CASE.m5) {
    await stopApp();
    const xml = await prefsText('companies.xml');
    fs.writeFileSync(path.join(WORK, 'companies-m5.xml'), xml.replace(/(<string name="next">)\d+(<\/string>)/, (_, a, b) => `${a}1${b}`));
    await adb('push', path.join(WORK, 'companies-m5.xml'), '/data/local/tmp/c.xml');
    await sh(`cat /data/local/tmp/c.xml > /data/data/${PKG}/shared_prefs/companies.xml; rm /data/local/tmp/c.xml`);
    log(`M5: set "next" back to 1 (was ${nextBefore} before Forget) so the same PC gets port 47920 again`);
    await launch();
    await ready(47921, 120, 'm5-start');
    await pairSecond(47921, pcA, 47920);
    const [aOne] = await pcA.chats();
    await openChat(47920, aOne);
    await sleep(30000);
    const held = marks.A.HELD ? await pcA.hasMessage(aOne, marks.A.HELD) : null;
    const state = await js(47920, `(async () => ({ lsMark: localStorage.getItem('beleg.ls'), oldToken: localStorage.getItem('wf.token') === ${JSON.stringify(pcA.pageToken ?? '')}, ss: sessionStorage.getItem('beleg.ss'), idb: JSON.stringify(await ${idbRead}), caches: await caches.keys() }))()`);
    const old = Object.values(marks.A).filter((m) => JSON.stringify(state).includes(m));
    check('M5: after pairing PC A again on the same port the old unsent line arrives at PC A', held === null ? 'not-measured' : held ? 'present' : 'absent', 'waited 30 s with the chat open');
    check('M5: old marks of A visible to the new page on the same origin', old.length ? 'present' : 'absent', old.map((m) => m.split('-').at(-1)).join(',') || 'none');
    await shot('m5-paired-again');
    await quietDump('m5');
  }
}

// ------------------------------------------------------------------ flow: B2, get away from an unreachable company
async function b2Flow(pcA, pcB) {
  const first = await packageInfo();
  await pairFirst(pcA, 47920);
  await pairSecond(47920, pcB, 47921);
  const timed = async (name, fn) => {
    try { const s = await fn(); check(name, 'pass', `usable after ${s} s`); return true; } catch (e) { await shot('failed-step'); check(name, 'fail', e.message); return false; }
  };
  await timed('Switch B -> A, both PCs on', () => switchTo(47921, pcA, 47920, 90, '-1'));
  await timed('Switch A -> B, both PCs on', () => switchTo(47920, pcB, 47921, 90, '-2'));
  await timed('Switch B -> A, both PCs on (again)', () => switchTo(47921, pcA, 47920, 90, '-3'));

  const watchOffline = async (tag) => {
    const seen = [];
    const start = Date.now();
    for (const at of [3, 15, 45]) { await sleep(Math.max(0, start + at * 1000 - Date.now())); seen.push(await shot(`${tag}-${at}s`)); }
    const all = seen.flat().join(' | ');
    check(`${tag}: what the unreachable company shows`, 'info', `profile button ${/Profile menu/i.test(seen.at(-1).join(' '))}; texts: ${(all.match(/[^|]*(not reachable|reconnect|Connecting|offline|as of)[^|]*/i) ?? [''])[0].trim().slice(0, 200)}`);
  };
  // 1: PC B goes away while A is shown, then switch into it and back.
  await pcB.stop();
  await timed('Case 1: switch into unreachable B (PC off, app running)', () => switchTo(47920, pcB, 47921, 150, '-off1'));
  await watchOffline('case1-B-off');
  await timed('Case 1: back from unreachable B to A, no force-stop, no reinstall', () => switchTo(47921, pcA, 47920, 90, '-back1'));
  await shot('case1-back-on-A');
  // 2: PC B goes away while B is shown.
  await pcB.start();
  await timed('Case 2 setup: switch to reachable B', () => switchTo(47920, pcB, 47921, 90, '-on2'));
  await pcB.stop();
  await watchOffline('case2-B-lost-while-shown');
  await timed('Case 2: back from B (lost while shown) to A, no force-stop', () => switchTo(47921, pcA, 47920, 90, '-back2'));
  // 3: force-stop while the unreachable company is current.
  await timed('Case 3 setup: switch into unreachable B', () => switchTo(47920, pcB, 47921, 150, '-off3'));
  await stopApp();
  await sleep(2000);
  await launch();
  const start = Date.now();
  for (const at of [5, 20]) { await sleep(Math.max(0, start + at * 1000 - Date.now())); await shot(`case3-restart-${at}s`); }
  await timed('Case 3: after force-stop with unreachable B current, its page and profile button come up', () => ready(47921, 200, 'case3-restart'));
  check('Case 3: time from launch to usable profile button on unreachable B', 'info', `${Math.round((Date.now() - start) / 1000)} s (includes two screenshots up to 20 s)`);
  await timed('Case 3: back from unreachable B to A after force-stop', () => switchTo(47921, pcA, 47920, 90, '-back3'));
  await shot('case3-back-on-A');
  // 4: A is current at restart, B unreachable.
  await stopApp(); await sleep(1500); await launch();
  await timed('Case 4: restart on A while B is unreachable', () => ready(47920, 120, 'case4'));
  await pcB.start();
  await timed('B reachable again: switch to B', () => switchTo(47920, pcB, 47921, 150, '-on-again'));
  await shot('B-reachable-again');
  const last = await packageInfo();
  const same = first.versionCode === last.versionCode && first.firstInstallTime === last.firstInstallTime && first.lastUpdateTime === last.lastUpdateTime;
  check('No reinstall or update during the run', same ? 'pass' : 'fail', JSON.stringify(last));
  const record = await companies();
  check('Both companies still paired at the end', record.list.length === 2 ? 'pass' : 'fail', `${record.list.length} records`);
}

// ------------------------------------------------------------------ the verdict table from the dumps
function summarise() {
  if (!dumps.length) return [];
  writeNeedles();
  const done = spawnSync('python3', ['-I', path.join(ROOT, '.github', 'beleg', 'analyze.py'), path.join(WORK, 'needles.json'), path.join(OUT, 'analysis.json'), ...dumps], { encoding: 'utf8', timeout: 180000 });
  if (done.status !== 0) { check('analysis of the dumps', 'fail', (done.stderr || '').slice(-1500)); return []; }
  const a = JSON.parse(fs.readFileSync(path.join(OUT, 'analysis.json'), 'utf8'));
  const tags = Object.keys(a.dumps);
  const where = (list) => [...new Set(list.map((x) => x.split(' | ')[0]))].join('+') || '-';
  const lines = [];
  for (const name of a.needleNames.sort()) {
    lines.push(`${name}: ` + tags.map((t) => { const v = a.dumps[t].needles[name]; if (!v) return `${t} ?`; const l = where(v.live), p = where(v.phys); return l === p ? `${t} ${l}` : `${t} live=${l} phys=${p}`; }).join(' ; '));
  }
  for (const t of tags) {
    const d = a.dumps[t];
    lines.push(`[${t}] localStorage origins ${JSON.stringify(Object.fromEntries(Object.entries(d.localStorage).map(([o, k]) => [o, Object.keys(k)])))}`);
    lines.push(`[${t}] idb dirs ${d.idbDirs.join(',') || '-'} ; records ${JSON.stringify(d.records)} ; bubble targets ${Object.keys(d.targets).length} ; files ${d.files.filter((f) => /capture|media/.test(f)).join(',') || '-'} ; problems ${d.problems.length}`);
  }
  if (a.dumps.before) {
    for (const t of tags.slice(1)) {
      const x = a.dumps.before, y = a.dumps[t];
      const diff = (p, q) => { const keys = new Set([...Object.keys(p), ...Object.keys(q)]); return [...keys].filter((k) => p[k] !== q[k]).map((k) => `${k}${!(k in q) ? ' removed' : !(k in p) ? ' added' : ' changed'}`); };
      const o = 'http://127.0.0.1:47921';
      const idbB = Object.keys(x.idb).filter((k) => k.includes('47921'));
      lines.push(`[B before->${t}] record ${x.records['47921'] === y.records['47921'] ? 'identical' : 'differs'} ; localStorage ${diff(x.localStorage[o] ?? {}, y.localStorage[o] ?? {}).join(', ') || 'identical'} ; IndexedDB ${idbB.map((k) => { const d = diff(x.idb[k], y.idb[k] ?? {}); return d.length ? `${d.length} entries differ` : 'identical'; }).join(',')} ; bubble target kept ${Object.entries(x.targets).filter(([k, v]) => y.targets[k] === v).length}/${Object.keys(x.targets).length}`);
    }
  }
  fs.writeFileSync(path.join(OUT, 'analysis.txt'), scrub(lines.join('\n')));
  for (const line of lines) log(line);
  return lines;
}
function annotate(title, lines) {
  const esc = (s) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  const chunks = [''];
  for (const line of lines) { if (chunks.at(-1).length + line.length > 8000) chunks.push(''); chunks[chunks.length - 1] += line.slice(0, 900) + '\n'; }
  chunks.slice(0, 3).forEach((c, i) => console.log(`::notice title=${CASE.name} ${title} ${i + 1}::${esc(scrub(c))}`));
}

async function main() {
  const pcA = new Pc('A', 48810), pcB = new Pc('B', 48811);
  let failed = null;
  try {
    startRelay();
    await sleep(1500);
    await pcA.start();
    if (CASE.flow !== 'c' && CASE.flow !== 'single') await pcB.start();
    log('install: ' + (await adb('install', APK)).stdout.trim());
    await sh(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`);
    await adb('logcat', '-c');
    results.facts.package = await packageInfo();
    log(`installed ${JSON.stringify(results.facts.package)}`);
    if (CASE.flow === 'single') await singleFlow(pcA); else if (CASE.flow === 'forget') await forgetFlow(pcA, pcB); else if (CASE.flow === 'c') await cFlow(pcA); else await b2Flow(pcA, pcB);
  } catch (e) {
    failed = e;
    check('the run itself', 'fail', e.stack ?? e.message);
    try { await shot('error'); } catch { /* no screen */ }
    try { log('devtools pages at the error: ' + JSON.stringify((await pages()).map((p) => p.url))); log('devtools socket seen: ' + cdpSeen); } catch { /* none */ }
    for (const f of ['pc-A.log', 'pc-B.log', 'relay.log']) {
      try { fs.writeFileSync(path.join(OUT, `tail-${f}`), scrub(fs.readFileSync(path.join(WORK, f), 'utf8').slice(-6000))); log(`tail ${f}: ${fs.readFileSync(path.join(WORK, f), 'utf8').slice(-700)}`); } catch { /* none */ }
    }
  }
  if (failed && dumps.length) { try { await quietDump('error'); } catch (e) { log('error dump failed: ' + e.message); } }
  let table = [];
  try { table = summarise(); } catch (e) { check('summary of the dumps', 'fail', e.stack); }
  try {
    const text = (await adb('logcat', '-d', '-v', 'time')).stdout;
    fs.writeFileSync(path.join(OUT, 'logcat-app.txt'), scrub(text.split('\n').filter((l) => /autark|AndroidRuntime|chromium|cr_/i.test(l)).slice(-1500).join('\n')));
  } catch { /* no log */ }
  save();
  annotate('checks', results.checks.map((c) => `[${c.status}] ${c.name} :: ${c.detail.slice(0, 600)}`));
  if (table.length) annotate('storage', table);
  if (failed) annotate('last steps', fs.readFileSync(path.join(OUT, 'steps.log'), 'utf8').split('\n').slice(-14));
  for (const child of children) { try { child.kill('SIGKILL'); } catch { /* gone */ } }
  process.exit(failed ? 1 : 0);
}
await main();
