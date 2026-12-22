// The phone of join.mjs as a person has it: the app in a running emulator, its own page, the switch tapped there, Android around it.
// The page is reached over the WebView's DevTools (TestPhoneReceiver opens them, build type phonepc only) and used by touch at the
// place where the thing is drawn. An emulator's WebView can be too old for Autark's page (PAGE_FROM; a real phone's comes from the
// store): there the same receiver flips the switch, and what is shown is what Android itself shows.
// The meeting server and the model lie on the same loopback address in the emulator as outside it (adb reverse); the meeting server
// goes through a pipe of its own, so that the network can be cut in the middle of a connection.
// Owns: installing, pairing, tapping, the pictures, reading the phone's Linux as root. Never: what must hold (join.mjs says that).

import { execFile, execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { clip, rpcTo, sleep } from './stand-in.mjs';

const APP = 'com.teydralab.autark.android.phonepc';
const ACTIVITY = `${APP}/com.teydralab.autark.android.MainActivity`;
const RECEIVER = `${APP}/com.teydralab.autark.android.TestPhoneReceiver`;
const PRIVATE = `/data/data/${APP}/no_backup/phonepc`;
const PAGE_FROM = 111; // the page is built for chrome140; its style sheets need nesting and layers, the scripts class blocks
const TITLE = 'This phone as a PC';

const run = (args, ms = 120_000) => new Promise((resolve, reject) => {
  execFile('adb', args, { timeout: ms, maxBuffer: 64 << 20, encoding: 'buffer' }, (error, stdout, stderr) => {
    // never the whole line: a code can stand in it
    if (error) reject(new Error(`adb ${args.slice(0, 2).join(' ').slice(0, 60)}: ${clip(String(stderr) || String(stdout) || (error.killed ? `no end within ${ms / 1000} s` : `exit ${error.code}`), 400)}`)); else resolve(stdout);
  });
});
const adb = async (...args) => String(await run(args)).trim();
const shell = (line, ms) => run(['shell', line], ms).then((out) => String(out).replaceAll('\r', '').trim());
/** The same for a look where finding nothing is an answer (grep and pidof end with 1 then). */
const look = (line, ms) => shell(`${line}; true`, ms);
const quoted = (text) => `'${String(text).replaceAll("'", "'\\''")}'`;

/** The meeting server's way to the phone; `cut` drops every connection and takes no new one. */
class Cable {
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

/** Autark's page in the app's WebView. */
class Page {
  static async open(until) {
    const pid = await until(() => shell(`pidof ${APP}`), (text) => /^\d+$/.test(text), 'the app’s process', 30_000);
    const port = await adb('forward', 'tcp:0', `localabstract:webview_devtools_remote_${pid}`);
    const target = await until(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((entry) => entry.type === 'page' && /^http/.test(entry.url)), (found) => Boolean(found?.webSocketDebuggerUrl), 'the page in the WebView', 60_000);
    const page = new Page();
    page.waiting = new Map(); page.next = 1; page.errors = [];
    page.socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { page.socket.onopen = resolve; page.socket.onerror = () => reject(new Error('the page’s DevTools did not open')); });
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
    return new Promise((resolve, reject) => { this.waiting.set(id, { resolve, reject }); this.socket.send(JSON.stringify({ id, method, params })); });
  }
  async eval(expression) {
    const { result, exceptionDetails } = await this.ask('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(clip(exceptionDetails.exception?.description ?? exceptionDetails.text, 300));
    return result.value;
  }
  text() { return this.eval('document.body.innerText'); }
  go(hash) { return this.eval(`void (location.hash = ${JSON.stringify(hash)})`); }
  /** Where that button, switch or menu item is on the screen and whether a finger would hit it. */
  find(role, name) {
    return this.eval(`(() => {
      const named = (el) => (el.getAttribute('aria-label') || el.textContent).trim() === ${JSON.stringify(name)};
      const el = [...document.querySelectorAll(${JSON.stringify(role === 'button' ? 'button:not([role])' : `[role="${role}"]`)})].find((one) => named(one) && one.getClientRects().length && !one.disabled);
      if (!el) return null;
      const seen = el.getBoundingClientRect();
      if (seen.top < 80 || seen.bottom > innerHeight - 80) el.scrollIntoView({ block: 'center' });
      const box = el.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
      return { x, y, hit: el.contains(document.elementFromPoint(x, y)), checked: el.getAttribute('aria-checked') };
    })()`);
  }
  async tap(x, y) {
    await this.ask('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await sleep(60);
    await this.ask('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  close() { this.socket.close(); }
}

export class EmulatorPhone {
  constructor({ apk, out, log, fact, until, relayPort }) {
    Object.assign(this, { apk, out, log, fact, until, relayPort });
    this.dir = '/root/autark-proof'; this.machine = 'tail -n 2 /etc/os-release'; this.pictures = 0; this.told = 0;
    this.cable = new Cable(relayPort);
  }

  // ---- the app ----------------------------------------------------------------------------------------------------------

  /** Root's word to TestPhoneReceiver; the answer is its line in the log. */
  async tell(what, extras = {}, done = () => true, ms = 30_000) {
    const no = ++this.told;
    await shell(`am broadcast -n ${RECEIVER} --ei no ${no} --es do ${what}${Object.entries(extras).map(([key, value]) => ` --es ${key} ${quoted(value)}`).join('')}`);
    const line = new RegExp(`TestPhone: ${no} (.*)$`, 'gm');
    const answer = await this.until(async () => [...(await shell('logcat -d -s TestPhone')).matchAll(line)].map((match) => match[1]).at(-1), (said) => typeof said === 'string' && done(said), `the app’s answer to "${what}"`, ms, 1000);
    if (answer.startsWith('failed')) throw new Error(`${what}: ${answer}`);
    return answer;
  }
  /** What the app tells its page about the switch. */
  async state() { return JSON.parse(await this.tell('state')); }

  async open() {
    await shell(`am start -W -n ${ACTIVITY}`);
    if (!this.withPage) return;
    await this.tell('devtools');
    this.page?.close();
    this.page = await Page.open(this.until);
  }
  async openSettings() {
    await this.open();
    if (!this.withPage) return;
    await this.until(() => this.page.text(), (text) => typeof text === 'string' && text.trim().length > 20, 'Autark’s page to show something', 90_000);
    await this.page.go('#/settings/devices');
    await this.until(() => this.page.text(), (text) => text?.includes?.(TITLE), `the row "${TITLE}"`, 60_000);
  }
  async picture(name) {
    const file = path.join(this.out, `${String(++this.pictures).padStart(2, '0')}-${name}.png`);
    try { writeFileSync(file, await run(['exec-out', 'screencap', '-p'], 30_000)); } catch (error) { this.log(`no picture ${name}: ${error.message}`); }
  }
  /** Taps what a person would tap, once it is there and nothing lies over it. */
  async tap(role, name) {
    await this.until(() => this.page.find(role, name), (at) => at?.hit, `${role} "${name}" to tap`, 30_000);
    await sleep(400); // a sheet that slides in is somewhere else a moment later
    const at = await this.page.find(role, name);
    await this.page.tap(at.x, at.y);
  }
  /** The row's own lines, without the rest of the page. */
  row() { return this.page.eval(`(() => { const el = document.querySelector('[role="switch"][aria-label="${TITLE}"]') ?? [...document.querySelectorAll('button')].find((one) => one.getAttribute('aria-label') === 'More for ${TITLE}'); let box = el; while (box && !box.innerText.includes('${TITLE}')) box = box.parentElement; return box?.innerText.replace(/\\s+/g, ' ').trim() ?? null; })()`); }
  async failed(title) {
    await this.picture(`failed-${title.replace(/[^a-z]+/gi, '-').toLowerCase()}`);
    const kept = [];
    try { kept.push(`page: ${this.page ? await this.page.text() : 'none'}`, `errors on the page: ${JSON.stringify(this.page?.errors ?? [])}`); } catch (error) { kept.push(`page: ${error.message}`); }
    kept.push(await look(`dumpsys activity services ${APP} | head -60; ps -A -o USER,PID,PPID,ARGS | grep -E 'proot|runtime-cli|${APP}' | grep -v grep; tail -n 60 ${PRIVATE}/logs/runtime.log 2>/dev/null; logcat -d -t 150 -s PhonePc AndroidRuntime ActivityManager`).catch((error) => error.message));
    writeFileSync(path.join(this.out, `failed-${this.pictures}.txt`), kept.join('\n\n'));
    this.log(clip(kept.join('\n'), 6000));
  }

  // ---- join.mjs's steps -------------------------------------------------------------------------------------------------

  async prepare(pc, modelPort) {
    this.modelPort = modelPort; this.cablePort = await this.cable.listen();
    await adb('install', '-r', this.apk);
    await adb('logcat', '-G', '8M');
    await this.asRoot();
    await shell(`pm grant ${APP} android.permission.POST_NOTIFICATIONS`).catch(() => undefined);
    const webview = /Current WebView package.*\(([^,]+), (\d+)\.([\d.]+)/.exec(await shell('dumpsys webviewupdate'));
    this.withPage = Number(webview?.[2]) >= PAGE_FROM;
    this.fact(`Android ${await shell('getprop ro.build.version.release')} (API ${await shell('getprop ro.build.version.sdk')}), WebView ${webview?.[2] ?? 'unknown'}: ${this.withPage ? 'the switch is tapped on Autark’s page' : 'too old for Autark’s page, the switch is flipped behind it'}`);
    const relay = `ws://127.0.0.1:${this.relayPort}`;
    await shell(`am start -W -n ${ACTIVITY}`);
    const paired = this.tell('pair', { relay, code: (await pc.call('remote.state')).self.myId }, (said) => said !== 'waits', 120_000);
    let accepted = false;
    paired.then(() => { accepted = true; }, () => { accepted = true; });
    while (!accepted) {
      for (const asks of (await pc.call('remote.state')).incoming ?? []) await pc.call('remote.decide', { id: asks.id, accept: true }).catch((error) => this.log(`not accepted yet: ${error.message}`));
      await sleep(1000);
    }
    await paired;
    await shell(`am force-stop ${APP}`);
    await this.openSettings();
    await sleep(5000); // time for anything that would start by itself
    const untouched = (await look(`ls ${PRIVATE} 2>/dev/null; dumpsys activity services ${APP} | grep -c 'ServiceRecord.*PhonePcService'; ps -A -o ARGS | grep -c '[p]root'`)).split('\n').join(', ');
    this.fact(`paired, the switch not touched: the app's folder for it, its service and its processes: ${untouched === '0, 0' ? 'none of them exists' : untouched}`);
    if (untouched !== '0, 0') throw new Error('something of the phone’s PC is there before anybody turned it on');
    this.name = (await this.state()).name;
    await this.picture('switch-off');
    if (this.withPage) {
      this.fact(`the row says: ${await this.row()}`);
      await this.tap('button', `More for ${TITLE}`); await this.tap('menuitem', 'Licences');
      const shown = await this.until(() => shell('dumpsys activity activities | grep -E "ResumedActivity" | head -1'), (text) => text.includes('LicencesActivity'), 'the licences on the screen', 20_000).catch((error) => { throw new Error(`Licences: ${error.message}`); });
      await sleep(1500); await this.picture('licences'); this.log(shown);
      await shell('input keyevent BACK');
      this.fact('Licences opens before anything is downloaded');
    }
    await this.tell('relay', { relay });
  }
  async asRoot() {
    for (let tries = 1; ; tries++) { // a device just started may drop the connection once ('unable to connect for root: closed')
      try { await adb('root'); break; } catch (error) { if (tries === 10) throw error; await sleep(3000); await adb('wait-for-device'); }
    }
    await sleep(3000); await adb('wait-for-device');
    await adb('reverse', `tcp:${this.relayPort}`, `tcp:${this.cablePort}`);
    await adb('reverse', `tcp:${this.modelPort}`, `tcp:${this.modelPort}`);
  }
  /** Bytes the app and its Linux received, by Android's own count, and the whole device over its networks (loopback left out). */
  async received() { return { app: Number(await this.tell('received')), device: await this.deviceReceived() }; }
  async deviceReceived() { return (await shell('cat /proc/net/dev')).split('\n').map((line) => /^\s*([^:\s]+):\s*(\d+)/.exec(line)).filter((match) => match && match[1] !== 'lo').reduce((sum, match) => sum + Number(match[2]), 0); }

  async switchOn(pc) {
    const before = await this.received(), began = Date.now();
    if (this.withPage) {
      await this.tap('switch', TITLE);
      await this.until(() => this.page.text(), (text) => text?.includes?.('Use this phone as a PC?'), 'the question', 15_000);
      await this.picture('question');
      const asked = await this.page.text();
      this.fact(`it asks first: ${clip(asked.slice(asked.indexOf('Use this phone as a PC?')).split('\n').filter(Boolean).slice(0, 2).join(' – '), 400)}`);
      await this.tap('button', 'Turn on');
    } else await this.tell('on', { code: (await pc.call('remote.invite', { role: 'own', name: this.name })).code });
    const seen = [];
    let shot = false;
    await this.until(async () => {
      const state = await this.state(), says = this.withPage ? await this.row() : `${state.state}${state.step ? ` ${state.step}` : ''}`;
      const plain = String(says).replace(/ · \d+ %/, '');
      if (seen.at(-1) !== plain) { seen.push(plain); this.log(`   the switch: ${says}`); }
      if (!shot && state.state === 'setup') { shot = true; await this.picture('sets-up'); }
      return state;
    }, (state) => state?.state === 'failed' || state?.state === 'on', 'the switch to say it is on', 600_000, 1500).then((state) => { if (state.state === 'failed') throw new Error(`the switch failed: ${JSON.stringify(state)}`); });
    const size = (await shell(`du -sm ${PRIVATE} ${PRIVATE}/* ${PRIVATE}/root/* ${PRIVATE}/home/.autark/* | sort -rn | head -16`)).replaceAll(`${PRIVATE}/`, '').split('\n').map((line) => line.split(/\s+/).reverse().join(' ')).slice(1);
    const got = await this.received();
    this.fact(`from the tap to "on" ${Math.round((Date.now() - began) / 1000)} s; the app received ${((got.app - before.app) / 1e6).toFixed(1)} MB meanwhile (the whole device ${((got.device - before.device) / 1e6).toFixed(1)}); on the phone's disk ${await shell(`du -sm ${PRIVATE} | cut -f1`)} MB: ${size.join(', ')}`);
    // the public library's catalogue is fetched by the first search for it, not by the switch (runtime/main.ts)
    const catalogue = await look(`ls ${PRIVATE}/home/.autark/library 2>/dev/null`);
    if (catalogue) throw new Error(`the start fetched the library's catalogue: ${catalogue}`);
    this.fact(`on the way the row said: ${seen.map((line) => line.replace(TITLE, '').trim()).join(' | ')}`);
    await sleep(1500); await this.picture('on');
    this.fact(`Android's notice: ${await this.notice()}`);
    this.fact(`listens on the phone: ${await this.listens()}`);
    this.fact(`processes a neighbour could read the code from: ${await this.commandLines()}`);
  }
  async notice() {
    const text = await look(`dumpsys notification --noredact | grep -A 60 'pkg=${APP}' | grep -E 'android.title=|android.text=|actions=|\\[[0-9]\\] "' | head -8`).catch(() => '');
    return clip(text.replace(/\s+/g, ' ').trim() || 'none', 400);
  }
  /** Every port the app's user listens on, from the kernel's tables. */
  async listens() {
    const uid = await shell(`stat -c %u /data/data/${APP}`);
    const rows = (await shell('cat /proc/net/tcp /proc/net/tcp6')).split('\n').map((line) => line.trim().split(/\s+/)).filter((cells) => cells[3] === '0A' && cells[7] === uid);
    const on = (address) => (/^(0100007F|0{24}0100007F|0000000000000000FFFF00000100007F|0{31}1)$/i.test(address) || address === '00000000000000000000000001000000' ? 'loopback' : address);
    return rows.map((cells) => { const [address, port] = cells[1].split(':'); return `${on(address)}:${parseInt(port, 16)}`; }).join(', ') || 'nothing';
  }
  async commandLines() {
    const lines = await look("ps -A -o ARGS | grep '[r]untime-cli'");
    if (/join|code/i.test(lines.replaceAll('--attended', ''))) throw new Error('a code stands in a command line');
    return clip(lines.split('\n').at(-1).replace(/^.*?runtime-cli/, '… runtime-cli'), 200);
  }

  async whileOff() { await this.until(() => this.state(), (state) => state.state === 'off', 'the switch to say it is off', 40_000); }
  async switchOff() {
    if (this.withPage) await this.tap('switch', TITLE); else await this.tell('off');
    await this.whileOff();
    await this.quiet();
    await this.picture('off-again');
    if (this.withPage) this.fact(`off, the row says: ${await this.row()}`);
  }
  /** Nothing of it runs any more. */
  async quiet() {
    await this.until(() => look(`ps -A -o ARGS | grep -cE '[p]root|[r]untime-cli'; dumpsys activity services ${APP} | grep -c 'ServiceRecord.*PhonePcService'`), (text) => text === '0\n0', 'its processes and its service to end', 30_000);
  }
  async switchOnAgain() {
    if (this.withPage) await this.tap('switch', TITLE); else await this.tell('on');
    await this.isOn();
  }
  async isOn(ms = 120_000) { await this.until(() => this.state(), (state) => state.state === 'on', 'the switch to say it is on', ms, 1000); }

  async rpc() {
    const { port, token } = JSON.parse(await adb('exec-out', `cat ${PRIVATE}/home/.autark/runtime.json`));
    return rpcTo(Number(await adb('forward', 'tcp:0', `tcp:${port}`)), token);
  }
  /** What that file holds; undefined when there is none: `exec-out` hands over an error's words like a file's, so the shell says first. */
  readFile(name) {
    const said = String(execFileSync('adb', ['exec-out', `f=${PRIVATE}/home/autark-proof/${name}; if [ -f "$f" ]; then echo there; cat "$f"; else echo none; fi`]));
    if (!/^(?:there|none)\r?\n/.test(said)) throw new Error(`reading ${name} on the phone: ${clip(said, 200)}`);
    return said.startsWith('there') ? said.slice(said.indexOf('\n') + 1) : undefined;
  }

  /** The company's only other PC is off: what Devices shows then. Whether the page still gets through is told by `shows`, with a
   *  message that was written meanwhile. */
  async withPcOff() {
    if (!this.withPage) return;
    await this.page.go('#/settings/devices'); await sleep(5000);
    await this.picture('pc-off-devices');
    this.fact(`with the PC off for a few seconds the app's page shows under Devices: ${clip((await this.page.text().catch((error) => error.message)).replace(/\s+/g, ' '), 600)}`);
  }
  /** The app's phone use, as a person has it who agreed to its notice and switched it on under Accessibility – and off again. */
  async screenUse(on) {
    if (on) await this.tell('agree');
    await shell(on ? `settings put secure enabled_accessibility_services ${APP}/com.teydralab.autark.android.phoneuse.UseService; settings put secure accessibility_enabled 1`
      : 'settings delete secure enabled_accessibility_services; settings put secure accessibility_enabled 0');
    if (!on) await this.openSettings();
  }
  /** What a person sees in that chat; it is told, not judged. */
  async shows(chat, text, name) {
    if (!this.withPage) return;
    try {
      await this.page.go(`#/chat/${chat}`);
      const shown = await this.until(() => this.page.text(), (all) => all?.includes?.(text), `"${text}" in the chat on the phone`, 60_000);
      await sleep(1500);
      this.fact(`that chat on the phone's page (${name}): … ${clip(shown.slice(Math.max(0, shown.indexOf(text) - 60)).replace(/\s+/g, ' '), 300)}`);
    } catch (error) { this.fact(`that chat on the phone's page (${name}): ${error.message}`); }
    await this.picture(name);
    await this.page.go('#/settings/devices').catch(() => undefined);
  }

  /** What Android and the world do to it: `work(tag)` lets the agent on the phone do a whole turn, asked by the PC. */
  async extra(pc, row, work) {
    const online = (what, ms = 120_000) => this.until(() => pc.phonePc(), (device) => device?.id === row.id && device.status === 'online', what, ms);
    const offline = (what, ms = 120_000) => this.until(() => pc.phonePc(), (device) => device && device.status !== 'online', what, ms);
    const since = (began) => Math.round((Date.now() - began) / 1000);
    const trials = [
      ['app in the background, screen off', async () => {
        await shell('input keyevent HOME'); await sleep(2000); await shell('input keyevent SLEEP'); await sleep(90_000);
        await online('the phone’s PC still online behind a dark screen', 5000);
        this.fact(`app in the background and the screen dark for 90 s: still online; an agent's whole turn there took ${await work('dark')} s`);
      }],
      ['Android’s deep sleep', async () => {
        await shell('dumpsys battery unplug; dumpsys deviceidle force-idle deep');
        const idle = await shell('dumpsys deviceidle get deep');
        await sleep(60_000);
        const status = (await pc.phonePc())?.status;
        try { this.fact(`deep sleep forced (${idle}) for 60 s: the PC sees it ${status}; a whole turn took ${await work('doze')} s`); }
        finally { await shell('dumpsys deviceidle unforce; dumpsys battery reset; input keyevent WAKEUP; wm dismiss-keyguard'); }
        await online('the phone’s PC online after the deep sleep');
      }],
      ['Stop in the notice', async () => {
        const shade = async () => { await shell('cmd statusbar expand-notifications'); await sleep(2500); };
        await shell('input keyevent WAKEUP; wm dismiss-keyguard'); await shade(); await this.picture('notice');
        // among several notices Android shows ours folded, its Stop behind the arrow (22.12.2026, Android 11)
        const middles = (seen, what) => [...seen.matchAll(new RegExp(`${what}[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`, 'gi'))].map(([, ...edges]) => { const [left, top, right, bottom] = edges.map(Number); return { x: (left + right) / 2, y: (top + bottom) / 2 }; });
        const press = (at) => shell(`input tap ${Math.round(at.x)} ${Math.round(at.y)}`);
        const find = async () => {
          const seen = await shell('uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; cat /sdcard/ui.xml');
          const [stop] = middles(seen, 'text="Stop"'); if (stop) return stop;
          const [title] = middles(seen, `text="${TITLE}"`); const away = (at) => Math.abs(at.y - title.y);
          const [arrow] = title ? middles(seen, 'resource-id="android:id/expand_button"').sort((a, b) => away(a) - away(b)) : [];
          // right after a deep sleep Android let the word to open the shade fall (22.12.2026, Android 16): said again
          if (arrow) { await press(arrow); await sleep(1500); } else if (!title) await shade();
        };
        await press(await this.until(find, Boolean, 'the notice’s Stop', 40_000));
        await this.whileOff(); await this.quiet(); await offline('the PC to see it stopped', 60_000);
        await shell('cmd statusbar collapse');
        this.fact('Stop in Android’s notice turns it off: its processes and service end, the PC sees it offline');
        await this.openSettings(); await this.switchOnAgain(); await online('the phone’s PC online after Stop and on again');
      }],
      ['app killed', async () => {
        let began = Date.now();
        await shell(`kill -9 $(pidof ${APP})`);
        await this.until(() => look("ps -A -o ARGS | grep -cE '[p]root|[r]untime-cli'"), (count) => count === '0', 'the runtime to end with the app', 60_000);
        const ended = since(began);
        await offline('the PC to see it gone');
        this.fact(`the app's process killed: its Linux processes were gone after ${ended} s, offline on the PC after ${since(began)} s`);
        began = Date.now();
        await this.openSettings(); await online('the phone’s PC online after the app is open again');
        this.fact(`the app opened again: online after ${since(began)} s, by itself, no code`);
      }],
      ['network gone', async () => {
        let began = Date.now();
        this.cable.cut(true); await shell('svc wifi disable; svc data disable');
        await offline('the PC to see it gone');
        const seen = since(began);
        await sleep(45_000);
        const state = await this.state();
        await this.picture('no-network');
        began = Date.now();
        this.cable.cut(false); await shell('svc wifi enable; svc data enable');
        await online('the phone’s PC online with the network back', 240_000);
        this.fact(`network gone: offline on the PC after ${seen} s, the switch meanwhile says "${state.state}"${state.why ? ` (${state.why})` : ''}; network back: online after ${since(began)} s; a whole turn then took ${await work('network')} s`);
      }],
      ['phone restarted', async () => {
        this.page?.close(); this.page = undefined;
        await adb('reboot'); await sleep(8000);
        await run(['wait-for-device', 'shell', 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 2; done'], 420_000);
        await this.asRoot(); await sleep(20_000);
        const status = (await pc.phonePc())?.status;
        await shell('input keyevent WAKEUP; wm dismiss-keyguard');
        const began = Date.now();
        await this.openSettings(); await online('the phone’s PC online after the restart', 240_000);
        this.fact(`phone restarted: before Autark is opened the PC sees it ${status}; Autark opened once: online after ${since(began)} s, no code`);
      }],
    ];
    const wrong = [];
    for (const [name, trial] of trials) {
      this.log(`-- ${name}`);
      try { await trial(); } catch (error) {
        wrong.push(name); this.fact(`FAILED ${name}: ${clip(error.message, 900)}`); await this.failed(name);
        // the next trial begins from a phone that is as it should be, or says that it cannot
        this.cable.cut(false); await shell('svc wifi enable; svc data enable; dumpsys deviceidle unforce; dumpsys battery reset; input keyevent WAKEUP; wm dismiss-keyguard; cmd statusbar collapse').catch(() => undefined);
        await this.openSettings().catch(() => undefined);
        if ((await this.state().catch(() => ({}))).state !== 'on') await this.switchOnAgain().catch((again) => this.log(`not on again: ${again.message}`));
      }
    }
    if (wrong.length) throw new Error(wrong.join('; '));
  }

  async remove() {
    await this.keepLog();
    if (this.withPage) {
      await this.page.go('#/settings/devices');
      await this.tap('button', `More for ${TITLE}`); await this.tap('menuitem', 'Remove');
      await this.until(() => this.page.text(), (text) => text?.includes?.('Remove it from this phone?'), 'the question', 15_000);
      await this.picture('remove'); await this.tap('button', 'Remove');
    } else await this.tell('remove');
    await this.until(() => this.state(), (state) => state.state === 'off' && !state.joined && !state.installed, 'the switch to be as on the first day', 90_000, 1000);
    await this.quiet();
    const left = await look(`find ${PRIVATE} -type f 2>/dev/null | head -5`);
    this.fact(`removed: files left of it on the phone: ${left || 'none'}`);
    if (/home\//.test(left)) throw new Error('something of the agents’ folder stayed');
    await this.picture('removed');
  }

  /** The log of the phone's runtime; removing takes it with the rest. */
  async keepLog() { const text = await look(`cat ${PRIVATE}/logs/runtime.log 2>/dev/null`).catch(() => ''); if (text) writeFileSync(path.join(this.out, 'runtime.log'), text); }
  async close() {
    await this.keepLog();
    writeFileSync(path.join(this.out, 'logcat.txt'), await run(['logcat', '-d']).catch((error) => Buffer.from(error.message)));
    if (this.page?.errors.length) this.log(`errors on the page: ${this.page.errors.join(' | ')}`);
    this.page?.close(); this.cable.close();
  }
}
