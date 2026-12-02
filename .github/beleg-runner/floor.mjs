// Runner only: one throwaway company, real Autark pairing, never publishes keys, codes or raw runtime logs.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, appendFileSync } from 'node:fs';
import { deviceProof } from './device.mjs';
import { resolve, join } from 'node:path';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const stage = process.argv[6] ?? 'floor';
const [oldRoot, newRoot, apk, out] = process.argv.slice(2, 6).map(p => resolve(p));
const lab = process.env.RUNNER_TEMP + '/evidence-' + stage + '-isolated';
const data = lab + '/data';
const home = lab + '/home';
const pkg = 'com.teydralab.autark.android';
const activity = pkg + '/.MainActivity';
const procs = new Set();
const hint = /Update Autark on this phone\s*\(app too old for this PC\)/i;
const pairAgain = /pair\s+again/i;
let phase = 'init';
mkdirSync(home, { recursive: true });
mkdirSync(data, { recursive: true });
mkdirSync(out, { recursive: true });
const log = (s) => { console.log(s); appendFileSync(join(out, 'steps.log'), s + '\n'); };

function adb(...args) {
  try {
    return execFileSync('adb', ['-s', 'emulator-5554', ...args],
      { timeout: 25000, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    // The full-size PNG of Android's photographic lock screen can exceed Node's default 1 MiB.
    const action = args[0] === 'exec-out' && args[1] === 'screencap' ? 'screencap' : args[0];
    const reason = typeof error.code === 'string' && /^[A-Z0-9_]+$/.test(error.code) ? error.code : `exit-${error.status ?? 'unknown'}`;
    throw new Error(`emulator observation/setup ${action}: ${reason}`);
  }
}
function xml() {
  adb('shell', 'rm', '-f', '/data/local/tmp/evidence-window.xml');
  adb('shell', 'uiautomator', 'dump', '/data/local/tmp/evidence-window.xml');
  return adb('exec-out', 'cat', '/data/local/tmp/evidence-window.xml').toString();
}
function clickButton(raw, text) {
  for (const tag of raw.match(/<node\b[^>]+>/g) ?? []) {
    if ((!tag.includes(`text="${text}"`) && !tag.includes(`content-desc="${text}"`)) || tag.includes('enabled="false"')) continue;
    const b = tag.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (!b) continue;
    const [, x, y, x2, y2] = b.map(Number);
    adb('shell', 'input', 'tap', String((x + x2) >> 1), String((y + y2) >> 1));
    return true;
  }
  return false;
}
const shot = () => adb('exec-out', 'screencap', '-p');
function ocr(png) {
  return execFileSync('tesseract', ['stdin', 'stdout', '--psm', '11'], { input: png, timeout: 10000, stdio: ['pipe', 'pipe', 'ignore'] })
    .toString().replace(/\s+/g, ' ').trim();
}
async function waitFor(fn, why, ms = 75000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const value = await fn();
    if (value) return value;
    await sleep(350);
  }
  throw new Error(why);
}
async function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exit = once(child, 'exit');
  child.kill('SIGTERM');
  await Promise.race([exit, sleep(6000, null, { ref: false })]);
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL');
    await exit;
  }
}
async function pc(root, name) {
  // Explicit allowlist, separate home & data, no GH/API/project credentials passed to the runtime.
  const child = spawn(process.execPath, ['app/runtime-cli.mjs', '--data', data, '--workspace', lab + '/workspace', '--peer', 'lan', '--port', '0', '--fake', '--log'], {
    cwd: join(root, 'apps/desktop'),
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { HOME: home, XDG_CONFIG_HOME: home, XDG_DATA_HOME: home, PATH: '/usr/bin:/bin', LANG: 'C.UTF-8', WORKFORCE_DISCOVERY_TARGETS: '127.0.0.77', WORKFORCE_ADB: 'none' },
  });
  procs.add(child);
  let ready;
  let floors = 0;
  const floorTime = [];
  let relayLog = false;
  const consume = (line) => {
    if (line.startsWith('{"port":')) ready = JSON.parse(line);
    if (line.includes('phone app too old for this PC')) { floors++; floorTime.push(performance.now()); }
    if (line.includes('rendezvous') && /ready|connected/.test(line)) relayLog = true;
  };
  createInterface({ input: child.stdout }).on('line', consume);
  createInterface({ input: child.stderr }).on('line', consume);
  await waitFor(() => {
    if (child.exitCode !== null) throw new Error(`${name} exited ${child.exitCode} before start`);
    return ready;
  }, name + ' did not start', 30000);
  const ws = new WebSocket(`ws://127.0.0.1:${ready.port}/ws`);
  await new Promise((ok, no) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', no, { once: true }); });
  const pending = new Map();
  let next = 1;
  ws.addEventListener('message', ({ data }) => {
    const f = JSON.parse(data);
    pending.get(f.id)?.(f);
  });
  ws.send(JSON.stringify({ protocol: 1, token: ready.token, client: 'cli' }));
  const call = (method, params) => new Promise((ok, no) => {
    const id = next++;
    const timer = setTimeout(() => { pending.delete(id); no(new Error('RPC timed out: ' + method)); }, method === 'companies.tool' ? 35000 : 8000);
    pending.set(id, (f) => {
      clearTimeout(timer);
      pending.delete(id);
      // Do not publish arbitrary remote/server output.
      if (f.error) no(new Error(`RPC rejected: ${method} (${f.error.code})`));
      else ok(f.result);
    });
    ws.send(JSON.stringify({ id, method, params }));
  });
  log(`[PC] ${name} core started (--fake, fresh home); no token recorded`);
  return { call, floors: () => floors, floorTime, relayLog: () => relayLog, stop: async () => { ws.close(); await stop(child); log(`[PC] ${name} core stopped`); } };
}

try {
  phase = 'old-pc';
  const base = await pc(oldRoot, stage === 'floor' ? '0.3.27' : '0.3.28');
  await base.call('settings.update', { onboarding: { completed: true, step: 'done' }, devices: { findable: true, rtc: false }, ...(stage === 'floor' ? {} : { security: { mode: 'trust', phone: 'yes' } }) });
  const self = await waitFor(async () => {
    const s = (await base.call('remote.state')).self;
    return s.findable && (s.myId || s.remoteId) && s;
  }, 'throwaway owner has no findable ID');
  phase = 'relay';
  await waitFor(async () => (await base.call('remote.relay')).status === 'connected',
    'relay did not accept the PC connection', 50000);
  log('[PC] relay connection reported connected before pairing');
  // Relay registrations that follow onboarding get time to propagate before the first lookup.
  await sleep(3500);
  phase = 'pair';
  log('[adb setup] install unmodified APK');
  adb('install', '-g', apk);
  const doc = () => { try { return xml(); } catch { return ''; } };
  const submit = () => waitFor(() => clickButton(doc(), 'Connect'), 'normal Connect button absent', 15000);
  async function incomingFor(ms) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const requests = (await base.call('remote.state')).incoming;
      const r = requests.find(r => (r.role === 'phone' || r.deviceKind === 'phone') && /sdk|pixel|google|aosp/i.test(r.name));
      if (r) return r;
      await sleep(450);
    }
    const raw = doc();
    const relay = await base.call('remote.relay');
    const app = /No PC with this Remote ID is online|No device with this code is online/i.test(raw) ? 'pc-not-found'
      : /Finding (?:the PC|a device)/i.test(raw) ? 'finding'
      : /Accept on|accept it where the same code shows/i.test(raw) ? 'waiting-approval'
      : /timeout|timed out|not reachable|connection failed|can.t reach/i.test(raw) ? 'connect-failed'
      : /text="Connect"/.test(raw) ? 'back-on-code-entry'
      : /Enter (?:the|a) code instead/.test(raw) ? 'launcher-pair-screen'
      : /Tasks.*Chats.*Team/i.test(raw) ? 'task-page'
      : /keeps stopping|isn.t responding/i.test(raw) ? 'android-app-error'
      : !raw ? 'no-accessibility-tree' : 'other';
    log(`[Autark pairing diagnostics] pc-relay=${relay.status}; held=${relay.held ?? 'no'}; phone=${app}; incoming-count=${(await base.call('remote.state')).incoming.length}`);
    return null;
  }
  const launch = () => adb('shell', 'am', 'start', '-W', '-a', 'android.intent.action.MAIN', '-n', activity);
  const field = () => {
    const tag = (doc().match(/<node\b[^>]+>/g) ?? []).find(n => n.includes('class="android.widget.EditText"') && n.includes(pkg));
    const b = tag?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    return b?.slice(1).map(Number);
  };
  async function manual(code) {
    adb('shell', 'am', 'force-stop', pkg);
    launch();
    await waitFor(() => {
      const raw = doc();
      return clickButton(raw, 'Enter the code instead') || clickButton(raw, 'Enter a code instead');
    }, 'manual entry button absent', 20000);
    const [x,y,x2,y2] = await waitFor(field, 'manual entry field absent', 15000);
    adb('shell', 'input', 'tap', String((x+x2)>>1), String((y+y2)>>1));
    adb('shell', 'input', 'text', code);
    await submit();
  }
  async function deep(code) {
    adb('shell', 'am', 'force-stop', pkg);
    adb('shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', `https://openautark.com/pair/#${code}`, '-n', activity);
    await submit();
  }
  let incoming;
  const routes = stage === 'floor'
    ? [['deep link', deep, self.myId || self.remoteId], ['native code form', manual, self.remoteId || self.myId]]
    : [['native code form', manual, self.myId], ['deep link', deep, self.companyId || self.myId]];
  for (const [label, pair, code] of routes) {
    if (!code) continue;
    log('[adb setup] pairing route: ' + label);
    try {
      await pair(code);
      incoming = await incomingFor(26000);
      if (incoming) break;
    } catch (e) {
      const safe = /^(normal Connect|manual entry)/.test(e.message) ? e.message : e.name;
      log('[Autark pairing diagnostics] UI preparation failed: ' + safe);
    }
  }
  if (!incoming) throw new Error('no emulator request through relay after both pairing routes');
  const confirmationUi = /Accept on|accept it where the same code shows/i;
  await waitFor(() => {
    const raw = doc();
    // Match the exact node value, not arbitrary 4 digits appearing in another field.
    return confirmationUi.test(raw) && !!incoming.code &&
      (raw.match(/text="[^"]*"/g) ?? []).some(value => value.slice(6, -1).replace(/\s/g, '') === incoming.code);
  }, 'two-screen pairing code did not match', 20000);
  await base.call('remote.decide', { id: incoming.id, accept: true, ...(stage === 'floor' ? {} : { name: 'Disposable Pixel', ...(incoming.kind === 'company' ? { user: self.user ?? 1 } : {}) }) });
  const phone = await waitFor(async () => {
    return (await base.call('devices.list')).find(d => d.kind === 'phone' && d.status === 'online' && d.id === incoming.deviceId);
  }, 'paired phone never online on 0.3.27');
  log('[Autark] normal pairing: matched codes, PC approved, original phone online');
  // Do not archive either pairing UI, even after the PC approved. The phone may still be rendering it.
  await waitFor(() => {
    try { return !confirmationUi.test(xml()); } catch { return false; }
  }, 'phone has not left pairing screen', 30000);
  if (stage !== 'floor') {
    phase = stage;
    await deviceProof({ pc: base, phone, adb, xml, clickButton, shot, waitFor, log, out }, stage);
  } else {
    adb('shell', 'am', 'force-stop', pkg);
    await base.stop();
    phase = 'upgrade-pc';
    const upgraded = await pc(newRoot, '939be528');
    const same = (await upgraded.call('devices.list')).some(d => d.kind === 'phone' && d.id === phone.id && d.status !== 'revoked');
    log(`[PC] upgrade preserved original phone device row: ${same}`);
    assert(same, 'migrated PC did not retain paired phone row');
    await waitFor(async () => (await upgraded.call('remote.relay')).status === 'connected', 'relay did not accept the upgraded PC connection', 50000);
    await sleep(3000);
    phase = 'five-cold-starts';
    const measured = [];
    for (let i = 1; i <= 5; i++) {
      adb('shell', 'am', 'force-stop', pkg);
      await sleep(2500);
      const before = upgraded.floors();
      const start = performance.now();
      const launch = spawn('adb', ['-s', 'emulator-5554', 'shell', 'am', 'start', '-n', activity], { stdio: 'ignore' });
      const launched = once(launch, 'exit');
      const frames = [];
      while (performance.now() - start < 6000) {
        try {
          const png = shot();
          if (png.length > 100 && png[0] === 137 && png[1] === 80) frames.push({ ms: Math.round(performance.now() - start), png });
        } catch { /* a launching Android surface can be briefly unavailable */ }
        await sleep(125);
      }
      assert.equal((await launched)[0], 0, 'Android launch command failed');
      const scanned = frames.flatMap(({ms, png}) => { try { return [{ ms, png, text: ocr(png) }]; } catch { return []; } });
      const first = scanned.find(f => hint.test(f.text));
      const refused = scanned.find(f => pairAgain.test(f.text));
      const last = scanned.at(-1);
      // Exact samples around the criterion + first appearance + terminal frame, no raw pairing UI.
      const save = (f, name) => { if (f) writeFileSync(join(out, `trial-${i}-${name}-${f.ms}ms.png`), f.png); };
      const firstNative = scanned.find(f => /Autark 0\.3\.28 is available|\bTasks\b.*\bChats\b/i.test(f.text));
      const firstPage = scanned.find(f => /\bTasks\b.*\bChats\b.*\bTeam\b/i.test(f.text));
      save(firstNative, 'first-native');
      save(firstPage, 'first-page');
      save(first, 'first-hint'); save(refused, 'pair-again'); save(last, 'last');
      save(scanned.findLast(f => f.ms <= 3000), 'deadline');
      const floors = upgraded.floors() - before;
      measured.push({ trial: i, firstHintMs: first?.ms ?? null, firstNativeMs: firstNative?.ms ?? null, firstPageMs: firstPage?.ms ?? null,
        fromNativeMs: first && firstNative ? first.ms - firstNative.ms : null,
        fromPageMs: first && firstPage ? first.ms - firstPage.ms : null,
        firstFloorLogMs: floors ? Math.round(upgraded.floorTime[before] - start) : null,
        pairAgain: Boolean(refused), floorLogCount: floors });
      log(`[Autark UI observed with adb screencap] ${JSON.stringify(measured.at(-1))}`);
      writeFileSync(join(out, 'floor.json'), JSON.stringify(measured, null, 2));
    }
    await upgraded.stop();
    assert(measured.every(f => f.firstHintMs !== null && f.firstHintMs <= 3000 && !f.pairAgain && f.floorLogCount > 0),
      '5/5 timed floor criterion not met');
  }
} catch (error) {
  const allowed = /^(RPC |two-screen |no emulator |normal Connect |paired phone |migrated PC |5\/5 |throwaway owner |relay did not |manual entry |phone has not |phone use not |tool error: |app swipe |wakeup |right pattern |emulator fixture |emulator observation\/setup |screen did not |display is |unlock criteria |bubble |0\.3\.2[78] |939be528 )/;
  log(`[FAIL] phase=${phase}: ${allowed.test(error.message) ? error.message : error.name}`);
  // Before pairing completes, the display can show a transient code: never archive it.
  if (phase === 'five-cold-starts' || phase === 'unlock' || phase === 'bubble') {
    try { writeFileSync(join(out, 'failure.png'), shot()); } catch {}
  }
  process.exitCode = 1;
} finally {
  for (const child of procs) await stop(child);
  log('[PC] all owned runtime processes stopped');
}
