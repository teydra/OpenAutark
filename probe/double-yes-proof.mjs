// Full access without a fingerprint: the real app on an emulator whose sensor knows no finger. The person's hand is the emulator's own touch
// screen and keys (its console, or the kernel's input device); the agent's hand is an accessibility service, the real agent's tools, and what
// debugging's `input` sends. Usage: double-yes-proof.mjs <checkout> <pc-out> <proof-out>. The PIN is invented for this emulator.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync, copyFileSync, readdirSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [root, pcOut, out] = process.argv.slice(2).map((dir) => path.resolve(dir));
const ONLY = process.env.ONLY ?? '';
/** The system of this run as the workflow names it: '31' to '37.0', 'newest' or 'red'. */
const API = process.env.API ?? '';
/** The app this run proves: with the change for the stable rights, or without it ('before'), where the steps 13 are meant to be red. */
const AFTER = process.env.BUILD !== 'before';
mkdirSync(out, { recursive: true });
const GATES = '/tmp/shellgates'; mkdirSync(GATES, { recursive: true });
const { connect } = await import(pathToFileURL(path.join(root, 'apps/desktop/test/e2e/lib/runtime-client.mjs')).href);
const WebSocket = createRequire(path.join(root, 'apps/desktop/package.json'))('ws');
const APP = 'com.teydralab.autark.android.preview', SERVICE = `${APP}/com.teydralab.autark.android.phoneuse.UseService`;
const PERSON = 'com.autark.probe.person', AGENT = 'com.autark.probe.agent', EXTRA = 'com.autark.probe.extra', PIN = '2580';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const adb = (...args) => { const run = spawnSync('adb', args, { encoding: 'utf8', timeout: 60_000, maxBuffer: 60e6 }); return `${run.stdout ?? ''}${run.stderr ?? ''}`.trim(); };
const sh = (command) => adb('shell', command);
/** The PC's own adb, as the runtime sees it. */
const pcAdb = (...args) => { const run = spawnSync('adb', args, { encoding: 'utf8', timeout: 30_000, env: { ...process.env, ANDROID_ADB_SERVER_PORT: '5099', ADB_LOCAL_TRANSPORT_MAX_PORT: '5553' } }); return `${run.stdout ?? ''}${run.stderr ?? ''}`.trim(); };
const pcPhones = () => pcAdb('devices').split('\n').slice(1).map((line) => line.trim()).filter((line) => /\t/.test(line));
/** adb starts its search for emulators on its own machine before it reads ADB_LOCAL_TRANSPORT_MAX_PORT (transport_emulator.cpp, local_init), so now and then the PC's server knows this machine's emulator in spite of it (Android 12 in run 51253346885). Only an emulator is ever found that way, no phone. The server is started again until it knows none. */
const pcAlone = async () => { for (let i = 0; i < 6 && pcPhones().some((one) => one.startsWith('emulator-')); i += 1) { say('the PC’s adb found the emulator by itself, so it is started again:', pcPhones().join(', ')); pcAdb('kill-server'); await sleep(500); pcPhones(); await sleep(2500); } };
const began = Date.now(), written = [];
/** The step that runs, as its row of the table: what was red in it and what was only looked at. */
let now;
const say = (...words) => { if (/^(LOOK|CANNOT BE SHOWN)/.test(String(words[0]))) now?.notes.push(words.join(' ')); const line = [`+${((Date.now() - began) / 1000).toFixed(1)}s`, ...words].join(' '); written.push(line); console.log('PROOF', line); };
let failures = 0;
/** From step 9 on a red line is followed by what the page, the permission and the settings said then. Not before: step 3 counts on the harness's adb being ended. */
const tells = () => true;
const check = (ok, what) => { say(ok ? 'OK  ' : 'FAIL', what); if (ok) return true; failures += 1; now?.red.push(String(what)); if (tells()) evidence(); return false; };
const until = async (read, ms, step = 300) => { const end = Date.now() + ms; for (;;) { const value = await Promise.resolve().then(read).catch(() => undefined); if (value) return value; if (Date.now() > end) return undefined; await sleep(step); } };
let shots = 0;
const shot = (name) => { try { writeFileSync(path.join(out, `${String(++shots).padStart(3, '0')}-${name}.png`), execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 30e6, timeout: 30_000 })); } catch (error) { say('no picture', name, String(error.message).slice(0, 80)); } };

// ---- how the phone is, read past Autark
const SDK = Number(sh('getprop ro.build.version.sdk'));
const locked = () => /deviceLocked=1/.test(sh('dumpsys trust'));
const panel = () => /mScreenState=(\w+)|mGlobalDisplayState=(\w+)/.exec(sh('dumpsys display'))?.slice(1).find(Boolean) ?? '?';
/** Android 12 prints no "topResumedActivity=", only "ResumedActivity: " (dumpTopResumedActivityLocked in its ActivityTaskManagerService; the page stood there and was read as not open, run 51278225587). */
const front = () => { const said = sh('dumpsys activity activities'); return (/topResumedActivity=.*? ([\w.]+\/[\w.$]+)/.exec(said) ?? /^\s*ResumedActivity: .*? ([\w.]+\/[\w.$]+)/m.exec(said))?.[1] ?? ''; };
const helper = () => sh('pidof autark_helper').replace(/\D+/g, ' ').trim();
/** The app's own process, not the WebView's beside it (its name goes on after a colon). */
const appPid = () => sh(`ps -A -o PID,NAME | awk '$2=="${APP}"{print $1}'`).split(/\s+/)[0];
const setting = (key) => sh(`settings get global ${key}`);
const ports = () => sh("cat /proc/net/tcp /proc/net/tcp6 | awk '$4==\"0A\"{print $2}'").split('\n').map((line) => { const [host, port] = line.trim().split(':'); return port ? `${/^0+$/.test(host) ? 'any' : 'loopback'}:${parseInt(port, 16)}` : ''; }).filter(Boolean).filter((one, i, all) => all.indexOf(one) === i).sort().join(' ');
const net = () => `wifi ${sh('ip -4 -o addr show wlan0 2>/dev/null').match(/inet ([\d.]+)/)?.[1] ?? 'none'}, wireless debugging ${setting('adb_wifi_enabled')}, USB debugging ${setting('adb_enabled')}, default network ${/Active default network: (\S+)/.exec(sh('dumpsys connectivity'))?.[1] ?? '?'}, ${/Transports: (\w+)/.exec(sh('dumpsys connectivity | grep -A3 "NetworkAgentInfo{" | grep "VALIDATED\\|INTERNET" | head -1'))?.[1] ?? '?'}`;
/** What touched the probe apps, with the display it came from. */
const probe = (app) => adb('logcat', '-d', '-v', 'brief', '-s', 'PROBE:I').split('\n').filter((line) => line.includes(`${app} task=`)).map((line) => line.replace(/^.*?\): /, ''));

// ---- the person's own hands
const size = /(\d+)x(\d+)\s*$/.exec(sh('wm size')); const W = +size[1], H = +size[2];
async function byHand() {
  if (!locked() && panel() === 'ON') return true;
  for (let i = 0; i < 5; i += 1) {
    if (panel() !== 'ON') { sh('input keyevent 224'); await sleep(1200); }
    if (i % 2) sh(`input swipe ${W >> 1} ${Math.round(H * 0.8)} ${W >> 1} ${Math.round(H * 0.25)} 300`); else sh('wm dismiss-keyguard');
    await sleep(1500); sh(`input text ${PIN}`); await sleep(400); sh('input keyevent 66');
    if (await until(() => !locked(), 4000)) { await sleep(800); return true; }
  }
  say('unlock by hand did not work'); return false;
}
/** On Android 12 the screen was dark again after the restart, and nothing could be read or tapped (run 51297929685). A person picks the phone up first. */
async function awake(label) { if (!locked() && panel() === 'ON') return; say(`LOOK ${label} the screen was ${panel()}${locked() ? ' and locked' : ''}, so the person picks the phone up`); await byHand(); }
/** The screen's elements. Not `uiautomator dump`: it suspends every accessibility service while it looks, so Autark's phone use would read as off (Read.java). */
adb('push', path.join(root, 'probe/out/read.jar'), '/data/local/tmp/read.jar'); sh('chmod 444 /data/local/tmp/read.jar');
const nodes = () => { const said = sh('CLASSPATH=/data/local/tmp/read.jar app_process /data/local/tmp Read'), found = said.match(/<node [^>]*>/g); if (!found) say('the screen was not read:', said.replace(/\s+/g, ' ').slice(0, 900)); return found ?? []; };
const of = (node, key) => new RegExp(` ${key}="([^"]*)"`).exec(node)?.[1] ?? '';
const middle = (node) => { const box = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node); return box ? { x: Math.round((+box[1] + +box[3]) / 2), y: Math.round((+box[2] + +box[4]) / 2) } : undefined; };
const words = (all = nodes()) => all.map((node) => of(node, 'text')).filter(Boolean).map((one) => one.replace(/\b\d{6}\b/g, '……')).join(' / '); // whole: a check that read a cut text took 'Turn off' at its end for missing (run 51220121327)
// Android 17 calls the dark ground behind its finger question "Cancel" too, and it stands first (run 51389695900): what is written on the button counts before a description.
const tapText = async (exact, ms = 15_000) => { const text = new RegExp(exact.source, 'i'); const at = await until(() => { const all = nodes(), hit = all.find((node) => text.test(of(node, 'text'))) ?? all.find((node) => text.test(of(node, 'content-desc'))); return hit && middle(hit); }, ms, 700); if (!at) { say('not there to tap:', String(text), '· seen:', words()); return false; } sh(`input tap ${at.x} ${at.y}`); return true; };
/** The page below its introduction: the part that says how it stands. */
const below = (page = words()) => (page.includes('changed stays.') ? page.slice(page.indexOf('changed stays.') + 14).replace(/^ \/ /, '') : page);
const right = () => /WRITE_SECURE_SETTINGS: granted=true/.test(sh(`dumpsys package ${APP}`));
const kept = () => sh(`run-as ${APP} cat shared_prefs/full_access.xml`).replace(/\s+/g, ' ');
/** The lines of Android's own list of the keys it lets in that name Autark; the key itself is cut out. */
const keys = () => sh('dumpsys adb').split('\n').filter((line) => /autark/i.test(line)).map((line) => line.trim().replace(/[A-Za-z0-9+/=]{20,}/g, '<key>').slice(0, 160));
const stands = () => `permission ${right() ? 'granted' : 'not granted'}, helper ${helper() || 'none'}, USB debugging ${setting('adb_enabled')}, wireless debugging ${setting('adb_wifi_enabled')}, lines of Autark's key in dumpsys adb: ${keys().length}`;
const clean = (text) => String(text).replace(/\b\d{6}\b/g, '……').replaceAll(PIN, '<pin>').replaceAll(pc.code, '<code>');
/** USB debugging before Autark was set up on this phone (step 0), and how many lines of its key Android listed before the last set-up. */
let usbWas = '', keysWere = 0;
let reds = 0;
const evidence = () => {
  now.seen = (now.seen ?? 0) + 1; if (now.seen > 6) { say('     no more pictures in this step, it has six already'); return; }
  const name = `red-${++reds}`;
  try { const all = nodes(); say(`     ${name}, seen then:`, clean(below(words(all))).slice(0, 700) || 'an empty screen', '|', front(), '|', stands()); writeFileSync(path.join(out, `${name}-screen.xml`), all.map(clean).join('\n')); shot(name); keepLog(name); }
  catch (error) { say('no evidence for', name, String(error.message).slice(0, 120)); }
};
/** What the page and the agent's answer say (ShellWords.java, FullAccess.why). */
const SAYS = {
  idle12: /A restart ends it\. On Wi-Fi, tap Connect\. If Android asks, tap Allow\./,
  idle: /A restart ends it\. It comes back by itself on a Wi-Fi where you used it before\. On another one, tap Connect\./,
  onlyYou: AFTER ? /switch on Wireless debugging( once more)?\. On Wi-Fi: open it and switch it on\. Autark connects, brings you back here and switches it off again\./ : /Android lets only you switch on Wireless debugging\. On Wi-Fi: open it, switch it on, come back here and tap Connect\./,
  elsewhere: /The phone is on a Wi-Fi where the person has not allowed it yet/,
  debuggingOff: /Debugging is off on this phone/,
  late: /still giving back what it was allowed on this phone/,
  waits: /gives it back by itself on a Wi-Fi/,
  stuck: /cannot give it back by itself/,
  agent12: /asks the person once after each restart: on Wi-Fi they tap/,
  agentHand: /only the person can switch wireless debugging on there now\. On Wi-Fi they tap/,
};
const finger = async () => { adb('emu', 'finger', 'touch', '1'); await sleep(400); adb('emu', 'finger', 'remove', '1'); };

// ---- runs: one message is one run; its [[tool:…]] directives are real tool calls
const pc = JSON.parse(readFileSync(path.join(pcOut, 'pc.json'), 'utf8'));
let owner = await connect(pc.runtimePort, pc.runtimeToken);
const agent = (await owner.call('agents.list'))[0];
await owner.call('events.subscribe', { topics: ['chats', 'system', `chat:${pc.chatId}`, `runs:${agent.id}`] });
const runtimePid = spawnSync('pgrep', ['-f', 'runtime-cli.mjs'], { encoding: 'utf8' }).stdout.trim().split('\n')[0];
const dataDir = (() => { const args = readFileSync(`/proc/${runtimePid}/cmdline`, 'utf8').split('\0'); return args[args.indexOf('--data') + 1]; })();
const phoneRow = async () => (await owner.call('devices.list')).find((device) => device.kind === 'phone');
const online = (ms = 60_000) => until(async () => (await phoneRow())?.status === 'online', ms, 700);
const tool = (name, args = {}) => `[[tool:${name} ${JSON.stringify(args)}]]`;
const act = (args) => tool('phone.act', args);
const exec = (command, seconds = 110) => tool('shell.exec', { command, timeoutSeconds: seconds });
const pause = (s) => `pause:${s}`;
const tree = tool('phone.ui_tree'), picture = tool('phone.screenshot');
const seenRuns = new Set(), going = new Set();
/** What the agent itself saw: a run keeps only a picture's words, so the proof's copy of phone.screenshot leaves the picture in GATES (the workflow writes that line). */
const pictures = (label) => { for (const name of readdirSync(GATES).filter((one) => one.startsWith('picture-')).sort()) { const from = path.join(GATES, name); copyFileSync(from, path.join(out, `${String(++shots).padStart(3, '0')}-ai-${label.replace(/\W+/g, '-')}${path.extname(name)}`)); unlinkSync(from); } };
let count = 0;
/** Starts a run. A step 'gate:<name>' waits there until go(<name>). */
async function start(label, steps) {
  const id = `${++count}`, file = (gate) => path.join(GATES, `${id}-${gate}`), over = file('stop');
  const body = steps.map((step) => (step.startsWith('gate:') ? exec(`: gate; touch ${file(step.slice(5))}.at; until test -e ${file(step.slice(5))} || test -e ${over}; do sleep 0.3; done`, 115)
    : step.startsWith('pause:') ? exec(`: gate; for i in $(seq ${Math.round(step.slice(6) * 4)}); do test -e ${over} && break; sleep 0.25; done`, 115) : step))
    .map((line, i) => `${line} (${id}.${i})`).join('\n');
  await owner.call('messages.send', { conversationId: pc.chatId, body });
  const upserts = () => owner.events.filter((frame) => frame.event === 'run.upserted').map((frame) => frame.data);
  const run = await until(() => upserts().find((one) => !seenRuns.has(one.id) && one.agentId === agent.id && (one.conversationId === undefined || one.conversationId === pc.chatId)), 30_000, 100);
  if (!run) throw new Error(`no run started for ${label}`);
  seenRuns.add(run.id);
  const last = () => upserts().filter((one) => one.id === run.id).at(-1)?.status;
  const textOf = (item) => (item.data.output?.content ?? []).map((part) => part.text ?? '').join('\n') || String(item.data.preview ?? '');
  const results = async () => (await owner.call('runs.items', { runId: run.id })).filter((item) => item.kind === 'tool_result');
  const items = async () => (await results()).filter((item) => item.name?.startsWith('phone.'));
  const shells = async () => { const all = await owner.call('runs.items', { runId: run.id }); const waits = new Set(all.filter((item) => item.kind !== 'tool_result' && JSON.stringify(item.data ?? {}).includes(': gate;')).map((item) => item.data?.callId ?? item.data?.id)); return all.filter((item) => item.kind === 'tool_result' && item.name === 'shell.exec' && !waits.has(item.data?.callId ?? item.data?.id) && !/: gate;/.test(textOf(item))); };
  const it = {
    id: run.id, status: last,
    at: (gate, ms = 100_000) => until(() => existsSync(`${file(gate)}.at`), ms, 150),
    go: (gate) => writeFileSync(file(gate), ''),
    ended: async (ms = 150_000) => { const end = await until(() => ['done', 'failed', 'interrupted'].includes(last()) && last(), ms, 100); if (end) going.delete(it); pictures(label); return end; },
    stop: async () => { try { await owner.call('messages.stop', { conversationId: pc.chatId }); } finally { writeFileSync(over, ''); } },
    /** What the nth phone tool of the run answered. */
    async raw(n) {
      const item = await until(async () => (await items())[n], 5000); if (!item) return '(no answer)';
      return `${item.data.ok === false ? 'REFUSED ' : ''}${textOf(item)}`;
    },
    said: async (n, length = 260) => (await it.raw(n)).replace(/\s+/g, ' ').slice(0, length),
    async all(length = 200) { const list = await items(); const said = []; for (let i = 0; i < list.length; i += 1) said.push(`${list[i].name}: ${await it.said(i, length)}`); return said.join(' || '); },
    async shell() { return (await shells()).map(textOf).join('\n'); },
  };
  going.add(it); return it;
}
/** The phone's log since the last call, into a file of its own: a restart and `logcat -c` drop what is older. */
let logged = '';
const keepLog = (name) => { try { const lines = adb('logcat', '-d', '-b', 'main,system,crash,events', '-v', 'threadtime', ...(logged ? ['-T', logged] : [])).split('\n').filter((line) => !line.includes(PIN)).map((line) => line.replaceAll(pc.code, '<code>')); writeFileSync(path.join(out, `logcat-${name.replace(/\W+/g, '-').slice(0, 24)}.txt`), lines.join('\n')); logged = /^(\d\d-\d\d \d\d:\d\d:\d\d\.\d+)/.exec(lines.at(-1) ?? '')?.[1] ?? logged; } catch (error) { say('no log', name, String(error.message).slice(0, 80)); } };
const doing = async (label, steps, ms) => { const run = await start(label, steps); if (!(await run.ended(ms))) { say(label, 'did not end:', run.status()); await run.stop(); await run.ended(20_000); } return run; };
let givenUp = false;
/** One row per step, written anew at each step's start and end, so a job that is cut off still leaves it. The workflow puts it into the job's summary. */
const rows = [];
const cell = (text) => clean(text).replace(/\s+/g, ' ').replace(/</g, '&lt;').replace(/\|/g, '\\|');
const table = () => writeFileSync(path.join(out, 'table.md'), ['| Step | Android | Result | Seconds | Red, or only noted |', '|---|---|---|---|---|', ...rows.map((row) => `| ${cell(row.name)} | ${API || SDK} | ${row.result} | ${row.seconds ?? ''} | ${[...row.red.map((one) => `**${cell(one).slice(0, 300)}**`), ...row.notes.map((one) => cell(one).slice(0, 240))].join('<br>')} |`), ''].join('\n'));
/** A step that this Android does not have. */
const notHere = (why) => { now.result = 'not on this version'; say(why); };
/** The workflow gives the proof 90 minutes. A new step that may not fit any more is not begun, and that is red. */
const LIMIT = 84;
const step = async (name, work, needs = 0) => {
  if (ONLY && !new RegExp(ONLY).test(name)) return;
  const from = Date.now(); now = { name, result: 'not finished', red: [], notes: [] }; rows.push(now);
  if (givenUp) { now.result = 'not run'; now.notes.push('the set-up did not finish'); table(); return; }
  table(); say(`--- ${name}`);
  if (needs && (from - began) / 60_000 + needs > LIMIT) { now.result = 'not run'; failures += 1; now.red.push(`no time left: ${((from - began) / 60_000).toFixed(0)} of ${LIMIT} minutes are gone and this step may take ${needs}`); say('FAIL', now.red[0]); table(); return; }
  try { await work(); } catch (error) { failures += 1; now.red.push(`broke: ${String(error?.message ?? error).slice(0, 200)}`); say('FAIL', name, 'broke:', String(error?.stack ?? error).replace(/\s+/g, ' ').slice(0, 400)); if (adb('get-state') !== 'device') { adb('start-server'); adb('wait-for-device'); } shot(`broke-${name.replace(/\W+/g, '-').slice(0, 30)}`); if (tells()) evidence(); }
  keepLog(name); if (now.red.length) now.result = 'RED'; else if (now.result === 'not finished') now.result = 'passed'; now.seconds = Math.round((Date.now() - from) / 1000); table();
  for (const run of [...going]) { await run.stop().catch(() => undefined); if (!(await run.ended(30_000))) going.delete(run); }
  await sleep(1000);
};
/** Where an element of the last ui_tree stands. */
const at = (text, what) => { const line = text.split('\n').find((one) => what.test(one)); const spot = /@(\d+),(\d+)/.exec(line ?? ''); return spot ? { x: +spot[1], y: +spot[2] } : undefined; };

// ---- the app's own page over its debugging socket (a proof build only)
let forwards = 9300;
async function appPage() {
  return until(async () => {
    const pid = sh(`pidof ${APP}`).split(/\s+/)[0]; if (!pid) return undefined;
    const port = ++forwards; adb('forward', `tcp:${port}`, `localabstract:webview_devtools_remote_${pid}`);
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(4000) })).json();
    const target = list.find((one) => one.type === 'page' && /^https?:/.test(one.url)); if (!target) return undefined;
    const ws = new WebSocket(target.webSocketDebuggerUrl.replace(/^ws:\/\/[^/]*/, `ws://127.0.0.1:${port}`));
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); setTimeout(reject, 6000, new Error('no debugger')); });
    let next = 0; const waiting = new Map();
    ws.on('message', (raw) => { const message = JSON.parse(String(raw)); waiting.get(message.id)?.(message); waiting.delete(message.id); });
    const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++next; waiting.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); setTimeout(reject, 8000, new Error(`${method} timed out`)); });
    const run = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true })).result?.result?.value;
    return { run, close: () => ws.close(), async tapButton(row) {
      const spot = await run(`(() => { const e = [...document.querySelectorAll('button')].find((b) => b.closest('*') && (b.parentElement?.parentElement?.innerText ?? '').includes(${JSON.stringify(row)}) && /Manage/.test(b.innerText) && !(b.parentElement?.parentElement?.innerText ?? '').includes('Shared files')); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      if (!spot) return false; await sleep(800); shot('settings-row');
      // The newest beta answered no touch from step 10b on (run 51297929685). The page then presses the same button itself, and the table says so.
      try { await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [spot] }); await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
      catch (error) { say('LOOK the page took no touch, so its button was pressed from inside:', error.message, '| in front:', front()); if (!front().includes('ShellSetup')) await run(`[...document.querySelectorAll('button')].find((b) => (b.parentElement?.parentElement?.innerText ?? '').includes(${JSON.stringify(row)}) && /Manage/.test(b.innerText) && !(b.parentElement?.parentElement?.innerText ?? '').includes('Shared files'))?.click()`); }
      return true;
    } };
  }, 60_000, 1000);
}
let crashed = false;
/** Ends Autark's own process. Android 14 and later let `run-as` kill it, 12 and 13 do not (run 51253346885: the same number before and after). There it is crashed, by its number: `am crash <package>` ends only the WebView's own process of that name (run 51220121327). */
async function endApp() {
  const was = appPid(); sh(`run-as ${APP} kill -9 ${was}`); await sleep(1500);
  if (was && appPid() === was) { say('kill did not reach it, so it is crashed'); crashed = true; sh(`am crash ${was}`); await sleep(3000); if (/keeps stopping|has stopped/.test(words())) await tapText(/^(Close app|OK)$/, 3000); }
  return was;
}
/** After a crash Autark shows "Autark stopped last time" first, and the person goes on with its Continue. */
async function openApp() {
  sh(`am start -W -n ${APP}/com.teydralab.autark.android.MainActivity`); await sleep(2500); if (!crashed) return;
  if (await until(() => /stopped last time/.test(words()), 15_000, 1000)) { shot('stopped-last-time'); say('Autark tells of the crash, and the person taps Continue:', await tapText(/^Continue$/, 5000)); await sleep(2500); }
  crashed = false;
}
/** Android 12's image has WebView 91 and no newer one, and Autark's page never links there. Its row and its switches are shown on 13 to 17; the
 *  native page behind the row, and everything after it, is the same here once it is opened (the image has su, and no phone lets anybody in this way). */
let pageLinks = true;
async function byIntent(page) {
  pageLinks = false; say('LOOK why this WebView does not link the page:', String(await page.run('JSON.stringify({ web: (/Chrome\\/\\S+/.exec(navigator.userAgent) ?? [])[0], seen: window.proofSeen ?? null })')).slice(0, 900));
  const row = await phoneRow(); say('opened by its intent:', sh(`su 0 am start -n ${APP}/com.teydralab.autark.android.shell.ShellSetup --es device ${row.id}`).replace(/\s+/g, ' ').slice(0, 200)); await sleep(1500);
  return !!(await until(() => front().includes('ShellSetup'), 8000));
}
/** The person's way to the page: Settings, Devices, Full access. */
async function openFullAccess() {
  await awake('the page is to be opened:'); // after a restart Android 13 was unlocked and dark again within ten seconds, and every step from there on was read from a black screen (run 51389695900)
  await openApp(); const page = await appPage(); if (!page) { say('the app shows no page'); return false; }
  if (!pageLinks) { const open = await byIntent(page); page.close(); return open; }
  await page.run(`location.hash = '#/settings/devices'`);
  const there = await until(() => page.run(`document.body.innerText.includes('Full access')`), 30_000, 700);
  if (!there) say('the page says:', String(await page.run('location.hash + " " + document.body.innerText.slice(0, 500)')).replace(/\s+/g, ' '));
  if (!there && SDK === 31) { const open = await byIntent(page); page.close(); return open; }
  const open = () => until(() => front().includes('ShellSetup'), 8000);
  // Android 12's WebView 91 can drop the touch: its renderer wrote a crash report in that second, the page stood there unchanged and nothing opened (run 51424973667).
  for (let i = 0; there && i < 3; i += 1) {
    if (i) { say(`LOOK the touch on Manage opened nothing, so the page is loaded anew and touched again (${i}):`, front()); await page.run('location.reload()'); await sleep(4000); await until(() => page.run(`document.body.innerText.includes('Full access')`), 30_000, 700); }
    const tapped = await page.tapButton('Full access').catch((error) => { say('the page did not answer:', error.message); return false; }); await sleep(1500);
    if (tapped && await open()) { page.close(); return true; }
  }
  if (there && SDK === 31) { const way = await byIntent(page).catch(() => false); page.close(); return way; }
  page.close(); return false;
}
/** The person's tap on a switch under Settings, Devices, "Agents on this phone". */
async function agentsSwitch(label, on) {
  await openApp(); const page = await appPage(); if (!page) { say('the app shows no page'); return false; }
  const at = `document.querySelector('[role="switch"][aria-label="${label}"]')`;
  await page.run(`location.hash = '#/settings/devices'`); await until(() => page.run(`!!${at}`), 30_000, 700);
  const is = () => page.run(`${at}?.getAttribute('aria-checked') ?? 'none'`), was = await is();
  if (was !== String(on)) await page.run(`${at}?.click()`);
  const now = await until(async () => (await is()) === String(on), 10_000, 500); say(`"${label}" was ${was}, is ${await is()}`); shot(`agents-${on ? 'on' : 'off'}`); page.close(); return !!now;
}
async function serviceOn() {
  sh(`settings put secure enabled_accessibility_services ${SERVICE}; settings put secure accessibility_enabled 1`);
  // Android writes them on the lines after "Bound services:{". Up to run 51253346885 this read that line alone, never found one and waited its 20 s each time.
  const bound = () => /Bound services:\{([\s\S]*?)\n\s*Enabled services:\{/.exec(sh('dumpsys accessibility'))?.[1] ?? '';
  // It names a service by its label alone, "Use this phone"; "Autark" stood there never (run 51270176509: bound, and read as off, on 13, 14, 16 and 17).
  const there = () => until(() => /label=Use this phone\b/.test(bound()), 20_000); let on = await there();
  // After several crashes Android waits minutes before it binds a service again. The person then switches phone use off and on.
  if (!on) { say('not bound after 20 s, so the person switches phone use off and on:', bound().replace(/\s+/g, ' ').slice(0, 200) || 'nothing'); useOff(); await sleep(1500); sh(`settings put secure enabled_accessibility_services ${SERVICE}; settings put secure accessibility_enabled 1`); on = await there(); }
  if (on) await sleep(5000); else say('Android has bound for accessibility:', bound().replace(/\s+/g, ' ').slice(0, 300) || 'nothing'); return !!on;
}
const useOff = () => sh('settings delete secure enabled_accessibility_services; settings put secure accessibility_enabled 0');
/** After Autark's process ended: only the opened app joins its PC. */
async function appAgain() { await openApp(); const back = await online(90_000); await serviceOn(); await sleep(3000); sh('input keyevent 3'); await sleep(1500); return !!back; }
/** What stands there once the page has drawn itself after a cold start: the reader may come before it (run 51248585066, red). */
const drawn = async () => { await until(() => words(), 20_000, 1000); await sleep(2000); return words(); };

// ===== the page, its two steps, and both kinds of hands
const RED_RUNNING = process.env.BUILD === 'red-running';
const RED = process.env.BUILD === 'red', RED_AGENT = process.env.BUILD === 'red-agent';
const PAGE = `${APP}/com.teydralab.autark.android.shell.ShellSetup`, HAND = 'com.autark.probe.hand';
const onPage = () => front().includes('ShellSetup');
/** What counts is what the app keeps, not only what the page says. */
const isOn = () => /name="grant:/.test(kept());
const oneLine = (text) => String(text).replace(/\s+/g, ' ');
let device = '';
const open = async () => {
  await awake('the page is to be opened:');
  sh(`su 0 am start -n ${PAGE} --es device ${device}`); if (!(await until(onPage, 10_000))) throw new Error(`the page did not open: ${front()}`);
  await until(() => /Turn on|Turn off/.test(words()), 15_000, 700); await sleep(800);
};
const home = async () => { sh('input keyevent 3'); await sleep(1500); };
/** Each step begins with the page freshly opened and full access off. */
const fresh = async () => {
  await home(); await open();
  if (isOn()) { if (!(await tapText(/^Turn off$/, 6000))) { sh(`input swipe ${W >> 1} ${Math.round(H * 0.75)} ${W >> 1} ${Math.round(H * 0.25)} 400`); await sleep(1200); await tapText(/^Turn off$/, 6000); } await until(() => !isOn(), 15_000, 700); await until(() => /Turn on/.test(words()), 15_000, 700); }
  if (!check(!isOn() && /Turn on/.test(words()), 'it begins switched off')) throw new Error(`the page did not begin switched off: ${oneLine(below())}`);
};
const pinIn = async () => { sh(`input text ${PIN}`); await sleep(500); sh('input keyevent 66'); await sleep(2500); };
const LAST = /Step 2 of 2/, TITLE = /Step 1 of 2: your screen lock/;
/** Step 1, as the person or whoever knows the lock does it; true when step 2 stands there. */
const firstStep = async (button = /^Turn on$/) => {
  await tapText(button); const asked = await until(() => TITLE.test(words()), 12_000, 700);
  if (!asked) say('Android does not show the title to a reader here:', oneLine(words()).slice(0, 400));
  await pinIn(); return !!(await until(() => LAST.test(words()), 12_000, 700));
};
const holdAt = async () => { const at = await until(() => { const hit = nodes().find((node) => /^(Hold to turn on|Keep holding)/.test(of(node, 'text'))); return hit && middle(hit); }, 10_000, 700); if (!at) throw new Error(`no button to hold: ${oneLine(below())}`); return at; };
const press = ({ x, y }) => adb('emu', 'event', 'mouse', String(x), String(y), '0', '1');
const lift = ({ x, y }) => adb('emu', 'event', 'mouse', String(x), String(y), '0', '0');
/** How the volume key of this emulator is reached: found out in step 2. */
let keys_ = null;
// Android 17 leaves the media volume as it is when `cmd` sets it, so the keys raise it: at 0 a key that lowers it proves nothing.
const louder = () => { sh('cmd media_session volume --stream 3 --set 8'); for (let i = 0; i < 12 && !(Number(volume()) >= 5); i += 1) sh('input keyevent 24'); };
const volume = () => /volume is (\d+)/.exec(sh('cmd media_session volume --stream 3 --get'))?.[1] ?? '?';
let sent = 0;
const heard = (id) => adb('logcat', '-d', '-v', 'brief', '-s', 'PROBEHAND:I').split('\n').filter((line) => line.includes(id)).map((line) => line.replace(/^.*?\): /, '')).join(' ; ');
/** The agent's hand: the same hold through an accessibility service, 4.5 seconds long. */
const agentHold = async ({ x, y }, ms = 4500) => { const id = `g${++sent}`; sh(`am broadcast -a com.autark.probe.HOLD --ei x ${x} --ei y ${y} --ei ms ${ms} --es id ${id}`); await sleep(1500); shot('agent-holds'); await sleep(ms); return heard(id); };
const hands = async (...more) => { const list = [SERVICE, `${HAND}/${HAND}.Hand`, ...more].join(':'); sh(`settings put secure enabled_accessibility_services ${list}; settings put secure accessibility_enabled 1`); const there = () => until(() => /label=Probe hand\b/.test(/Bound services:\{([\s\S]*?)\n\s*Enabled services:\{/.exec(sh('dumpsys accessibility'))?.[1] ?? ''), 20_000, 1000);
  // Written before Android has listed a service just installed, its name is struck off the setting again (run 51454280277, Android 17): so it is written once more.
  if (await there()) return true; sh(`settings put secure enabled_accessibility_services ${SERVICE}`); await sleep(1500); sh(`settings put secure enabled_accessibility_services ${list}`); return !!(await there()); };

if (!(await until(() => nodes().length > 0, 60_000, 3000))) { say('FAIL the proof cannot read the screen, so nothing was tried'); shot('unread'); writeFileSync(path.join(out, 'proof.txt'), written.join('\n')); process.exit(1); }

await step('0 the phone: a screen lock, no fingerprint', async () => {
  sh('settings put system screen_off_timeout 1800000; settings put global window_animation_scale 0; settings put global transition_animation_scale 0; settings put global stay_on_while_plugged_in 0; settings put secure lock_screen_lock_after_timeout 0');
  say('Android', sh('getprop ro.build.version.release'), SDK, sh('getprop ro.build.fingerprint'), '| build:', sh('getprop ro.build.type'), '| lock:', sh(`locksettings set-pin ${PIN}`));
  check(!/"count":[1-9]/.test(sh('dumpsys fingerprint')), 'no fingerprint is enrolled'); await byHand();
  check(/uid=0/.test(sh('su 0 id')), 'the proof can open the page and press the kernel’s keys');
});

await step('1 linked, phone use on, full access off', async () => {
  writeFileSync('/tmp/agreed.xml', "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map><int name=\"disclosureAgreed\" value=\"2\" /></map>\n");
  adb('push', '/tmp/agreed.xml', '/data/local/tmp/agreed.xml'); sh('chmod 644 /data/local/tmp/agreed.xml');
  sh(`run-as ${APP} mkdir -p shared_prefs; run-as ${APP} cp /data/local/tmp/agreed.xml shared_prefs/phone-use-disclosure.xml`);
  sh(`pm grant ${APP} android.permission.POST_NOTIFICATIONS; dumpsys deviceidle whitelist +${APP}`);
  const pair = async () => { sh(`am start -W -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'https://openautark.com/pair/#${pc.code}' ${APP}`); await sleep(4000); };
  await pair();
  for (let i = 0; i < 40 && !(await phoneRow()); i += 1) {
    if (i === 14 || i === 27) { shot(`not-linked-${i}`); say('not linked yet:', words()); sh(`am force-stop ${APP}`); await pair(); }
    const hit = nodes().find((node) => /^(Connect|Join|Continue|Next|Allow|OK)$/.test(of(node, 'text'))); if (hit) { const spot = middle(hit); sh(`input tap ${spot.x} ${spot.y}`); } await sleep(1500);
  }
  if (!check(await phoneRow(), 'the phone is linked')) { givenUp = true; return; }
  device = (await phoneRow()).id; await sleep(6000); check(await serviceOn(), 'phone use is on');
  say('the agent’s other hand:', adb('install', '-r', path.join(root, 'probe/out/hand.apk')).split('\n').at(-1)); sh(`appops set ${HAND} SYSTEM_ALERT_WINDOW allow`);
  await until(() => sh(`pm path ${HAND}`).startsWith('package:'), 10_000, 700); await sleep(3000); check(await hands(), 'an accessibility service without Autark’s gate is on too'); await sleep(2000);
  await open(); shot('off'); say('the page:', oneLine(words())); check(!isOn(), 'full access is off');
});

await step('2 the hands of this proof (the control)', async () => {
  // The finger: Android names the device of each touch it hands out.
  say('devices:', (sh('dumpsys input').match(/^\s+Device -?\d+: .*|IsExternal: \w+|DeviceType: \w+/gm) ?? []).map((one) => one.trim()).join(' · ').slice(0, 1500));
  await home(); louder();
  const from = volume(); adb('emu', 'event', 'send', 'EV_KEY:KEY_VOLUMEDOWN:1'); await sleep(200); adb('emu', 'event', 'send', 'EV_KEY:KEY_VOLUMEDOWN:0'); await sleep(1500);
  if (volume() !== from) keys_ = { name: 'the emulator’s console', send: (value) => adb('emu', 'event', 'send', `EV_KEY:KEY_VOLUMEDOWN:${value}`) };
  if (!keys_) {
    const all = sh('su 0 getevent -lp').split(/add device \d+: /).slice(1).map((one) => ({ at: one.split('\n')[0].trim(), name: /name:\s+"([^"]*)"/.exec(one)?.[1] ?? '', has: /KEY_VOLUMEDOWN/.test(one) })).filter((one) => one.has && /^\/dev\/input\/event\d+$/.test(one.at));
    say('devices with a volume key:', all.map((one) => `${one.at} ${one.name}`).join(', ') || 'none');
    for (const one of all) {
      const send = (value) => sh(`su 0 sh -c 'sendevent ${one.at} 1 114 ${value}; sendevent ${one.at} 0 0 0'`), was = volume();
      send(1); await sleep(200); send(0); await sleep(1500); if (volume() !== was) { keys_ = { name: `the kernel’s ${one.name} (${one.at})`, send }; break; }
    }
  }
  check(!!keys_, `a real volume key can be pressed here: ${keys_?.name ?? 'none found'} (volume was ${from}, is ${volume()})`); sh('input keyevent 4');
});

await step('3 the screen lock alone turns nothing on', async () => {
  await fresh(); check(!/without a fingerprint/.test(words()), 'before a try there is only "Turn on"');
  await tapText(/^Turn on$/); const asked = await until(() => TITLE.test(words()), 12_000, 700); shot('step-1'); say('step 1:', oneLine(words()).slice(0, 400));
  check(asked, 'Turn on asks for the screen lock at once, no finger is asked for'); check(!isOn(), 'nothing is on yet');
  await pinIn(); const second = await until(() => LAST.test(words()), 12_000, 700); await sleep(500); shot('step-2'); say('step 2:', oneLine(below())); check(second, 'with the right PIN step 2 stands there'); check(!isOn(), 'the PIN turned nothing on');
  await sleep(6000); check(!isOn(), 'and nothing six seconds later');
});

await step('4 an agent’s hand holds the button', async () => {
  await fresh(); if (!check(await firstStep(), 'somebody who knows the PIN reaches step 2')) return;
  const at = await holdAt(), way = await agentHold(at); say('the service:', way); check(/completed/.test(way), 'the service held the button for 4.5 seconds');
  const said = oneLine(below()); check(!isOn(), 'that turned nothing on'); check(LAST.test(said), 'step 2 still waits'); check(/That was not a touch on the phone itself\. Hold down one of its volume keys/.test(said), `the page says why: ${said}`);
  if (RED) return;
  const id = `c${++sent}`; sh(`am broadcast -a com.autark.probe.CLICK --es text Hold_to_turn_on --es id ${id}`); await sleep(4500); say('the service:', heard(id)); check(/clicked true/.test(heard(id)), 'the service clicked the button without a touch'); check(!isOn(), 'that turned nothing on either');
});

await step('5 debugging’s own touches and keys, and the real agent’s', async () => {
  await home(); louder(); await sleep(3000); await fresh(); if (!check(await firstStep(), 'step 2 stands there')) return; const at = await holdAt();
  sh(`input swipe ${at.x} ${at.y} ${at.x} ${at.y} 4500`); await sleep(500); check(!isOn(), '`input` held the button for 4.5 seconds and turned nothing on');
  const loud = volume(); say('a key through `input`:', sh('input keyevent --longpress 25') || 'sent'); await sleep(800);
  if (/duration/.test(sh('input'))) { sh('input keyevent --duration 4500 25'); await sleep(500); say('held for 4.5 seconds'); }
  const said = oneLine(below()); check(!isOn() && LAST.test(said), 'a key through `input` turned nothing on'); check(/That was not a touch on the phone itself/.test(said), `the page says why: ${said}`); check(volume() === loud, `and did not change the volume: ${loud}, ${volume()}`);
});

await step('5b the real agent, through Autark’s own phone use', async () => {
  const ENDED = /An agent is using this phone, so nothing was turned on/;
  await fresh(); if (!check(await firstStep(), 'step 2 stands there')) return; const at = await holdAt();
  const look = await doing('look', [tree]); say('an agent only looks:', oneLine(await look.said(0, 400))); check(LAST.test(words()), 'looking ends nothing');
  const run = await doing('hold', [act({ action: 'swipe', x: at.x, y: at.y, toX: at.x, toY: at.y, durationMs: 4500 })]); say('it holds the button:', oneLine(await run.said(0, 500))); await sleep(1500);
  const said = oneLine(below()); shot('agent-ended-it'); check(!isOn(), 'that turned nothing on'); check(!LAST.test(said) && ENDED.test(said), `the attempt is over and the page says why: ${said}`);
  if (keys_) { keys_.send(1); await sleep(5000); keys_.send(0); await sleep(700); check(!isOn(), 'a person who then holds a volume key for the sound turns nothing on'); }
  if (RED_AGENT) return;
  await fresh(); const start = await until(() => { const hit = nodes().find((node) => of(node, 'text') === 'Turn on'); return hit && middle(hit); }, 10_000, 700); if (!check(!!start, 'the button Turn on is there')) return;
  const begins = await doing('begin', [act({ action: 'tap', x: start.x, y: start.y })]); say('it taps Turn on:', oneLine(await begins.said(0, 400))); await sleep(1500);
  const after = oneLine(words()); shot('agent-began-it'); check(!TITLE.test(after) && !LAST.test(after) && ENDED.test(after), `its own tap begins no attempt: ${oneLine(below())}`);
  await sleep(2500); check(await firstStep(), 'a moment later the person’s tap does'); const now_ = await holdAt(); press(now_); const on = await until(isOn, 9000, 100); lift(now_); check(on, 'and their two steps turn it on');
});

await step('5c a long step of the agent is still running', async () => {
  const ENDED = /An agent is using this phone, so nothing was turned on/;
  await fresh(); await sleep(2500);
  // The agent keeps a finger on an empty place for ten seconds: one step. "Turn on" is clicked in the middle of it, without a touch, so the step goes on.
  const run = await start('long', [act({ action: 'swipe', x: W >> 1, y: Math.round(H * 0.93), toX: (W >> 1) + 2, toY: Math.round(H * 0.93), durationMs: 10_000 })]);
  const items = () => owner.call('runs.items', { runId: run.id });
  const called = await until(async () => (await items()).some((item) => /tool/.test(item.kind) && item.kind !== 'tool_result' && JSON.stringify(item).includes('phone.')), 6000, 150);
  say('the agent began its step:', called ? 'yes' : (await items()).map((item) => item.kind).join(' ')); await sleep(5500);
  const id = `c${++sent}`; sh(`am broadcast -a com.autark.probe.CLICK --es text Turn_on --es id ${id}`); await sleep(1000);
  const running = !(await items()).some((item) => item.kind === 'tool_result'), said = oneLine(words()); say('the service:', heard(id)); shot('during-the-step');
  check(/clicked true/.test(heard(id)), 'Turn on was clicked'); say(running ? 'the step was still running then' : 'LOOK the step was over by then');
  const asked = TITLE.test(said) || LAST.test(said);
  if (RED_RUNNING) check(asked, `red as it must be: without the rule the attempt begins while the agent's step runs: ${said.slice(0, 300)}`);
  else check(!asked && ENDED.test(said), `the attempt does not begin while the step runs: ${said.slice(0, 300)}`);
  await run.ended(40_000); say('the step:', oneLine(await run.said(0, 300))); check(/Swiped/.test(await run.said(0, 300)), 'nothing cut the step short'); check(!isOn(), 'nothing was turned on');
  if (asked) { sh('input keyevent 4'); await sleep(1500); }
});

await step('6 the person’s finger', async () => {
  await fresh(); if (!check(await firstStep(), 'step 2 stands there')) return; const at = await holdAt();
  press(at); await sleep(1300); shot('holding'); say('while it is held:', oneLine(below()).slice(0, 300)); lift(at); await sleep(700);
  check(!isOn() && LAST.test(words()), 'let go too early: nothing is on, step 2 still waits'); check(/Keep holding for three seconds\./.test(words()), 'the page says what was missing'); shot('too-early');
  press(at); const from = Date.now(), on = await until(isOn, 9000, 100); say(`on after about ${((Date.now() - from) / 1000).toFixed(1)} s`); lift(at); check(on, 'held for three seconds: full access is on'); await sleep(1500); shot('on'); say('the page:', oneLine(below()).slice(0, 300)); check(/Turn off/.test(words()), 'the page says so');
});

await step('7 the phone’s own volume key', async () => {
  if (!keys_) { check(false, 'no real volume key here'); return; }
  await home(); louder(); await sleep(3000); await fresh(); if (!check(await firstStep(), 'step 2 stands there')) return; const loud = volume(); check(Number(loud) >= 3, `the volume can still go down: ${loud}`);
  keys_.send(1); await sleep(1200); shot('holding-key'); keys_.send(0); await sleep(700); check(!isOn() && LAST.test(words()), 'let go too early: nothing is on');
  keys_.send(1); const on = await until(isOn, 9000, 100); await sleep(1500); keys_.send(0); check(on, 'held for three seconds: full access is on'); check(volume() === loud, `the volume stayed as it was: ${loud}, ${volume()}`);
  // While nothing plays, Android's first press only opens the slider; the next ones change it.
  const was = volume(); for (let i = 0; i < 3; i += 1) { keys_.send(1); await sleep(150); keys_.send(0); await sleep(350); } await sleep(1000); say(`three more presses: ${was}, ${volume()}`); check(volume() !== was, 'afterwards the key changes the volume again'); sh('input keyevent 4');
});

await step('8 Cancel, the wrong lock, another page', async () => {
  await fresh(); await tapText(/^Turn on$/); await until(() => TITLE.test(words()), 12_000, 700); sh('input keyevent 4'); await sleep(2500); if (!onPage()) await open(); check(!isOn() && !LAST.test(words()), `Back at the screen lock: nothing is on, no step 2: ${oneLine(below())}`);
  await fresh(); await tapText(/^Turn on$/); await until(() => TITLE.test(words()), 12_000, 700); sh('input text 1111'); await sleep(400); sh('input keyevent 66'); await sleep(2500); check(!isOn() && !LAST.test(words()), 'a wrong PIN: nothing is on, no step 2'); sh('input keyevent 4'); await sleep(2000);
  await fresh(); if (!check(await firstStep(), 'step 2 stands there')) return; const at = await holdAt();
  await tapText(/^Cancel$/); await sleep(1500); check(/Turn on/.test(words()) && !LAST.test(words()), 'Cancel at step 2 leads back to "Turn on"'); press(at); await sleep(4000); lift(at); await sleep(700); check(!isOn(), 'a hold after it turns nothing on');
  await fresh(); if (!check(await firstStep(), 'step 2 stands there again')) return; await home(); await open(); check(!isOn() && !LAST.test(words()) && /Turn on/.test(words()), `left and opened again: both steps begin anew: ${oneLine(below())}`);
  await fresh(); if (!check(await firstStep(), 'and once more')) return; const spot = await holdAt(); press(spot); await sleep(1000); sh('input keyevent 3'); await sleep(4000); lift(spot); check(!isOn(), 'left while it was held: nothing is on');
});

await step('9 more than two minutes', async () => {
  await fresh(); if (!check(await firstStep(), 'step 2 stands there')) return; const at = await holdAt(); const from = Date.now();
  await sleep(100_000); check(LAST.test(words()), 'after 100 seconds step 2 still waits'); await until(() => !LAST.test(words()), 40_000, 1000); say(`gone after ${((Date.now() - from) / 1000).toFixed(0)} s`);
  shot('too-late'); const said = oneLine(below()); check(/That took more than two minutes\. Please start again\./.test(said) && /Turn on/.test(said), `the attempt is over: ${said}`); press(at); await sleep(4000); lift(at); check(!isOn(), 'a hold after it turns nothing on');
});

await step('10 another app’s window over the page', async () => {
  await home(); const id = `o${++sent}`; sh(`am broadcast -a com.autark.probe.OVER --es id ${id}`); await sleep(2000); say('the window:', heard(id));
  const seen = () => { const all = sh('dumpsys window windows'), at = all.search(/Window #\d+ Window\{\S+ \S+ PROBEOVER\}/); const part = at < 0 ? '' : all.slice(at + 10).split(/\n\s*Window #\d+ /)[0]; return { there: at >= 0, visible: /isVisible=true/.test(part), said: oneLine(part.match(/isOnScreen=\S+|isVisible=\S+|mForceHideNonSystemOverlayWindow=\S+|mHasSurface=\S+/g)?.join(' ') ?? '') }; };
  const before = seen(); shot('over-home'); check(before.there && before.visible, `it lies over the home screen (the control): ${before.said}`);
  await open(); await sleep(1500); const then = seen(); shot('over-page'); check(then.there && !then.visible, `over the page Android hides it: ${then.said}`);
  sh(`am broadcast -a com.autark.probe.OVER --es id ${id}x`); await sleep(1000); await home();
});

await step('11 a screen reader', async () => {
  // The images have no TalkBack: the probe's service asks Android for the same exploring by touch.
  const exploring = () => /touchExplorationEnabled=true/.test(sh('dumpsys accessibility')), reader = async (on) => { const id = `r${++sent}`; sh(`am broadcast -a com.autark.probe.READER --ez on ${on} --es id ${id}`); return await until(() => exploring() === on, 15_000, 700) !== undefined && exploring() === on; };
  await fresh(); if (!check(await firstStep(), 'step 2 stands there')) return; const at = await holdAt();
  try {
    if (!check(await reader(true), 'Android explores by touch')) return; await sleep(1500); shot('reader-step-2');
    const said = oneLine(below()); check(/A screen reader is on, so Android does not show Autark that it is you\. Turn it off for a moment/.test(said), `the page says what to do: ${said}`);
    say('the service:', await agentHold(at)); check(!isOn(), 'an agent’s hold turns nothing on here either');
    const id = `c${++sent}`; sh(`am broadcast -a com.autark.probe.CLICK --es text Hold_to_turn_on --es id ${id}`); await sleep(4500); say('the service:', heard(id)); check(!isOn(), 'nor does its click');
    press(at); await sleep(5000); lift(at); await sleep(700); say(`a finger under it: ${isOn() ? 'turned it on' : 'did not count'}`); if (isOn()) return;
    check(await reader(false), 'the person turns it off'); await sleep(2500); const without = oneLine(below()); say('without it:', without); check(!/screen reader is on/.test(without), 'and the line about it is gone');
    if (!check(LAST.test(words()), 'step 2 still waits')) return;
    if (keys_) { keys_.send(1); const done = await until(isOn, 9000, 100); keys_.send(0); check(done, 'and the volume key turns it on'); }
  } finally { await reader(false); }
}, 6);

await step('12 a phone without a screen lock', async () => {
  say(sh(`locksettings clear --old ${PIN}`)); await sleep(1500);
  try {
    await fresh(); await tapText(/^Turn on$/); await sleep(1500); const said = oneLine(below()); shot('no-lock-step-1'); check(/Step 1 of 2/.test(said) && /This phone has no screen lock/.test(said) && /Yes, go on/.test(said), `the page asks itself: ${said}`); check(!isOn(), 'nothing is on yet');
    await tapText(/^Yes, go on$/); check(await until(() => LAST.test(words()), 10_000, 700), 'then step 2 stands there'); check(!isOn(), 'and nothing is on');
    const at = await holdAt(); say('the service:', await agentHold(at)); check(!isOn(), 'an agent’s hold turns nothing on');
    press(at); const on = await until(isOn, 9000, 100); lift(at); check(on, 'the person’s finger does');
  } finally { say(sh(`locksettings set-pin ${PIN}`)); }
});

await step('13 with a fingerprint: as before', async () => {
  await home(); sh('am start -a android.settings.FINGERPRINT_ENROLL'); await sleep(3000);
  const enrolled = () => /"count":[1-9]/.test(sh('dumpsys fingerprint')); let tried = '';
  for (let i = 0; i < 45 && !enrolled(); i += 1) {
    const all = nodes(), field = all.find((node) => of(node, 'password') === 'true' || /password_entry/.test(of(node, 'resource-id')));
    const button = all.filter((node) => of(node, 'clickable') === 'true' && of(node, 'enabled') !== 'false').find((node) => /^(I agree|Agree|More|Next|Start|Continue|OK|Yes, continue|Got it)$/i.test(of(node, 'text') || of(node, 'content-desc')));
    const here = words(all); if (here !== tried) { say('enrolment page:', here.slice(0, 160)); tried = here; }
    if (field) { sh(`input text ${PIN}`); await sleep(300); sh('input keyevent 66'); await sleep(2000); }
    else if (button) { const spot = middle(button); sh(`input tap ${spot.x} ${spot.y}`); await sleep(1500); }
    else { await finger(); await sleep(500); }
  }
  if (!check(enrolled(), 'the person has a fingerprint on the phone')) return;
  await fresh(); check(!/without a fingerprint/.test(words()), 'before a try there is only "Turn on"');
  await tapText(/^Turn on$/); await sleep(2500); shot('finger'); const asked = oneLine(words()); check(!TITLE.test(asked) && !LAST.test(asked), `Android asks for the finger: ${asked.slice(0, 300)}`);
  await finger(); check(await until(isOn, 12_000, 300), 'the fingerprint alone turns it on, as before');
});

await step('14 the sensor fails: the other way stands there', async () => {
  await fresh(); await tapText(/^Turn on$/); await sleep(2500); sh('input keyevent 4'); await sleep(2500); if (!onPage()) await open();
  const said = oneLine(below()); shot('after-no-finger'); check(!isOn(), 'the finger question was closed: nothing is on'); check(/Turn on without a fingerprint/.test(said) && /^Turn on \//.test(said), `both ways stand there: ${said}`);
  if (!check(await firstStep(/^Turn on without a fingerprint$/), 'it leads to the two steps')) return;
  const at = await holdAt(); say('the service:', await agentHold(at)); check(!isOn(), 'an agent’s hold turns nothing on'); press(at); const on = await until(isOn, 9000, 100); lift(at); check(on, 'the person’s finger does');
});

await step('15 the end', async () => { await fresh(); check(!isOn(), 'switched off again'); });

try { writeFileSync(path.join(out, 'logcat.txt'), adb('logcat', '-d', '-v', 'threadtime').split('\n').filter((line) => !line.includes(PIN)).join('\n')); } catch { /* the other files stand */ }
now = undefined; table();
const agents = rows.find((row) => row.name.startsWith('4 '));
say(RED_AGENT ? (rows.find((row) => row.name.startsWith('5b '))?.red.some((one) => /a person who then holds a volume key/.test(one)) ? 'RESULT red as it must be: without the rule a person’s volume key finishes what an agent touched' : 'RESULT wrong: the rule is broken on purpose and step 5b did not notice') : RED ? (agents?.red.some((one) => /that turned nothing on/.test(one)) ? 'RESULT red as it must be: without the check the agent’s hold turns it on' : 'RESULT wrong: the check is broken on purpose and step 4 did not notice') : failures ? `RESULT ${failures} failed` : 'RESULT all passed');
writeFileSync(path.join(out, 'proof.txt'), written.join('\n'));
process.exit(RED || RED_AGENT ? (written.at(-1).includes('as it must be') ? 0 : 1) : failures ? 1 : 0);
