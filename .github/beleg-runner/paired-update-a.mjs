// Runner only: one throwaway company, real Autark pairing, never publishes keys, codes or raw runtime logs.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { updateProof } from './update-stage.mjs';
import { resolve, join } from 'node:path';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const [oldRoot, apk, out] = process.argv.slice(2, 5).map(p => resolve(p));
const lab = process.env.RUNNER_TEMP + '/evidence-lite-update-isolated';
const data = lab + '/data';
const home = lab + '/home';
const pkg = 'com.teydralab.autark.android';
const activity = pkg + '/.MainActivity';
const procs = new Set();
let phase = 'old-pc';
let base;
mkdirSync(home, { recursive: true });
mkdirSync(data, { recursive: true });
mkdirSync(out, { recursive: true });
const log = (s) => console.log(s);

function adb(...args) {
  try {
    return execFileSync('adb', ['-s', 'emulator-5554', ...args],
      { timeout: 25000, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    throw new Error('ADB setup or observation failed');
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
  const consume = (line) => {
    if (line.startsWith('{"port":')) { try { ready = JSON.parse(line); } catch {} }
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
    let f; try { f = JSON.parse(data); } catch { return; }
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
  return { call, stop: async () => { ws.close(); await stop(child); log(`[PC] ${name} core stopped`); } };
}

try {
  base = await pc(oldRoot, '0.3.27');
  await base.call('settings.update', { onboarding: { completed: true, step: 'done' }, devices: { findable: true, rtc: false } });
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
  adb('install', apk);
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
  const routes = [['deep link', deep, self.myId || self.remoteId], ['native code form', manual, self.remoteId || self.myId]];
  for (const [label, pair, code] of routes) {
    if (!code) continue;
    log('[adb setup] pairing route: ' + label);
    try {
      await pair(code);
      incoming = await incomingFor(26000);
      if (incoming) break;
    } catch {
      log('[pairing] normal UI route did not complete');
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
  await base.call('remote.decide', { id: incoming.id, accept: true });
  await waitFor(async () => {
    return (await base.call('devices.list')).find(d => d.kind === 'phone' && d.status === 'online' && d.id === incoming.deviceId);
  }, 'paired phone never online on 0.3.27');
  log('[Autark] normal pairing: matched codes, PC approved, original phone online');
  // Do not archive either pairing UI, even after the PC approved. The phone may still be rendering it.
  await waitFor(() => {
    try { return !confirmationUi.test(xml()); } catch { return false; }
  }, 'phone has not left pairing screen', 30000);
  phase = 'update';
  await updateProof({ adb, xml, out });
  log('[update] observation completed');
} catch {
  log('[FAIL] phase=' + phase);
  process.exitCode = 1;
} finally {
  if (base) await base.stop();
  for (const child of procs) await stop(child);
}
