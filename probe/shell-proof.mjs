// Full access through the Autark app alone: the real app and the real PC runtime, whose fake engine calls the real tools in real runs.
// The PC's adb is a server of its own (port 5099) that looks for no emulator. The harness's adb plays the person's hands and is ended
// for the stretch that counts. Usage: shell-proof.mjs <checkout> <pc-out> <proof-out>. Prints OK/FAIL lines and what the tools said.
// No code, key or token is printed; the PIN is invented for this emulator.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync, copyFileSync, readdirSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [root, pcOut, out] = process.argv.slice(2).map((dir) => path.resolve(dir));
const ONLY = process.env.ONLY ?? '';
/** The system of this run as the workflow names it: '31' to '37.0', 'newest' or 'red'. */
const API = process.env.API ?? '';
/** The stable rights are in every app this proof meets today. */
const AFTER = true;
/** The app this run proves: with the way over Wi-Fi beside the renewal, or as beta.8 has it ('before'). */
const FIX = process.env.BUILD !== 'before';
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
const tells = () => /^(9|1\d)[a-z]? /.test(now?.name ?? '');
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
const readNodes = () => { const said = sh('CLASSPATH=/data/local/tmp/read.jar app_process /data/local/tmp Read'), found = said.match(/<node [^>]*>/g); if (!found) say('the screen was not read:', said.replace(/\s+/g, ' ').slice(0, 900)); return found ?? []; };
const of = (node, key) => new RegExp(` ${key}="([^"]*)"`).exec(node)?.[1] ?? '';
/** What stands on the screen. Another app that hangs is closed as a person would (run 51698039276, 36 b: "Pixel Launcher isn't responding" stood over everything). Autark's own is never closed here. */
const nodes = () => {
  for (let i = 0; ; i += 1) {
    const all = readNodes(), hangs = all.map((node) => of(node, 'text')).find((one) => /isn.t responding/.test(one));
    if (!hangs || /Autark/i.test(hangs) || i === 3) return all;
    const close = all.find((node) => /^Close app$/i.test(of(node, 'text'))) ?? all.find((node) => /^Wait$/i.test(of(node, 'text'))), spot = close && middle(close);
    say('LOOK the emulator’s own app hangs, and the person closes the window:', hangs); if (!spot) return all;
    sh(`input tap ${spot.x} ${spot.y}`); sh('sleep 2');
  }
};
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
  tried13: /A restart ends it\. It comes back by itself on a Wi-Fi where you used it before\. On another one, tap Connect\.|Android starts it, but it does not come up\. On Wi-Fi, tap Connect\./,
  new13: /It is not allowed on this Wi-Fi yet\. Tap Connect\. If Android asks, tap Allow\. From then on it comes back by itself here too\./,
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
let crashed = false, crashedAt = 0;
/** Ends Autark's own process. Android 14 and later let `run-as` kill it, 12 and 13 do not (run 51253346885: the same number before and after). There it is crashed, by its number: `am crash <package>` ends only the WebView's own process of that name (run 51220121327). */
async function endApp() {
  const was = appPid(); sh(`run-as ${APP} kill -9 ${was}`); await sleep(1500);
  if (was && appPid() === was) { say('kill did not reach it, so it is crashed'); crashed = true; sh(`am crash ${was}`); crashedAt = Date.now(); await sleep(3000); if (/keeps stopping|has stopped/.test(words())) await tapText(/^(Close app|OK)$/, 3000); }
  return was;
}
/** After a crash Autark shows "Autark stopped last time" first, and nothing of it starts before the person taps Continue. Another app's page can come over it in that second (run 51695061860, 31 a: Google's own), so it is past only once Continue was tapped, or Autark stands in front without that page. */
async function openApp() {
  const start = async () => { sh(`am start -W -n ${APP}/com.teydralab.autark.android.MainActivity`); await sleep(2500); }, told = () => /stopped last time/.test(words());
  await start();
  for (let i = 0; crashed && i < 4; i += 1) {
    if (/keeps stopping|has stopped/.test(words())) { say('LOOK Android’s window stands over it, and the person closes it:', await tapText(/^(Close app|OK)$/, 3000)); await sleep(2000); await start(); }
    if (await until(told, 15_000, 1000)) { shot('stopped-last-time'); say('Autark tells of the crash, and the person taps Continue:', await tapText(/^Continue$/, 5000)); await sleep(2500); crashed = told(); }
    else if (front().includes(APP)) crashed = false;
    else { shot('over-autark'); say('LOOK something else stands over Autark, and the person goes back to it:', front() || 'nothing in front'); sh('input keyevent 4'); await sleep(1500); await start(); }
  }
  if (crashed) say('LOOK Autark is not past its crash page:', front() || 'nothing in front');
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
const useOn = () => sh(`settings put secure enabled_accessibility_services ${SERVICE}; settings put secure accessibility_enabled 1`);
const useOff = () => sh('settings delete secure enabled_accessibility_services; settings put secure accessibility_enabled 0');
/** After Autark's process ended: only the opened app joins its PC. */
async function appAgain() { await openApp(); const back = await online(90_000); await serviceOn(); await sleep(3000); sh('input keyevent 3'); await sleep(1500); return !!back; }
/** What stands there once the page has drawn itself after a cold start: the reader may come before it (run 51248585066, red). */
const drawn = async () => { await until(() => words(), 20_000, 1000); await sleep(2000); return words(); };
const wifi = async (on) => { sh(`svc wifi ${on ? 'enable' : 'disable'}`); await until(() => /inet /.test(sh('ip -4 -o addr show wlan0 2>/dev/null')) === on, 40_000, 700); await sleep(2000); };
/** The agent's app on its second screen (Android 14 and later), else in front. */
const opens = [tool('phone.open', { package: AGENT }), pause(2), tree];
/** phone.open's own word for where the app opened; on the person's screen it says "main" and why. */
const ON_SECOND = /"screen":"second"/;
/** One whole round of work, and what it said; the harness's adb is not asked for it. */
async function works(label) {
  const run = await doing(label, [...opens, picture], 90_000); const said = await run.said(0), seen = await run.raw(1);
  const second = SDK < 34 || ON_SECOND.test(said), ok = second && /Count \d/.test(seen);
  // The first try counts. What the agent read then, and whether a second one gets on, as an agent does after such a word (run 51248585066, step 9), is only told.
  if (!ok) { say(`${label}, what it read:`, seen.replace(/\s+/g, ' ').slice(0, 500)); const again = await doing(`${label}-again`, opens, 90_000).catch(() => undefined); say('LOOK a second try:', again ? `${(await again.said(0)).slice(0, 200)} | ${(await again.raw(1)).replace(/\s+/g, ' ').slice(0, 200)}` : 'no answer'); }
  return { ok, said, seen };
}

/** Developer options as a person switches them on. The setting alone does not do: Android's page of them stays shut until its own Settings did it (run 51228410795). */
async function developerOptions() {
  await tapText(/^Open About phone$/); await sleep(2500); const row = () => nodes().find((node) => /^Build number$/.test(of(node, 'text')));
  // On until the row stands clear of the bottom edge: under the gesture bar no tap reaches it (run 51675585471, 36 a). At the end of the list it stays where it is.
  let found = row(), spot = found && middle(found);
  for (let i = 0; i < 10 && !(spot && spot.y < H * 0.85); i += 1) { const stood = spot?.y; sh(`input swipe ${W >> 1} ${Math.round(H * 0.75)} ${W >> 1} ${Math.round(H * 0.35)} 400`); await sleep(1200); found = row(); spot = found && middle(found); if (spot && spot.y === stood) break; }
  shot('about-phone'); if (!spot) { say('no build number:', words()); return false; }
  sh(`for i in 1 2 3 4 5 6 7; do input tap ${spot.x} ${spot.y}; done`); await sleep(2500);
  if (nodes().some((node) => of(node, 'password') === 'true' || /password_entry/.test(of(node, 'resource-id')))) { sh(`input text ${PIN}`); await sleep(400); sh('input keyevent 66'); }
  const on = await until(() => setting('development_settings_enabled') === '1', 10_000); await sleep(1500); shot('developer');
  for (let i = 0; i < 4 && !front().includes('ShellSetup'); i += 1) { sh('input keyevent 4'); await sleep(1500); }
  return !!on && front().includes('ShellSetup');
}

/** The row a person looks for in a long list. Android 16 can open Developer options scrolled past the row it was asked for (run 51297929685), so they scroll up, then down. */
async function toRow(exact) {
  const spot = () => { const hit = nodes().find((node) => exact.test(of(node, 'text'))); return hit && middle(hit); }; let at = await until(spot, 6000, 700);
  for (const [from, to, times] of [[0.35, 0.75, 10], [0.75, 0.35, 20]]) for (let i = 0; !at && i < times; i += 1) { sh(`input swipe ${W >> 1} ${Math.round(H * from)} ${W >> 1} ${Math.round(H * to)} 400`); await sleep(1200); at = spot(); if (at) say('LOOK the row was off the screen, found after', i + 1, from < to ? 'swipes up' : 'swipes down'); }
  // Clear of the bottom edge: under the gesture bar no tap reaches it (run 51689712144, 37.0 a). At the end of the list it stays where it is.
  for (let i = 0; at && at.y >= H * 0.85 && i < 5; i += 1) { const stood = at.y; sh(`input swipe ${W >> 1} ${Math.round(H * 0.75)} ${W >> 1} ${Math.round(H * 0.45)} 400`); await sleep(1200); at = spot() ?? at; say('LOOK the row stood at the bottom edge, at', stood, 'of', H, '· now at', at.y); if (at.y === stood) break; }
  return !!at;
}
/** From the page's "Open Wireless debugging" until it is on, with what Android asks on the way. */
async function switchOn(label) {
  await tapText(/^Open Wireless debugging$/); await sleep(2500); await wirelessOn(label);
}
/** On Android's own list of developer options: the row, its switch, and what Android asks. */
async function wirelessOn(label) {
  shot(`${label}developer-options`);
  await toRow(/^Wireless debugging$/); await tapText(/^Wireless debugging$/); await sleep(2000);
  if (setting('adb_wifi_enabled') !== '1') {
    await tapText(/^(Use wireless debugging|Off)$/); await sleep(2000);
    for (let i = 0; i < 3; i += 1) { // the Android 17 beta after 37.0 asks twice: Cancel / OK for debugging itself, then Deny / Allow for this network
      const all = nodes(), find = (what) => { const hit = all.find((node) => what.test(of(node, 'text'))); return hit && middle(hit); };
      shot(`${label}allow-network${i || ''}`); say('Android asks:', words(all)); const yes = find(/^(Allow|OK)$/i); if (!yes) break;
      const always = find(/^(Always allow|Remember choice)/); if (always) { sh(`input tap ${always.x} ${always.y}`); await sleep(500); }
      sh(`input tap ${yes.x} ${yes.y}`); await sleep(2500);
    }
  }
  await sleep(2500); shot(`${label}wireless-on`); say('while wireless debugging is on, listening:', ports());
}
/** What the person does in Android's settings for a pairing, until Autark comes back. */
async function pairing(label) {
  await switchOn(label);
  await tapText(/^Pair device with pairing code$/); const tapped = Date.now(); await sleep(1200); shot(`${label}code`);
  const back = await until(() => front().includes('ShellSetup'), 90_000, 700); say(`back in Autark after ${((Date.now() - tapped) / 1000).toFixed(1)} s`); await sleep(2500); shot(`${label}on`);
  const page = words(); check(back && /It is on/.test(page), `the page says it is on: ${page.slice(0, 400)}`);
  await sleep(6000);
}

// ---- where the helper cannot come back by itself
/** The beta after 37.0 refuses an app the switch for wireless debugging, although it holds the right to settings. Nobody but the person can switch it on there, so the
 *  proof goes their way and looks whether the phone tells it to them. Read from Android's own log and never from the app: in run 51278225587 this line stood 32 times on the
 *  beta and not once on 12, 13, 14, 16 and 17. Everywhere else from Android 13 on the helper still has to come back by itself. */
const refused = () => /SecurityException: Permission denial, must have one of: \[android\.permission\.MANAGE_DEBUGGING\]/.test(adb('logcat', '-d', '-b', 'main,system'));
let hand = false; // looked at once, right after the set-up
const bySelf = () => SDK >= 33 && !hand;
/** What an agent hears then, and the notice it leaves on the phone. A tap on that notice has to open the page. */
async function needsPerson(label) {
  await awake(label); const row = await phoneRow(), asked = await doing(`${label}asks`, [tool('phone.connect', { phone: row.n })]), said = await asked.said(0, 700);
  check((hand ? SAYS.agentHand : SAYS.agent12).test(said), `the agent hears what the person has to do: ${said}`);
  check(/Full access is waiting for you/.test(sh('dumpsys notification --noredact')), 'a notice on the phone asks the person');
  sh('cmd statusbar expand-notifications'); await sleep(2000); shot(`${label}notice`); const tapped = await tapText(/^Full access is waiting for you$/, 5000); await sleep(2500);
  // Where one tap is all it takes, that tap has connected already and Android asks in front of the page (Android 12).
  if (tapped && AFTER && !hand) { shot(`${label}notice-tapped`); await tapText(/^Allow$/, 20_000); const back = !!(await until(() => helper() !== '', 40_000, 1000)); check(back, 'the tap on the notice and Android’s Allow are all it takes: the helper is back'); await sleep(3000); shot(`${label}notice-connected`); return back; }
  if (tapped) check(await until(() => front().includes('ShellSetup'), 8000), `a tap on the notice opens the page (${front()})`); else say('LOOK the notice is there, but its words are not on the open shade');
  sh('cmd statusbar collapse'); await sleep(1000); return false;
}
/** The page then: what the person has to do and the button for it. Where only they can bring it back, no word that it comes by itself. */
async function pageAsks(label) {
  await awake(label); check(await openFullAccess(), 'the page opens'); await sleep(1500); shot(`${label}page`); const page = words();
  const alone = SDK >= 33 && !hand, asks = hand ? SAYS.onlyYou : !alone ? SAYS.idle12 : /^locked-/.test(label) ? SAYS.new13 : SAYS.tried13;
  check(asks.test(page) && page.split(' / ').includes('Connect') && (alone || !/by itself/.test(page)), `the page says what the person has to do: ${page.slice(page.indexOf('stays.') + 6)}`);
}
/** Android 12 asks after every restart: the page's Connect, then Android's Allow. */
async function byConnect(label, there) {
  await pageAsks(label); await tapText(/^Connect$/); await sleep(3000); shot(`${label}android-asks`); await tapText(/^Allow$/, 20_000);
  const back = await until(there, 40_000, 1000); await sleep(3000); shot(`${label}connected`); return !!back;
}
/** The beta: Android's switch by hand, back to Autark, Connect. */
async function bySwitch(label, there) {
  await pageAsks(label); await switchOn(label);
  if (AFTER) { // the person switches it on, and Autark does the rest
    const from = Date.now(), back = await until(there, 60_000, 700); check(back, `the switch in Android is all it takes: Autark went on by itself, ${((Date.now() - from) / 1000).toFixed(0)} s after the proof saw it on`);
    check(await until(() => front().includes('ShellSetup'), 10_000, 700), `and brought the person back to its page (${front()})`); await sleep(3000); shot(`${label}connected`); return !!back;
  }
  for (let i = 0; i < 5 && !front().includes('ShellSetup'); i += 1) { sh('input keyevent 4'); await sleep(1500); }
  await sleep(1500); shot(`${label}back`); const seen = words().split(' / '), self = seen.includes('It is on.'); check(front().includes('ShellSetup') && (self || seen.includes('Connect')), self ? 'back in Autark, it has come back by itself already' : 'back in Autark, Connect stands there');
  if (!self) await tapText(/^Connect$/); const back = await until(there, 60_000, 1000); await sleep(3000); shot(`${label}connected`); return !!back;
}
const byPerson = (label, there = () => helper() !== '') => (hand ? bySwitch : byConnect)(label, there);
/** What brings it back there, for the check's own words. */
const ways = () => (hand ? `after the switch in Android${AFTER ? '' : ' and Connect'}` : 'after Connect and Allow');

// =====
if (!(await until(() => nodes().length > 0, 60_000, 3000))) { say('FAIL the proof cannot read the screen, so nothing was tried'); shot('unread'); keepLog('unread'); rows.push({ name: '0 the phone', result: 'RED', red: ['the proof cannot read the screen, so nothing was tried'], notes: [] }); table(); say('RESULT 1 failed'); writeFileSync(path.join(out, 'proof.txt'), written.join('\n')); process.exit(1); }
await step('0 the phone', async () => {
  sh('settings put system screen_off_timeout 1800000; settings put global window_animation_scale 0; settings put global transition_animation_scale 0; settings put global stay_on_while_plugged_in 0; settings put secure lock_screen_lock_after_timeout 0');
  say('Android', sh('getprop ro.build.version.release'), SDK, sh('getprop ro.build.fingerprint'), '| build:', sh('getprop ro.build.type'), '| lock:', sh(`locksettings set-pin ${PIN}`), '| adb runs as', sh('id -u'));
  say('listening before:', ports()); say(net()); usbWas = setting('adb_enabled'); keysWere = keys().length; say('before the set-up:', stands());
  sh('am start -a android.settings.FINGERPRINT_ENROLL'); await sleep(3000);
  const enrolled = () => /"count":[1-9]/.test(sh('dumpsys fingerprint'));
  let tried = '';
  for (let i = 0; i < 45 && !enrolled(); i += 1) {
    const all = nodes(), field = all.find((node) => of(node, 'password') === 'true' || /password_entry/.test(of(node, 'resource-id')));
    const button = all.filter((node) => of(node, 'clickable') === 'true' && of(node, 'enabled') !== 'false').find((node) => /^(I agree|Agree|More|Next|Start|Continue|OK|Yes, continue|Got it)$/i.test(of(node, 'text') || of(node, 'content-desc')));
    const now = words(all); if (now !== tried) { say('enrolment page:', now.slice(0, 160)); tried = now; }
    if (field) { sh(`input text ${PIN}`); await sleep(300); sh('input keyevent 66'); await sleep(2000); }
    else if (button) { const spot = middle(button); sh(`input tap ${spot.x} ${spot.y}`); await sleep(1500); }
    else if (!/settings|biometric/i.test(front())) { say('LOOK the enrolment page is gone, it is opened again:', front()); sh('am start -a android.settings.FINGERPRINT_ENROLL'); await sleep(3000); }
    else { await finger(); await sleep(500); }
  }
  check(enrolled(), 'the person has a fingerprint on the phone'); shot('fingerprint'); sh('input keyevent 3');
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
  check(await phoneRow(), 'the phone is linked'); await sleep(6000); await serviceOn(); await sleep(3000); sh('input keyevent 3');
  let line = ''; for (let i = 0; i < 6; i += 1) { line = await (await doing('reach', [tree])).said(0); if (/elements|Autark|Home/i.test(line) && !/REFUSED/.test(line)) break; await sleep(4000); }
  say('first look:', line);
  await pcAlone(); check(pcPhones().length === 0, `the PC's adb knows no phone: [${pcPhones().join(', ')}]`);
  const row = await phoneRow(); const run = await doing('before', [tool('phone.connect', { phone: row.n }), tool('phone.open', { package: AGENT })]);
  say('phone.connect before:', await run.said(0, 400)); say('phone.open before:', await run.said(1, 500)); shot('open-before');
  check(/REFUSED|not on/.test(await run.said(0)), 'without the person’s switch there is no ADB');
  sh(`am force-stop ${AGENT}`); sh('input keyevent 3');
});

await step('2 the person sets it up', async () => {
  if (!check(await openFullAccess(), 'Settings, Devices, Full access opens its page')) return;
  shot('off');
  await tapText(/^Turn on$/); await sleep(2500); shot('finger'); await finger();
  const on = await until(() => /Turn off/i.test(words()), 12_000, 1000); if (!check(on, 'the fingerprint switches it on')) { say(words()); return; }
  // Developer options are off on most phones: Android sends the person back from its page, and Autark's must still say how to go on.
  sh('settings put global development_settings_enabled 0'); await sleep(2500); shot('steps-developer'); say('the steps:', words());
  await tapText(/^Open Wireless debugging$/); await sleep(4000); shot('developer-options-off'); say('Android shows:', front(), words().slice(0, 300));
  if (!front().includes('ShellSetup')) { sh('input keyevent 4'); await sleep(2000); }
  const steps = words(); check(front().includes('ShellSetup') && /Open About phone/.test(steps) && /Open Wireless debugging/.test(steps), `sent back without developer options, the person still finds the steps: ${steps.slice(0, 600)}`);
  check(await developerOptions(), 'Open About phone and seven taps switch developer options on'); shot('steps');
  await pairing('');
  check(/WRITE_SECURE_SETTINGS: granted=true/.test(sh(`dumpsys package ${APP}`)), 'the set-up gave the app its right to settings'); say(net()); say('listening after:', ports()); say('helper:', helper(), sh('ps -A -o PID,USER,PPID,NAME | grep autark_helper'));
  check(setting('adb_wifi_enabled') !== '1', 'wireless debugging is off again'); check(helper() !== '', 'the helper runs');
  hand = SDK >= 33 && refused(); if (hand) say('LOOK this Android lets no app switch wireless debugging on, so from here on the person does it after a restart');
  check(!hand || API === 'newest', 'Android lets the app switch wireless debugging, or this is the beta, which does not');
  check(/name="by_hand" value="true"/.test(sh(`run-as ${APP} cat shared_prefs/full_access.xml`)) === hand, `the app knows ${hand ? 'that only the person can' : 'of no such refusal'}`);
  const later = SDK < 33 ? /After a restart Android asks you once: come back here on Wi-Fi and tap Connect\./ : hand ? (AFTER ? /After a restart this version of Android needs you once: come back here on Wi-Fi, tap Open Wireless debugging and switch it on\./ : /After a restart this version of Android needs you once: on Wi-Fi, switch on Wireless debugging, come back here and tap Connect\./) : /After a restart it comes back by itself, as soon as the phone is on this Wi-Fi\./;
  const tells = await until(() => later.test(words()), 8000, 1000); shot('after-a-restart'); check(tells, `the page says beforehand what a restart will need: ${words().slice(-260)}`);
  sh('input keyevent 3');
});

if (!helper()) { givenUp = true; say('the set-up did not finish; every later step needs its helper, so none of them is tried'); }

await step('3 mobile data only, no adb anywhere but through Autark', async () => {
  await wifi(false); say(net()); check(!/inet /.test(sh('ip -4 -o addr show wlan0 2>/dev/null')), 'Wi-Fi is off'); check(await online(90_000), 'the phone is online over mobile data');
  sh(`am start -W -n ${PERSON}/com.autark.probe.Main`); await sleep(1500); const before = front(); keepLog('3-before'); adb('logcat', '-c'); const pid = helper();
  await pcAlone(); check(pcPhones().length === 0, 'the PC’s adb has no phone yet');
  adb('kill-server'); await sleep(1000);
  const others = () => spawnSync('bash', ['-c', "ss -Htn state established '( dport = :5555 or dport = :5554 )' | wc -l; ss -Hltn 'sport = :5037' | wc -l"], { encoding: 'utf8' }).stdout.trim().replace('\n', ' + ');
  check(others() === '0 + 0', `the harness's adb is ended, nothing is connected to the emulator's adb port (${others()})`);
  const n = (await phoneRow()).n; let from = Date.now();
  const first = await doing('second-screen', [...opens, picture]); say(`opened and read in ${((Date.now() - from) / 1000).toFixed(1)} s:`, await first.all(420));
  const seen = await first.raw(1), field = at(seen, /field hint|EditText/), button = at(seen, /Count 0/);
  say('the PC’s adb now:', pcPhones().join(', '), '| nothing else:', others());
  if (check(field && button, `the agent reads the app: field ${JSON.stringify(field)}, button ${JSON.stringify(button)}`)) {
    from = Date.now(); const second = await doing('works', [act({ action: 'tap', ...button }), pause(1), act({ action: 'tap', ...button }), act({ action: 'tap', ...field }), act({ action: 'type', value: 'from anywhere' }), pause(1), tree, picture]);
    say(`tapped and typed in ${((Date.now() - from) / 1000).toFixed(1)} s:`, await second.all(300)); const now = await second.raw(4);
    check(/Count 2/.test(now) && /from anywhere/.test(now), 'two taps and the typed words arrived');
  }
  from = Date.now(); const link = await doing('connect', [tool('phone.connect', { phone: n })]); const answer = await link.raw(0); const serial = /127\.0\.0\.1:\d+/.exec(answer)?.[0]; say('phone.connect:', answer.replace(/\s+/g, ' ').slice(0, 300));
  check(!!serial, 'phone.connect names the serial');
  const program = new RegExp(`(\\S*adb\\S*) -s ${serial}`).exec(answer)?.[1]; const a = `${program} -s ${serial}`; say('the command it names:', a);
  const own = await doing('own-adb', [
    exec(`${a} shell id; ${a} shell getprop ro.build.version.release; ${a} shell 'echo out; echo err >&2; exit 7'; echo "exit $?"; ${a} exec-out screencap -p | head -c 8 | xxd -p`),
    exec(`head -c 1000000 /dev/urandom > big.bin; ${a} push big.bin /data/local/tmp/big.bin 2>&1 | tail -1; ${a} pull /data/local/tmp/big.bin back.bin 2>&1 | tail -1; cmp big.bin back.bin && echo SAME; ${a} shell 'stat -c "%s %a %U" /data/local/tmp/big.bin'`),
    exec(`cp ${root}/probe/out/extra.apk extra.apk; ls -l extra.apk | wc -l`),
    tool('phone.install', { device: n, apk: 'extra.apk' }), tool('phone.apps', { device: n, action: 'list', filter: 'autark.probe' }), tool('phone.setting', { device: n, action: 'get', namespace: 'system', key: 'screen_brightness' }),
    tool('phone.status', { device: n }), tool('phone.logcat', { device: n, count: 5, package: AGENT }), exec(`${a} forward tcp:18099 tcp:5555 2>&1; ${a} forward --remove-all; ${a} shell 'cmd package list packages | wc -l'`),
    exec(`f=$(${a} shell pm path ${EXTRA} | head -1 | cut -d: -f2); ${a} pull $f installed.apk 2>&1 | tail -1; ls -l extra.apk installed.apk | awk '{print $5}'; cmp extra.apk installed.apk && echo APK-SAME`),
    exec('adb devices'), exec(`${a} reverse tcp:80 tcp:80`), exec(`adb -s emulator-5554 shell id`),
  ], 300_000);
  const shell = await own.shell(); say(`own adb in ${((Date.now() - from) / 1000).toFixed(1)} s:`, shell.replace(/\s+/g, ' ').slice(0, 1500)); say('maintenance:', await own.all(420));
  check(/uid=2000\(shell\)/.test(shell), 'a shell command runs as the user shell'); check(/exit 7/.test(shell) && /out/.test(shell) && /err/.test(shell), 'output, errors and the exit code come back');
  check(/89504e47/.test(shell), 'exec-out brings a picture unharmed'); check(/^SAME/m.test(shell), 'a file pushed and pulled is the same'); check(/APK-SAME/.test(shell), 'the installed app, pulled back, is the same file'); check((shell.match(/Phones go through phone\./g) ?? []).length === 3, 'adb without the serial, reverse and another serial are refused');
  check(/com\.autark\.probe\.extra/.test(await own.said(0, 600)) && !/REFUSED/.test(await own.said(0)), 'an app is installed');
  check(others() === '0 + 0', `all that without another adb connection (${others()})`);
  const counts = await owner.call('remote.relay'); say('bytes over the meeting server:', JSON.stringify((counts.phones ?? []).map(({ via, direct, relay }) => ({ via, direct, relay }))));
  adb('start-server'); adb('wait-for-device'); await sleep(2000);
  say(net()); check(/none/.test(net()) && setting('adb_wifi_enabled') !== '1', 'afterwards: still no Wi-Fi, no wireless debugging'); check(helper() === pid, `the helper is the same process (${pid})`);
  check(sh(`pm path ${EXTRA}`).startsWith('package:'), 'the installed app is on the phone'); shot('person-screen');
  // The second screen is Android 14's; below it phone.open opens on the person's own screen and says so.
  if (SDK >= 34) check(front() === before, `the person's own screen still shows ${before} (${front()})`); else { const said = await first.said(0, 600); check(/"screen":"main"/.test(said) && /needs Android 14/.test(said), `phone.open says that this phone has no second screen: ${said}`); }
  if (SDK >= 34) { const touched = probe('agent').filter((line) => /touch|text=|click/.test(line)); check(touched.length > 0 && touched.every((line) => !/display=0 /.test(line)), `the agent's touches landed on another display (${touched.length} lines)`); check(!probe('person').some((line) => /touch|pause|focus=false|topResumed=false/.test(line)), `the person's app noticed nothing: ${probe('person').slice(0, 4).join(' ;; ') || 'no line'}`); }
});

await step('4 Autark’s own app stays closed to the agent', async () => {
  const run = await doing('own-app', [tool('phone.open', { package: APP })]); say(await run.said(0, 400)); check(!ON_SECOND.test(await run.said(0, 2000)), 'it does not open on the second screen'); sh('input keyevent 3');
});

await step('5 the link goes in the middle of the work', async () => {
  const run = await start('cut', [...opens, 'gate:a', tree, tree, 'gate:b', tree, ...opens]); await run.at('a'); const pid = helper();
  sh('svc data disable'); await sleep(3000); run.go('a'); await run.at('b', 110_000); sh('svc data enable'); check(await online(120_000), 'online again'); await sleep(3000); run.go('b'); await run.ended(150_000);
  say('steps said:', await run.all(330)); const list = await run.raw(6); check(/Count \d/.test(list), 'after the link came back the second screen opens again'); check(helper() === pid && pid !== '', 'the helper stayed');
});

await step('6 locked and dark', async () => {
  sh('input keyevent 3'); sh('input keyevent 223'); await until(() => locked() && panel() !== 'ON', 8000); await sleep(1500);
  if (SDK >= 34) { const it = await works('dark'); say(it.said, '|', it.seen.replace(/\s+/g, ' ').slice(0, 200)); check(it.ok, 'the agent works while the phone is locked and dark'); }
  else {
    // Without a second screen an app opens behind the lock, and phone.open says so. What full access gives there is adb.
    const run = await doing('dark', [tool('phone.open', { package: AGENT }), tool('phone.connect', { phone: (await phoneRow()).n })]), said = await run.said(0, 600), serial = /127\.0\.0\.1:\d+/.exec(await run.raw(1))?.[0];
    check(/"behind":true/.test(said) && /needs Android 14/.test(said), `phone.open says that the app waits behind the lock: ${said}`);
    const own = await (await doing('dark-adb', [exec(`adb -s ${serial} shell id; adb -s ${serial} shell getprop ro.build.version.sdk`)])).shell(); check(/uid=2000\(shell\)/.test(own) && own.includes(String(SDK)), `the agent's shell commands run while the phone is locked and dark: ${own.replace(/\s+/g, ' ').slice(0, 200)}`);
  }
  check(locked() && panel() !== 'ON', `the phone is ${locked() ? 'locked' : 'OPEN'} and its display ${panel()}`);
  await byHand();
});

// What an agent puts into the background outlives its connection, but not the person's switch.
const left = () => sh("ps -A -o PID,ARGS | grep '[s]leep 7001'").trim();
const leave = async () => {
  const serial = pcPhones()[0]?.split('\t')[0];
  const run = await doing('leaves', [exec(`adb -s ${serial} shell 'nohup sleep 7001 </dev/null >/dev/null 2>&1 &'; echo "exit $?"`)]);
  await until(left, 5000); check(left() !== '', `an agent left something running: ${left() || (await run.shell()).slice(0, 300)}`);
};

// Another company's agent on the same phone: the same mark with that company's device id. The switches of the whole phone end it as well (889b5a9f48).
const OTHER = 'dev_another_company', other = () => sh("ps -A -o PID,ARGS | grep '[s]leep 7002'").trim();
const endOther = () => { for (const line of other().split('\n')) if (/^\s*\d+ /.test(line)) sh(`kill -9 ${line.trim().split(/\s+/)[0]}`); };
const leaveOther = async () => {
  sh(`AUTARK_FULL_ACCESS=${OTHER} nohup sleep 7002 </dev/null >/dev/null 2>&1 &`); await until(other, 5000);
  const pid = other().split(/\s+/)[0]; check(pid && sh(`tr '\\0' '\\n' < /proc/${pid}/environ | grep AUTARK_FULL`) === `AUTARK_FULL_ACCESS=${OTHER}`, `another company's agent left something running: ${other()}`);
};
/** The end goes through the helper, so the line names it before and after. */
const otherEnded = async (which, pid) => { const gone = await until(() => other() === '', 8000); check(gone, `${which}: what another company's agent left running has ended too ${other()} (helper ${pid || 'NOT THERE'} → ${helper() || 'NOT THERE'})`); endOther(); };

const endLeft = () => { for (const line of left().split('\n')) if (/^\s*\d+ /.test(line)) sh(`kill -9 ${line.trim().split(/\s+/)[0]}`); };
const linked = async (label) => { const row = await phoneRow(); await doing(label, [tool('phone.connect', { phone: row.n })]); check(pcPhones().length === 1, `open: ${pcPhones().join(', ') || 'nothing'}`); return row; };
/** Between the start of Autark's process and the helper's coming lie 2 to 5 s. The helper is held still, so that they last as long as the person's way to the switch. */
async function helperAway(label) {
  await linked(label); await leave(); const held = helper(); sh(`kill -STOP ${held}`); const was = await endApp(); await sleep(1500);
  check(await appAgain() && appPid() !== was, `Autark's process is new (${was} → ${appPid() || 'none'}), its helper not back yet`); return held;
}
/** Switched off in that time: nobody can end the agent's work yet; the helper does as soon as it goes on. */
async function goesOn(held, what) {
  await sleep(3000); check(left() !== '', `without the helper nobody could end it yet: ${left() || 'IT IS GONE'}`); sh(`kill -CONT ${held}`); const from = Date.now();
  check(await until(() => left() === '', 25_000), `${what} while the helper was away: what the agent left running has ended ${((Date.now() - from) / 1000).toFixed(0)} s after it could go on ${left()}`); endLeft();
}
/** Without the helper the page holds its steps, and the switch may lie below them. */
const turnOff = async () => { if (await tapText(/^Turn off$/, 4000)) return true; sh(`input swipe ${W >> 1} ${Math.round(H * 0.75)} ${W >> 1} ${Math.round(H * 0.25)} 400`); await sleep(1200); shot('scrolled'); return tapText(/^Turn off$/, 4000); };
/** The lines of a proof build (workflow) and of Android's own event log that say in which process phone use's service was let go. */
const serviceLines = (since) => adb('logcat', '-d', '-b', 'main,system,events', '-v', 'threadtime', '-T', since).split('\n').filter((line) => /AutarkProof/.test(line) || (/am_proc_start|am_proc_died|am_kill/.test(line) && line.includes(APP)));

await step('7 Autark’s process ends, and Autark is updated', async () => {
  await wifi(false); check(await online(90_000), 'on mobile data'); await linked('link-0'); await leave(); await leaveOther(); const mine = left();
  const pid = helper(), app = await endApp();
  await sleep(4000); check(app && appPid() !== app, `Autark's process ended (${app} → ${appPid() || 'none'})`); check(await appAgain(), 'the app is back'); await openApp(); shot('after-crash'); say('the app shows:', await drawn()); sh('input keyevent 3'); let it = await works('after-crash'); check(it.ok, `it works again without Wi-Fi: ${it.said}`); check(helper() === pid && pid !== '', `the same helper (${pid} → ${helper()})`);
  check(mine !== '' && left() === mine, `what this company's agent left running goes on after the restart of Autark's process: ${left() || 'IT IS GONE'}`); await otherEnded('Autark’s process anew, a company without full access', pid);
  const since = sh("date '+%m-%d %H:%M:%S.000'"), old = appPid();
  say('update:', adb('install', '-r', path.join(root, 'apps/android/app/build/outputs/apk/site/debug', readApk())).split('\n').at(-1)); await sleep(8000); check(await appAgain(), 'the updated app is back'); await openApp(); const shows = await drawn(); shot('after-update'); say('the app shows:', shows); check(shows !== '' && !/Enter ID/.test(shows), 'after the update the company opens, not "Enter ID"'); sh('input keyevent 3');
  it = await works('after-update'); check(it.ok, `after the update it works without Wi-Fi: ${it.said}`); const next = helper(); check(next !== '' && next !== pid, `the helper runs from the new version (${pid} → ${next})`);
  check(mine !== '' && left() === mine, `what this company's agent left running goes on after the update: ${left() || 'IT IS GONE'}`);
  const seen = serviceLines(since), unbound = seen.filter((line) => /AutarkProof: onUnbind/.test(line)).map((line) => line.trim().split(/\s+/)[2]); for (const line of seen.slice(0, 24)) say('  ', line.trim().slice(0, 200));
  say(`LOOK the update, Autark's process ${old} → ${appPid()}: onUnbind in the old process ${unbound.includes(old) ? 'WAS CALLED' : 'was not called'}, in a new one ${unbound.some((one) => one !== old) ? 'WAS CALLED' : 'was not called'}`); endLeft();
});
function readApk() { return execFileSync('ls', [path.join(root, 'apps/android/app/build/outputs/apk/site/debug')], { encoding: 'utf8' }).split('\n').find((name) => name.endsWith('.apk')); }

await step('8 the person’s switches close it at once', async () => {
  const row = await phoneRow(); await doing('link', [tool('phone.connect', { phone: row.n })]); check(pcPhones().length === 1, `open: ${pcPhones().join(', ')}`);
  if (!pageLinks) say('CANNOT BE SHOWN on this image: the two switches of the page, whose WebView does not link it; 13 to 17 show them');
  for (const label of pageLinks ? ['Agents may work on this phone', 'Use its screen and apps'] : []) {
    await leave(); await leaveOther(); const pid = helper();
    check(await agentsSwitch(label, false), `the person switches off: ${label}`); check(await until(() => pcPhones().length === 0, 8000), 'closed');
    check(await until(() => left() === '', 8000), `what the agent left running has ended ${left()}`); await otherEnded(label, pid); check(helper() !== '', 'the helper itself stays'); const off = await doing('agents-off', [tool('phone.connect', { phone: row.n })]); say(await off.said(0, 500)); check(/REFUSED/.test(await off.said(0)), 'and stays closed');
    if (label.startsWith('Use')) { await openFullAccess(); await sleep(1500); shot('page-agents-off'); say('the page:', words()); }
    check(await agentsSwitch(label, true), 'and on again'); await sleep(3000); await doing('link-again', [tool('phone.connect', { phone: row.n })]); check(pcPhones().length === 1, `open again: ${pcPhones().join(', ')}`);
  }
  sh('input keyevent 3');
  await doing('link-2', [tool('phone.connect', { phone: row.n })]); check(pcPhones().length === 1, `open again: ${pcPhones().join(', ')}`);
  await leave(); await leaveOther(); const pid = helper();
  useOff(); check(await until(() => pcPhones().length === 0, 8000), 'phone use off: closed'); check(await until(() => left() === '', 8000), `what the agent left running has ended ${left()}`); await otherEnded('phone use off', pid);
  const none = await doing('use-off', [tool('phone.connect', { phone: row.n })]); say(await none.said(0)); check(/REFUSED/.test(await none.said(0)), 'and stays closed'); await serviceOn(); await sleep(3000);
  let held = '';
  if (pageLinks) {
    await leaveOther(); const last = helper(), links = pcPhones().length; check(await agentsSwitch('Agents may work on this phone', false), 'once more off'); await otherEnded(`with ${links} links open`, last);
    check(await agentsSwitch('Agents may work on this phone', true), 'and on again'); sh('input keyevent 3'); await sleep(2000);
    held = await helperAway('link-4'); check(await agentsSwitch('Agents may work on this phone', false), 'the person switches off: Agents may work on this phone');
    await goesOn(held, 'agents off'); check(helper() === held, `the same helper (${held} → ${helper() || 'NOT THERE'})`); check(await agentsSwitch('Agents may work on this phone', true), 'and on again'); sh('input keyevent 3'); await sleep(3000);
  }
  held = await helperAway('link-4b'); useOff(); await goesOn(held, 'phone use off in Android’s settings'); check(helper() === held, `the same helper (${held} → ${helper() || 'NOT THERE'})`); check(await serviceOn(), 'phone use is on again'); await sleep(3000);
});

// ---- what "Turn off" gives back
/** All of it is given back. `had`: the lines of Autark's key in dumpsys adb just before "Turn off". */
async function allBack(which, had, ms = 15_000) {
  check(await until(() => !right(), ms, 1000), `${which}: the app gave back its right to settings`);
  check(await until(() => helper() === '', 10_000, 1000), `${which}: the helper has ended`);
  check(setting('adb_enabled') === usbWas, `${which}: USB debugging is as before the set-up (${usbWas} → ${setting('adb_enabled')})`);
  const gone = await until(() => keys().length <= keysWere, 10_000, 1000);
  if (had <= keysWere) say(`LOOK ${which}: dumpsys adb listed ${keysWere} lines of Autark's key before the set-up and ${had} with it, so it cannot show that this one is gone`);
  else if (gone) say(`OK   ${which}: Android no longer lists Autark's key (${had} → ${keys().length})`);
  // The one image with root here; its key file was made by root and handed over by the workflow. Whether a real Android 12 keeps the line is open.
  else if (SDK === 31) say(`LOOK ${which}: Android 12's image still lists Autark's key (${had} → ${keys().length}):`, keys().join(' ; '));
  else check(false, `${which}: Android no longer lists Autark's key (before the set-up ${keysWere}, before "Turn off" ${had}, now ${keys().length}): ${keys().join(' ; ')}`);
  check(await until(() => !/name="(paired|networks|names|points|wireless_before|wireless_by_us|usb_debugging_by_us)"/.test(kept()), 10_000, 1000), `${which}: the app remembers nothing of it: ${kept().slice(0, 200)}`);
}
const onPage = () => front().includes('ShellSetup');
const turnOn = async () => { await tapText(/^Turn on$/); await sleep(2500); await finger(); return check(await until(() => /Turn off/i.test(words()), 12_000, 1000), 'the fingerprint switches it on'); };
/** The whole set-up once more, on Wi-Fi. What a failed step left switched on is switched off first. */
/** A step that broke may have left the set-up half way: the open page is switched off first, so that its red line does not make the next steps red too. */
async function switchedOff() {
  if (!/Turn off/.test(words())) return;
  say('LOOK a step before left it switched on, so it is switched off first'); await turnOff(); await sleep(15_000); sh('settings put global adb_wifi_enabled 0');
}
async function setUp(label) {
  await wifi(true); await online(90_000); if (!(await openFullAccess())) throw new Error('the page did not open for the set-up'); await sleep(1500);
  await switchedOff();
  keysWere = keys().length; if (!(await turnOn())) throw new Error('it was not switched on'); await pairing(label);
  if (!check(helper() !== '' && right(), 'the helper runs, the app holds the right to settings')) throw new Error('the set-up did not finish');
}
/** Seconds since Autark's process began; the emulator does not sleep in that time. */
const processAge = () => { const [seconds = 0, minutes = 0, hours = 0, days = 0] = sh(`ps -o ETIME= -p ${appPid()}`).trim().split(/[:-]/).map(Number).reverse(); return seconds + 60 * minutes + 3600 * hours + 86_400 * days; };
/** Reads the open page again and again until `done`, and keeps every different text of it. */
async function watched(done, ms) {
  const seen = [], end = Date.now() + ms, look = () => { const page = words(); if (page.includes('changed stays.') && !seen.includes(below(page))) seen.push(below(page)); };
  for (;;) { look(); const ok = done(); if (ok || Date.now() > end) { if (ok) { await sleep(1500); look(); } return { ok: !!ok, seen }; } await sleep(400); }
}
/** Where the app may switch wireless debugging itself, the page never blames debugging that is on, and never sends the person to do it. */
const neverSays = (seen, when) => check(seen.length > 0 && !seen.some((page) => SAYS.debuggingOff.test(page) || SAYS.onlyYou.test(page)), `${when} the page never says that debugging is off or that only the person can switch it on: ${seen.join(' || ') || 'THE PAGE WAS NOT READ'}`);

/** Writes down on the phone itself when wireless debugging goes on and off. */
const wire = () => { writeFileSync('/tmp/wire.sh', 'last=x; while [ ! -e /data/local/tmp/wire.stop ]; do n=$(settings get global adb_wifi_enabled); if [ "$n" != "$last" ]; then echo "$(cut -d" " -f1 /proc/uptime) $n"; last=$n; fi; sleep 0.2; done\n'); adb('push', '/tmp/wire.sh', '/data/local/tmp/wire.sh'); sh('rm -f /data/local/tmp/wire.stop /data/local/tmp/wire.txt; (nohup sh /data/local/tmp/wire.sh > /data/local/tmp/wire.txt 2>&1 &)'); };
const wired = (when) => { const lines = sh('cat /data/local/tmp/wire.txt; touch /data/local/tmp/wire.stop').split('\n').map((line) => line.trim().split(' ')).filter((one) => one.length === 2), on = []; lines.forEach(([at, is], i) => { if (is === '1') on.push(lines[i + 1] ? `${(lines[i + 1][0] - at).toFixed(1)} s` : 'until now'); }); say(`LOOK ${when} wireless debugging was on: ${on.join(', ') || 'never'}`); return on; };
let restarts = 0;
const reboot = async () => { keepLog(`before-restart-${++restarts}`); adb('reboot'); await sleep(8000); adb('wait-for-device'); await until(() => sh('getprop sys.boot_completed') === '1', 240_000, 2000); await sleep(8000); adb('logcat', '-G', '8M'); };
await step('9 the phone restarts beside its Wi-Fi', async () => {
  await wifi(true); await sleep(8000); say(net()); await reboot(); wire(); say('after the start:', net(), '| helper:', helper() || 'none'); check(await byHand(), 'the person unlocks it');
  if (bySelf()) { const from = Date.now(); check(await until(() => helper() !== '', 120_000, 1500), `the helper is back by itself, ${((Date.now() - from) / 1000).toFixed(0)} s after the unlocking, with no tap and Autark not opened`); }
  check(await appAgain(), 'the opened app is linked again');
  if (!bySelf()) { if (!(await needsPerson('restart-'))) check(await byPerson('restart-'), `${ways()} the helper is back`); sh('input keyevent 3'); }
  await sleep(6000); check(setting('adb_wifi_enabled') !== '1', 'wireless debugging is off again'); wired('after the restart'); await wifi(false); check(await online(90_000), 'online over mobile data'); const it = await works('after-restart'); check(it.ok, `it works without Wi-Fi after the restart: ${it.said}`);
});

await step('10 the phone restarts away from any Wi-Fi', async () => {
  await reboot(); check(await byHand(), 'the person unlocks it'); check(await appAgain(), 'linked over mobile data'); say(net()); const row = await phoneRow();
  const ask = () => doing('no-wifi', [tool('phone.connect', { phone: row.n }), tool('phone.open', { package: AGENT })]); let run = await ask();
  // Right after a start this machine's emulator can be so slow that Android ends Autark for not answering (37.0 in run 51253346885: the processor was full, Autark had 3 to 10 % of it). The person opens it again then, and the agent asks again. What it has to hear stays the same.
  for (let i = 0; i < 2 && /not connected through the Autark app/.test(await run.said(0, 500)); i += 1) { say('LOOK Autark was not linked when the agent asked:', await run.said(0, 160), '| Android:', sh(`logcat -d -b events | grep am_anr | grep ${APP} | tail -1`).slice(0, 260) || 'no word of it not answering'); await appAgain(); run = await ask(); }
  say('phone.connect:', await run.said(0, 500)); say('phone.open:', await run.said(1, 500));
  check((bySelf() ? /Wi-Fi/ : /on Wi-Fi they tap/i).test(await run.said(0, 500)), 'the agent hears what it waits for'); sh(`am force-stop ${AGENT}`); sh('input keyevent 3');
  if (bySelf()) {
    check(await openFullAccess(), 'the page opens'); await sleep(1500); shot('away-page'); const away = below(); check(SAYS.idle.test(away), `away from Wi-Fi the page says that it comes back by itself: ${away}`); neverSays([away], 'away from Wi-Fi');
    sh('svc wifi enable'); const from = Date.now(), back = await watched(() => helper() !== '', 120_000); check(back.ok, `on the known Wi-Fi it comes back by itself after ${((Date.now() - from) / 1000).toFixed(0)} s`); neverSays(back.seen, 'on the way back'); shot('back-page'); sh('input keyevent 3'); await sleep(6000); await wifi(false); await online(90_000); const it = await works('back-from-wifi'); check(it.ok, `and works without it: ${it.said}`); }
  else { // away from Wi-Fi the page has to say already what will be needed there
    await pageAsks('away-'); sh('input keyevent 3'); await wifi(true); await sleep(5000); check(await byPerson('back-'), `on Wi-Fi again, ${ways()} it is back`); await sleep(6000); check(setting('adb_wifi_enabled') !== '1', 'wireless debugging is off again');
    sh('input keyevent 3'); await wifi(false); await online(90_000); const it = await works('back-from-wifi'); check(it.ok, `and works without it: ${it.said}`);
  }
  // Seldom, so only looked at: the helper gone while the phone runs on. The restart of 10b ends what is left.
  if (SDK >= 33) { await leaveOther(); sh(`kill -9 ${helper()}`); await sleep(1500); const none = helper(); useOff(); await sleep(8000); say('LOOK the helper ended by hand', none ? `(${none} is there)` : '(none is there)', 'and then phone use off: what another agent left', other() ? `goes on: ${other()}` : 'has ended', '| helper:', helper() || 'none'); await serviceOn(); await sleep(3000); }
});

await step('10b more than a week away, then a restart', async () => {
  if (SDK < 33) { notHere('not on Android 12: it asks the person after every restart anyway'); return; }
  // A userdebug image's adbd takes every key (run 51236373370). Joining the Wi-Fi brings back the helper step 10 ended.
  if (sh('getprop ro.build.type') !== 'user') { say('CANNOT BE SHOWN on this image: its build is', sh('getprop ro.build.type'), 'and takes every key; the user images of Android 13, 14, 16 and 17 show it'); endOther(); await wifi(true); await until(() => helper() !== '', 90_000, 1000); return; }
  await wifi(true); await online(90_000); sh('settings put global adb_allowed_connection_time 60000'); await sleep(80_000); await reboot(); check(await byHand(), 'the person unlocks it'); await sleep(45_000);
  say('left over after the restart:', other() || 'nothing');
  const forgotten = () => { say('notices:', sh('dumpsys notification --noredact | grep -o "Android has forgotten Autark[^)]*" | sort -u') || 'none', '| helper:', helper() || 'none'); check(/forgotten/.test(sh('dumpsys notification --noredact')), 'the phone says that Android has forgotten Autark'); sh('cmd statusbar expand-notifications'); };
  if (bySelf()) { forgotten(); await sleep(1500); shot('forgotten-notice'); sh('cmd statusbar collapse'); }
  check(await appAgain(), 'linked again');
  // Where the app cannot reach Android's debugging by itself, the forgotten key shows only once the person has switched it on and tapped Connect.
  if (hand) { await needsPerson('week-'); check(await bySwitch('week-', () => /Please pair it again/.test(words())), 'after the switch in Android and Connect the page asks for a new pairing'); sh('input keyevent 3'); await sleep(1500); }
  const row = await phoneRow(); const run = await doing('forgotten', [tool('phone.connect', { phone: row.n })]); say(await run.said(0, 500)); check(/pair/i.test(await run.said(0, 500)), 'the agent hears that the person has to pair again'); if (hand) { forgotten(); await sleep(1500); shot('forgotten-notice'); sh('cmd statusbar collapse'); }
  sh('settings delete global adb_allowed_connection_time'); check(await openFullAccess(), 'the page opens'); await sleep(1500); shot('forgotten-page'); say('the page:', words()); check(/Please pair it again/.test(words()), 'the page asks for a new pairing');
  await pairing('again-'); check(helper() !== '', 'the helper runs again'); const it = await works('paired-again'); check(it.ok, `it works after pairing again: ${it.said}`); sh('input keyevent 3');
});

await step('10c this company switches it off, another one keeps it', async () => {
  // The second company is written into the app's own file, as its switch would write it; the app reads it at its next start.
  const change = async (expression) => { sh(`run-as ${APP} sed -i '${expression}' shared_prefs/full_access.xml`); await endApp(); await sleep(1500); return appAgain(); };
  await wifi(true); await online(90_000); const row = await phoneRow(), pid = helper();
  check(await change(`s#</map>#<long name="grant:${OTHER}" value="1" /></map>#`) && kept().includes(`grant:${OTHER}`), 'a second company has full access on this phone');
  await doing('link-two', [tool('phone.connect', { phone: row.n })]); check(pcPhones().length === 1, `open: ${pcPhones().join(', ')}`); await leave(); await leaveOther();
  check(await openFullAccess(), 'the page opens'); await sleep(1000); await tapText(/^Turn off$/);
  check(await until(() => left() === '', 10_000), `"Turn off": what this company's agent left running has ended ${left()}`); await sleep(5000); shot('one-of-two-off');
  check(other() !== '', `what the other company's agent left running goes on: ${other() || 'IT IS GONE'}`);
  check(helper() !== '' && helper() === pid && kept().includes(`grant:${OTHER}`), `the other company keeps it, with the same helper (${pid} → ${helper() || 'NOT THERE'})`);
  const run = await doing('one-off', [tool('phone.connect', { phone: row.n })]); say(await run.said(0, 400)); check(/REFUSED/.test(await run.said(0)) && pcPhones().length === 0, 'this company’s agents get no ADB any more');
  if (!front().includes('ShellSetup')) await openFullAccess();
  await tapText(/^Turn on$/); await sleep(2500); await finger(); check(await until(() => /Turn off/i.test(words()), 12_000, 1000), `the fingerprint alone switches it on again: ${words().slice(0, 300)}`); shot('on-again');
  // The same while the helper is away. On mobile data: beside its Wi-Fi the app would start another helper in that time.
  sh('input keyevent 3'); await wifi(false); check(await online(90_000), 'on mobile data'); const held = await helperAway('link-two-away'); check(await openFullAccess(), 'the page opens'); await sleep(1500); shot('page-without-helper'); say('the page without its helper:', words());
  check(await turnOff(), 'the person taps "Turn off"'); await goesOn(held, '"Turn off" of one of two companies'); check(other() !== '', `what the other company's agent left running goes on: ${other() || 'IT IS GONE'}`); check(helper() === held && kept().includes(`grant:${OTHER}`), `the other company keeps it, with the same helper (${held} → ${helper() || 'NOT THERE'})`);
  if (!front().includes('ShellSetup')) await openFullAccess();
  await tapText(/^Turn on$/); await sleep(2500); await finger(); const onAgain = await until(() => /Turn off/i.test(words()), 12_000, 1000); check(onAgain, 'the fingerprint switches it on again'); if (!onAgain) { shot('not-on-again'); say('the page:', words()); } sh('input keyevent 3'); await wifi(true); await online(90_000);
  endOther(); check(await change(`s#<long name="grant:${OTHER}"[^>]*>##`) && !kept().includes(OTHER), 'the second company is gone again'); await until(() => helper() !== '', 20_000);
});

await step('10d the person force-stops Autark', async () => {
  await wifi(true); await online(90_000); await linked('link-5'); await leave(); const was = helper(), from = Date.now(); sh(`am force-stop ${APP}`);
  check(await until(() => helper() !== was, 20_000) && helper() === '', `Force stop: the helper has ended after ${((Date.now() - from) / 1000).toFixed(0)} s (${was} → ${helper() || 'none'})`); check(await until(() => left() === '', 5000), `Force stop: what the agent left running has ended ${left()}`); endLeft();
  check(!appPid(), `Autark stays stopped ${appPid() || ''}`); say('phone use in Android now:', sh('settings get secure enabled_accessibility_services'));
  check(await appAgain(), 'opened again and phone use on, Autark is linked'); const again = Date.now();
  if (bySelf()) check(await until(() => helper() !== '', 90_000, 1000), `beside its Wi-Fi the helper comes back by itself, ${((Date.now() - again) / 1000).toFixed(0)} s after that`);
  else { check(await byPerson('stopped-'), `${ways()} the helper is back`); await sleep(6000); check(setting('adb_wifi_enabled') !== '1', 'wireless debugging is off again'); }
  await sleep(6000); await linked('link-6'); sh('input keyevent 3');
});

await step('11 the person switches it off', async () => {
  const row = await phoneRow(); await wifi(true); await online(90_000); say('held before:', sh(`dumpsys package ${APP} | grep "WRITE_SECURE_SETTINGS: granted"`)); await doing('link-3', [tool('phone.connect', { phone: row.n })]); await leave(); await openFullAccess(); await sleep(1000); shot('page-on'); const had = keys().length; await tapText(/^Turn off$/); await sleep(5000); shot('page-off');
  check(await until(() => helper() === '', 10_000), 'the helper has ended'); check(await until(() => left() === '', 5000), `what the agent left running has ended ${left()}`); check(!/WRITE_SECURE_SETTINGS: granted=true/.test(sh(`dumpsys package ${APP}`)), 'the app gave back its right to settings');
  say('kept in the app:', sh(`run-as ${APP} ls shared_prefs | grep -i full`) || 'nothing', sh(`run-as ${APP} cat shared_prefs/full_access.xml`).replace(/\s+/g, ' ').slice(0, 200)); say(net()); say('keys Android still knows:', sh('dumpsys adb').split('\n').filter((line) => /autark/i.test(line)).length); await allBack('step 11', had);
  const run = await doing('after-off', [tool('phone.connect', { phone: row.n })]); say(await run.said(0, 400)); check(/REFUSED/.test(await run.said(0)) && pcPhones().length === 0, 'no agent gets ADB any more');
});

await step('11b set up once more, and the last company switched off while the helper is away', async () => {
  const row = await phoneRow(); check(await openFullAccess(), 'the page opens'); await tapText(/^Turn on$/); await sleep(2500); await finger(); check(await until(() => /Turn off/i.test(words()), 12_000, 1000), 'the fingerprint switches it on');
  await pairing('once-more-'); check(helper() !== '', 'the helper runs again'); sh('input keyevent 3'); await wifi(false); check(await online(90_000), 'on mobile data');
  const had = keys().length, held = await helperAway('link-last'); check(await openFullAccess(), 'the page opens'); await sleep(1500); check(await turnOff(), 'the person taps "Turn off"'); await goesOn(held, '"Turn off" of the last company');
  check(await until(() => helper() === '', 25_000), `the helper has ended itself (${held} → ${helper() || 'none'})`); await sleep(2000); shot('last-off-without-helper'); check(!/WRITE_SECURE_SETTINGS: granted=true/.test(sh(`dumpsys package ${APP}`)), 'the app gave back its right to settings, although the helper was away'); say('kept in the app:', sh(`run-as ${APP} cat shared_prefs/full_access.xml`).replace(/\s+/g, ' ').slice(0, 200)); await allBack('step 11b', had);
  const run = await doing('after-last-off', [tool('phone.connect', { phone: row.n })]); say(await run.said(0, 400)); check(/REFUSED/.test(await run.said(0)) && pcPhones().length === 0, 'no agent gets ADB any more');
});

await step('11c switched off after a restart away from Wi-Fi: the right goes back on the next Wi-Fi it knows', async () => {
  if (!bySelf()) { notHere('not here: this Android starts its debugging only with the person, so the app keeps that right until a new set-up is switched off'); return; }
  const held = right;
  await wifi(true); await online(90_000); check(await openFullAccess(), 'the page opens'); await tapText(/^Turn on$/); await sleep(2500); await finger(); check(await until(() => /Turn off/i.test(words()), 12_000, 1000), 'the fingerprint switches it on');
  await pairing('last-'); check(helper() !== '' && held(), 'the helper runs, the app holds the right to settings'); sh('input keyevent 3'); await wifi(false);
  await reboot(); check(await byHand(), 'the person unlocks it'); check(await appAgain(), 'linked over mobile data'); check(helper() === '', 'no helper without Wi-Fi');
  check(await openFullAccess(), 'the page opens'); await sleep(1500); check(await turnOff(), 'the person taps "Turn off"'); await sleep(20_000); shot('off-away'); check(held(), 'away from Wi-Fi nothing on the phone can take the right back yet'); check(SAYS.waits.test(below()), `and the page says that it goes back by itself on a Wi-Fi: ${below()}`); say(`LOOK lines of Autark's key in dumpsys adb: ${keys().length}; over this way the app cannot take its key out of Android's list`); sh('input keyevent 3');
  await wifi(true); const from = Date.now(); check(await until(() => !held(), 90_000, 1000), `on the known Wi-Fi the app gave back its right to settings after ${((Date.now() - from) / 1000).toFixed(0)} s`);
  check(await until(() => !/paired/.test(kept()), 20_000, 1000), `and remembers nothing: ${kept().slice(0, 200)}`); await sleep(4000); check(setting('adb_wifi_enabled') !== '1', 'wireless debugging is off again'); check(helper() === '', 'no helper was started for it');
  check(await openFullAccess(), 'the page opens'); await sleep(1500); shot('off-given-back'); const page = below(); check(!SAYS.waits.test(page) && !SAYS.late.test(page) && !SAYS.stuck.test(page), `the page says nothing of it any more: ${page}`); check(setting('adb_enabled') === usbWas, 'USB debugging is as before the set-up'); sh('input keyevent 3');
});

// ---- 12: the small points of 3.1.62. Each step sets up what it needs and gives it back, so one that fails leaves the next its own chance.
await step('12a the line under "Turn on", and the page without a connection', async () => {
  await wifi(true); await online(90_000); check(await openFullAccess(), 'the page opens'); await sleep(1500); await switchedOff(); const start = below();
  await tapText(/^Turn on$/); await sleep(2500); shot('finger-back'); sh('input keyevent 4'); await sleep(2000); const line = below();
  say(line === start ? 'LOOK Back at the finger left no line, so Cancel had none to take away' : `after Back at the finger the page says: ${line}`);
  await tapText(/^Turn on$/); await sleep(2500); shot('finger-cancel'); check(await tapText(/^Cancel$/, 5000), 'Android’s question has a Cancel'); await sleep(2000); const after = below(); shot('after-cancel');
  check(onPage() && after === start, `after Cancel no line is left under the button: ${after}`);
  const night = /Night mode: (\w+)/.exec(sh('cmd uimode night'))?.[1] ?? 'no';
  try {
    // Setting it up runs on the phone alone, so without a connection to the PC nothing is refused: the page stays as it is and "Turn on" asks for the finger.
    sh('svc wifi disable; svc data disable'); check(await until(async () => (await phoneRow())?.status !== 'online', 150_000, 1500), 'the PC does not reach the phone'); await sleep(5000);
    check(onPage() && below() === start, `without a connection the open page stays as it was: ${below()}`); shot('offline');
    await tapText(/^Turn on$/, 5000); await sleep(2500); check(await tapText(/^Cancel$/, 5000), '"Turn on" asks for the finger there too'); await sleep(2000); check(onPage() && below() === start, `and after Cancel no line is left: ${below()}`);
    // Android makes the page anew when dark mode changes: the same way as when it is opened, and that on every version without a connection.
    const relaunched = () => sh('logcat -d -b events | grep -c "wm_relaunch.*ShellSetup"'), was = relaunched(); sh(`cmd uimode night ${night === 'yes' ? 'no' : 'yes'}`); await sleep(4000);
    if (relaunched() === was) say('LOOK Android’s log does not say that the page was made anew');
    check(onPage() && below() === start, `made anew without a connection the page stays: ${below()}`); shot('offline-anew');
    const made = () => Number(sh('logcat -d -b events | grep -c "wm_create_activity.*ShellSetup"')), before = made(); sh('input keyevent 3'); await sleep(1000);
    if (await openFullAccess()) { await sleep(4000); check(onPage() && below() === start, `opened from Autark without a connection it stays: ${below()}`); }
    else if (made() > before) check(false, `opened from Autark without a connection the page stays; it was opened and is gone again: ${front()}`);
    else say('LOOK without a connection Autark’s own settings do not lead to the page here, so only the page made anew shows it');
  } finally { sh(`cmd uimode night ${night}; svc data enable`); await wifi(true); sh('input keyevent 3'); }
  check(await online(120_000), 'online again');
}, 7);

await step('12b the person’s own wireless debugging stays on', async () => {
  await wifi(true); await online(90_000);
  if (await openFullAccess()) { await sleep(1500); await switchedOff(); }
  try {
    sh('am start -a android.settings.APPLICATION_DEVELOPMENT_SETTINGS'); await sleep(2500); await wirelessOn('own-');
    if (!check(setting('adb_wifi_enabled') === '1', 'the person has wireless debugging on for themselves, before any set-up')) return;
    sh('input keyevent 3'); await setUp('own-');
    const still = check(setting('adb_wifi_enabled') === '1', 'after the set-up the person’s own wireless debugging is still on');
    const had = keys().length; check(await turnOff(), 'the person taps "Turn off"'); await allBack('their own wireless debugging on', had); await sleep(5000);
    if (still) check(setting('adb_wifi_enabled') === '1', 'after "Turn off" the person’s own wireless debugging is still on');
  } finally { sh('settings put global adb_wifi_enabled 0; input keyevent 3'); await sleep(2000); }
}, 5);

await step('12c switched off and at once on again', async () => {
  await setUp('gap-'); const pid = helper(), asks = /Once, on Wi-Fi:|Please pair it again/; let spot;
  // The gap for certain: the helper is held still, so "Turn off" cannot be through before "Turn on" is approved.
  sh(`kill -STOP ${pid}`);
  try {
    check(await turnOff(), 'the person taps "Turn off"'); await sleep(800); const all = nodes(), button = all.find((node) => of(node, 'text') === 'Turn on'); spot = button && middle(button);
    check(SAYS.late.test(below(words(all))) && right(), `the helper is there and has not taken the right yet, and the page says that it is still being given back: ${below(words(all))}`); await turnOn();
  } finally { sh(`kill -CONT ${pid}`); }
  await sleep(10_000); const on = () => helper() !== '' && right() && /It is on\./.test(words());
  check(await until(on, 50_000, 1000) && !asks.test(words()), `on again before "Turn off" was through: it is on without a new pairing (${pid} → ${helper() || 'NOT THERE'}): ${below()}`); shot('gap-held');
  // As fast as a hand can be. Once the pairing is given back too, a new one is asked for; that is known and only noted.
  if (asks.test(words())) await pairing('gap-mend-');
  const off = nodes().find((node) => of(node, 'text') === 'Turn off'), first = off && middle(off);
  if (check(first && spot, 'both buttons are there to tap')) {
    sh(`input tap ${first.x} ${first.y}; sleep 0.4; input tap ${spot.x} ${spot.y}`); await sleep(1000); await finger();
    if (!(await until(() => /Turn off/.test(words()), 6000, 700))) {
      if (words().split(' / ').includes('Turn on')) { say('LOOK the second tap came before the button was there, once more'); await tapText(/^Turn on$/); await sleep(2500); } else say('LOOK the finger came too early, once more');
      await finger();
    }
    await sleep(12_000); const how = await until(() => (asks.test(words()) ? 'pair' : on() && 'on'), 50_000, 1000); shot('gap-fast');
    if (how === 'pair') { say('LOOK two quick taps: "Turn off" was already through, so a new pairing is asked for (known limit)'); await pairing('gap-again-'); }
    else check(how === 'on', `two quick taps: it is on again within a minute, or a new pairing is asked for: ${below()}`);
  }
  const had = keys().length; check(await turnOff(), 'the person taps "Turn off"'); await allBack('off for good', had); sh('input keyevent 3');
}, 6);

await step('12d switched off while the helper is held back for 40 s', async () => {
  if (bySelf()) { notHere('not here: this Android lets the app give its right back by itself on a Wi-Fi (11c)'); return; }
  await setUp('late-'); sh('input keyevent 3'); await wifi(false); check(await online(90_000), 'on mobile data'); const had = keys().length, held = await helperAway('link-late');
  check(await openFullAccess(), 'the page opens'); await sleep(1000); const age = processAge(); say(`Autark's process is ${age} s old; it waits for its helper until it is 120 s old`);
  check(await turnOff(), 'the person taps "Turn off"'); await sleep(1500); shot('late');
  if (!(age <= 95)) { sh(`kill -CONT ${held}`); check(false, `the harness was too slow for this step: Autark's process was ${age} s old already`); await sleep(20_000); return; }
  check(SAYS.late.test(below()) && right(), `the page says that it is still being given back: ${below()}`);
  const hold = Math.min(35, 105 - age); if (hold < 35) say(`LOOK the helper is held for ${hold + 5} s only, because Autark's process was ${age} s old`); await sleep(hold * 1000);
  check(SAYS.late.test(below()) && right(), `and says so for as long as the helper is away: ${below()}`);
  await goesOn(held, '"Turn off"'); await allBack('the helper came late', had, 45_000);
  check(await until(() => below() === 'Turn on', 8000, 1000), `nothing is held any more, and the page says nothing of it: ${below()}`); shot('late-done'); sh('input keyevent 3');
}, 6);

await step('12e switched off after the helper was killed', async () => {
  if (bySelf()) { notHere('not here: this Android lets the app give its right back by itself on a Wi-Fi (11c)'); return; }
  await setUp('stuck-'); sh('input keyevent 3'); await wifi(false); check(await online(90_000), 'on mobile data'); const pid = helper(); sh(`kill -9 ${pid}`);
  check(await until(() => helper() === '', 5000), `the helper is killed (${pid})`); await sleep(4000); check(await openFullAccess(), 'the page opens'); await sleep(1500); check(await turnOff(), 'the person taps "Turn off"'); await sleep(1500);
  const from = Date.now(), page = await watched(() => processAge() > 150 && Date.now() - from > 10_000, 200_000); say('the page said meanwhile:', page.seen.join(' || ')); shot('stuck');
  check(page.ok && SAYS.stuck.test(below()) && right(), `after 150 s the page says that Autark cannot give it back by itself, and that is so: ${below()}`);
  // What the sentence promises: set up and switched off again, it goes.
  await setUp('stuck-again-'); const had = keys().length; check(await turnOff(), 'the person taps "Turn off"'); await allBack('set up once more and switched off', had);
  check(await until(() => below() === 'Turn on', 8000, 1000), `the page says nothing of it any more: ${below()}`); sh('input keyevent 3');
}, 9);

await step('12f a search that finds nothing is not "Debugging is off"', async () => {
  if (SDK <= 36 || !bySelf()) { notHere('not here: only from Android 17 on the search alone tells whether debugging is on, and the newest beta leaves the switch to the person'); return; }
  /** What the app wrote for each try that did not get through, since the phone's start. */
  const misses = (when) => { const lines = adb('logcat', '-d', '-s', 'AutarkFullAccess:*').split('\n').filter((one) => /not back yet/.test(one)); say(`LOOK ${when}: ${lines.length} tries did not get through`, [...new Set(lines.map((one) => one.replace(/^.*not back yet: /, '').slice(0, 120)))].join(' ; ')); };
  await setUp('search-'); sh('input keyevent 3'); await wifi(false); await reboot(); check(await byHand(), 'the person unlocks it'); check(await appAgain(), 'linked over mobile data');
  check(await openFullAccess(), 'the page opens'); await sleep(1500); check(SAYS.idle.test(below()), `away from Wi-Fi the page says that it comes back by itself: ${below()}`);
  const seen = [];
  for (const seconds of [4, 7, 10]) { // the Wi-Fi goes again in the middle of the app's look
    sh('svc wifi enable'); await until(() => /inet /.test(sh('ip -4 -o addr show wlan0 2>/dev/null')), 40_000, 400); seen.push(...(await watched(() => false, seconds * 1000)).seen); sh('svc wifi disable'); seen.push(...(await watched(() => false, 8000)).seen);
  }
  misses('after three short Wi-Fis'); say('LOOK after them the helper is', helper() ? 'there already' : 'not there yet'); neverSays(seen, 'while the Wi-Fi comes and goes');
  sh('svc wifi enable'); const last = await watched(() => helper() !== '', 150_000); check(last.ok, 'on the Wi-Fi that stays the helper comes back by itself'); neverSays(last.seen, 'until then');
  for (const which of ['second', 'third']) {
    await wifi(true); await sleep(8000); sh('input keyevent 3'); await reboot(); check(await byHand(), 'the person unlocks it'); check(await openFullAccess(), 'the page opens');
    const back = await watched(() => helper() !== '', 150_000); check(back.ok, `the ${which} restart beside its Wi-Fi: the helper is back by itself`); neverSays(back.seen, `the ${which} restart`); misses(`the ${which} restart`);
  }
  await sleep(8000); await online(90_000); if (!onPage()) check(await openFullAccess(), 'the page opens'); const had = keys().length; check(await turnOff(), 'the person taps "Turn off"'); await allBack('after three restarts', had); sh('input keyevent 3');
}, 15);

// ---- 13: the rights stay (14.1.6). With BUILD=before the same steps show what the app did until then.
const set = async (label) => { await wifi(true); if (!helper() || !right() || !/name="paired"/.test(kept())) await setUp(label); sh('input keyevent 3'); };
const pairedAt = () => Number(/name="paired" value="(\d+)"/.exec(kept())?.[1] ?? 0);
await step('13a longer without Wi-Fi than Android keeps a key, then a restart', async () => {
  await set('keep-'); const first = pairedAt(); sh('settings put global adb_allowed_connection_time 300000');
  if (AFTER) sh(`run-as ${APP} mkdir -p files; run-as ${APP} touch files/renew-soon`); // the proof's build renews every half minute then, instead of once a day
  try {
    await wifi(false); wire(); say(net()); await sleep(330_000); const last = pairedAt(); say(`the pairing the app remembers is ${((last - first) / 1000).toFixed(0)} s younger than at the start`); wired('in these 330 s');
    if (AFTER) check(last > first + 240_000, 'without Wi-Fi the key was renewed again and again'); else say('LOOK without the change the key was renewed:', last > first ? 'yes' : 'no');
    if (SDK < 33) say('CANNOT BE SHOWN on this image that the key would be forgotten otherwise: it is a userdebug build and takes every key');
    await reboot(); check(await byHand(), 'the person unlocks it'); check(await appAgain(), 'linked over mobile data'); await wifi(true); const from = Date.now();
    if (bySelf()) check(await until(() => helper() !== '', 120_000, 1500), `back on its Wi-Fi the helper comes back by itself, after ${((Date.now() - from) / 1000).toFixed(0)} s`);
    else check(await byPerson('kept-'), `${ways()} the helper is back`);
    say('notices:', sh('dumpsys notification --noredact | grep -o "Android has forgotten Autark[^)]*" | sort -u') || 'none'); await sleep(6000); check(setting('adb_wifi_enabled') !== '1', 'wireless debugging is off again');
  } finally { sh(`settings delete global adb_allowed_connection_time; run-as ${APP} rm -f files/renew-soon; input keyevent 3`); }
}, 12);

// 4112 is the notice, 4114 its group's summary. Android would bundle a notice that stands in no group, and a tap on the bundle opens the app.
const asks = () => sh('cmd notification list').split('\n').filter((line) => line.includes(APP)).map((line) => line.trim());
const groups = () => sh(`dumpsys notification --noredact | grep -E '^ *NotificationRecord\\(.*pkg=${APP}|^ *groupKey='`).split('\n').map((line) => line.trim().replace(/^NotificationRecord.*? id=(\S+).*$/, 'id $1')).join(' · ');
const taken = () => check(!asks().some((key) => /\|411[24]\|/.test(key)), `nothing of the notice is left: ${asks().join(', ')}`);

await step('13b a Wi-Fi the person has not allowed yet', async () => {
  if (!bySelf()) { notHere('not here: this Android needs the person after every restart, on every Wi-Fi (step 9)'); return; }
  await set('other-'); const ssid = () => /SSID: "(.*?)"/.exec(sh('cmd wifi status'))?.[1] ?? '', numbers = (name) => sh('cmd wifi list-networks').split('\n').map((line) => line.trim().split(/\s+/)).filter((one) => one[1] === name).map((one) => one[0]);
  const home = ssid(), OTHER_PLACE = 'OtherPlace'; say('the emulator gets a second Wi-Fi:', adb('emu', 'wifi', 'add', OTHER_PLACE).replace(/\s+/g, ' ')); await sleep(10_000);
  let away = false;
  for (let i = 0; i < 4 && !away; i += 1) { sh('cmd wifi start-scan'); await sleep(5000); say('joining it:', sh(`cmd wifi connect-network ${OTHER_PLACE} open`).replace(/\s+/g, ' ').slice(0, 200)); away = !!(await until(() => ssid() === OTHER_PLACE, 25_000, 1500)); }
  try {
    if (away) for (const id of numbers(home)) sh(`cmd wifi forget-network ${id}`); else say('LOOK the second Wi-Fi could not be joined, so the app is made to forget its own one; Android still knows that one and does not ask');
    // Both of the emulator's Wi-Fis give out the same addresses, by which the app tells one from another. So it forgets those too.
    for (const key of away ? ['networks'] : ['networks', 'names', 'points']) sh(`run-as ${APP} sed -i '/<set name="${key}">/,/<\\/set>/d' shared_prefs/full_access.xml`);
    await endApp();
    // Android 13 lets nothing kill the app, so endApp crashed it. After a crash Autark links by itself only ten minutes later (CrashReport.pause) and shows its report first (run 51468482984). This step is about the Wi-Fi, so the report goes, as by the person's Continue.
    if (crashed) { sh(`run-as ${APP} rm -f files/last-crash.txt`); crashed = false; }
    await sleep(3000); say('the app knows:', kept().replace(/(<string>)[^<]*/g, '$1…').slice(0, 500));
    await reboot(); wire(); check(await byHand(), 'the person unlocks it'); check(await appAgain(), 'linked again'); await sleep(20_000); say(net(), '| on', ssid());
    check(helper() === '' && setting('adb_wifi_enabled') !== '1', 'there Autark switches nothing on by itself'); wired('until the person was asked');
    const row = await phoneRow(), asked = await doing('elsewhere', [tool('phone.connect', { phone: row.n })]), said = await asked.said(0, 700);
    check(SAYS.elsewhere.test(said), `the agent hears that the person has not allowed it on this Wi-Fi yet: ${said}`);
    check(/Full access is waiting for you/.test(sh('dumpsys notification --noredact')), 'a notice on the phone asks the person');
    sh('cmd statusbar expand-notifications'); await sleep(2000); shot('elsewhere-notice'); say('Autark’s notices:', asks().join(', '), '| groups:', groups()); wire();
    if (await tapText(/^Full access is waiting for you$/, 5000)) { await sleep(3000); shot('elsewhere-tapped'); if (away) { say('Android asks:', words()); check(await tapText(/^Allow$/, 20_000), 'Android asks for this Wi-Fi'); } }
    check(await until(() => helper() !== '', 60_000, 1000), 'one tap on the notice and Android’s Allow, and the helper is back'); await sleep(8000); shot('elsewhere-connected'); taken(); check(setting('adb_wifi_enabled') !== '1', 'wireless debugging is off again'); wired('for this connection'); sh('input keyevent 3');
    await reboot(); check(await byHand(), 'the person unlocks it'); check(await until(() => helper() !== '', 120_000, 1500), `after a further restart on this Wi-Fi (${ssid()}) it comes back by itself`); await sleep(6000); check(setting('adb_wifi_enabled') !== '1', 'wireless debugging is off again');
  } finally { if (away) { sh(`cmd wifi connect-network '${home}' open`); await until(() => ssid() === home, 40_000, 1500); for (const id of numbers(OTHER_PLACE)) sh(`cmd wifi forget-network ${id}`); say('home again:', ssid()); } await appAgain(); }
}, 12);

await step('13c Autark is ended in the very seconds it has wireless debugging on', async () => {
  if (!bySelf()) { notHere('not here: this Android lets the app switch it on only with the person'); return; }
  await set('ended-'); await online(90_000); await sleep(5000);
  const name = `ps -A -o PID,NAME | awk '$2=="${APP}"{print $1}'`;
  writeFileSync('/tmp/end.sh', `for i in $(seq 1 3000); do if [ "$(settings get global adb_wifi_enabled)" = 1 ]; then p=$(${name}); run-as ${APP} kill -9 $p; sleep 0.3; q=$(${name}); if [ "$q" = "$p" ]; then am crash $p; echo crashed; fi; echo "ended $p, wireless debugging then $(settings get global adb_wifi_enabled)"; exit; fi; sleep 0.02; done; echo never\n`);
  adb('push', '/tmp/end.sh', '/data/local/tmp/end.sh'); wire(); sh(`kill -9 ${helper()}`); await sleep(1000);
  // Android 13 lets nothing kill it, and a second crash within a minute brings the window of 13c3 (run 51442745829): there it is stopped first, and crashed once.
  if (SDK >= 34) await endApp(); else sh(`am force-stop ${APP}`);
  sh('rm -f /data/local/tmp/end.txt; (nohup sh /data/local/tmp/end.sh > /data/local/tmp/end.txt 2>&1 &)'); if (SDK < 34) useOn();
  await openApp(); const how = await until(() => sh('cat /data/local/tmp/end.txt').match(/[^]*^(ended|never)[^]*/m)?.[0], 90_000, 500); say('how it was ended:', how); if (/crashed/.test(how ?? '')) crashed = true;
  if (!check(/wireless debugging then 1/.test(how ?? ''), 'Autark was ended while it had wireless debugging on')) return;
  await sleep(3000); await openApp(); await online(90_000); check(await until(() => helper() !== '', 120_000, 1000), 'the helper is back by itself'); await sleep(12_000); wired('since then');
  check(setting('adb_wifi_enabled') !== '1', 'and wireless debugging is off again');
  if (setting('adb_wifi_enabled') === '1') sh('settings put global adb_wifi_enabled 0'); await serviceOn(); sh('input keyevent 3');
}, 6);

await step('13c2 the person force-stops Autark in these seconds', async () => {
  if (!bySelf()) { notHere('not here: this Android lets the app switch it on only with the person'); return; }
  await set('stopped-'); await online(90_000); await sleep(3000);
  writeFileSync('/tmp/stop.sh', `for i in $(seq 1 4000); do if [ "$(settings get global adb_wifi_enabled)" = 1 ] && [ -n "$(pidof autark_helper)" ]; then am force-stop ${APP}; echo "stopped beside the helper $(pidof autark_helper), wireless debugging then $(settings get global adb_wifi_enabled)"; exit; fi; sleep 0.02; done; echo never\n`);
  adb('push', '/tmp/stop.sh', '/data/local/tmp/stop.sh'); sh(`kill -9 ${helper()}`); await sleep(1000); sh(`am force-stop ${APP}`); wire();
  sh('rm -f /data/local/tmp/stop.txt; (nohup sh /data/local/tmp/stop.sh > /data/local/tmp/stop.txt 2>&1 &)'); useOn(); // by phone use alone, as after a restart: a window would open it again
  const how = await until(() => sh('cat /data/local/tmp/stop.txt').match(/[^]*^(stopped|never)[^]*/m)?.[0], 90_000, 500); say('how it was stopped:', how);
  if (!check(/stopped beside the helper \d+, wireless debugging then 1/.test(how ?? ''), 'Autark was force-stopped while the helper started and wireless debugging was on')) return;
  check(await until(() => setting('adb_wifi_enabled') !== '1', 20_000, 500), 'wireless debugging goes off all the same'); wired('then'); check(!appPid(), 'Autark stays stopped'); check(await until(() => helper() === '', 10_000, 500), 'and the helper has ended');
  if (setting('adb_wifi_enabled') === '1') sh('settings put global adb_wifi_enabled 0'); await serviceOn(); await openApp(); await online(90_000);
  check(await until(() => helper() !== '', 90_000, 1000), 'opened again, it comes back by itself'); await sleep(10_000); check(setting('adb_wifi_enabled') !== '1', 'and wireless debugging is off'); sh('input keyevent 3');
}, 6);

// Alone in its run: after such crashes Android waits minutes before it binds phone use again.
await step('13c3 Autark crashes twice in these seconds, and Android’s window stands over it', async () => {
  if (!bySelf()) { notHere('not here: this Android lets the app switch it on only with the person'); return; }
  await set('window-'); await online(90_000); await sleep(3000); const pid = `ps -A -o PID,NAME | awk '$2=="${APP}"{print $1}'`;
  writeFileSync('/tmp/twice.sh', `till() { for i in $(seq 1 1500); do n=$(settings get global adb_wifi_enabled); if [ "$1" = on ] && [ "$n" = 1 ]; then return 0; fi; if [ "$1" = off ] && [ "$n" != 1 ]; then return 0; fi; sleep 0.02; done; echo "never $1"; exit; }\ntill on; am crash $(${pid}); till off; till on; am crash $(${pid}); echo "crashed twice, wireless debugging then $(settings get global adb_wifi_enabled)"\n`);
  adb('push', '/tmp/twice.sh', '/data/local/tmp/twice.sh'); sh(`kill -9 ${helper()}`); await sleep(1000); sh(`am force-stop ${APP}`); wire(); sh('rm -f /data/local/tmp/twice.txt; (nohup sh /data/local/tmp/twice.sh > /data/local/tmp/twice.txt 2>&1 &)'); useOn(); crashed = true;
  const how = await until(() => sh('cat /data/local/tmp/twice.txt').match(/[^]*^(crashed twice|never)[^]*/m)?.[0], 150_000, 500); say('how it was ended:', how); await sleep(3000); shot('crash-window');
  if (!check(/wireless debugging then 1/.test(how ?? ''), 'Autark crashed again while it had wireless debugging on')) return; say(/keeps stopping|has stopped/.test(words()) ? 'Android’s window stands over it' : 'LOOK this Android shows no window');
  await sleep(100_000); const off = await until(() => setting('adb_wifi_enabled') !== '1', 60_000, 1000); await sleep(5000); const on = wired('then'); check(off && setting('adb_wifi_enabled') !== '1', 'wireless debugging goes off, although nothing reaches Autark');
  check(on.length <= 2, 'and it does not go on again and again: once for each of the two starts');
  await tapText(/^(Close app|OK)$/, 3000); await openApp(); await serviceOn(); check(await until(() => helper() !== '', 120_000, 1000), 'opened again, the helper is there'); await sleep(12_000); check(setting('adb_wifi_enabled') !== '1', 'and wireless debugging is off');
}, 8);

// ---- 14: the way over Wi-Fi beside the renewal, and what the review of the follow-up asked for. FIX is false for the app as beta.8 has it.
/** What only a proof's build reads: on the phone no-ports (the helper cannot read the open ports) and no-helper (a helper ends as it starts), in the app's own files renew-soon (half a minute is a day) and pair-slowly (8 s before it pairs). */
const marker = (name, on) => sh(on ? `touch /data/local/tmp/${name}; chmod 644 /data/local/tmp/${name}` : `rm -f /data/local/tmp/${name}`);
const inApp = (name, on) => sh(on ? `run-as ${APP} mkdir -p files; run-as ${APP} touch files/${name}` : `run-as ${APP} rm -f files/${name}`);
const plain = () => { for (const name of ['no-ports', 'no-helper']) marker(name, false); for (const name of ['renew-soon', 'pair-slowly']) inApp(name, false); };
const phoneTime = () => sh('date "+%m-%d %H:%M:%S.000"');
/** The app's and the helper's own lines since then. */
const lines = (since, what = /./) => adb('logcat', '-d', '-v', 'threadtime', '-T', since, '-s', 'AutarkFullAccess:V', 'AutarkHelper:V', 'AutarkProof:V').split('\n').filter((line) => /Autark(FullAccess|Helper|Proof)/.test(line) && what.test(line));
const short = (line) => clean(line).replace(/^\S+ (\S+)\s+\d+\s+\d+ \w /, '$1 ').slice(0, 200);
/** The app keeps its notes in memory, so one is changed in the file and the app ended at once (step 10c). */
const change = async (expression) => { sh(`run-as ${APP} sed -i '${expression}' shared_prefs/full_access.xml`); await endApp(); await sleep(1500); return appAgain(); };
const forget = async () => { if (!/name="announced"/.test(kept())) return true; const linkedAgain = await change('s#<long name="announced"[^>]*>##'); return linkedAgain && !/name="announced"/.test(kept()) && !!(await until(() => helper() !== '', 20_000, 1000)); };
const ASKS = '/tmp/shellgates/asks.txt', trips = [], seconds = (ms) => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(1)} s` : 'unknown');
/** The phone pings this machine twice a second, each with the phone's own time, so a way that stands still is seen without Autark. */
const pings = () => { if (sh('pgrep -f "[w]ay.sh"')) return; writeFileSync('/tmp/way.sh', 'while true; do a=$(date +%s%N); r=$(ping -c 1 -W 6 10.0.2.2 2>&1 | grep -o "time=[0-9.]*"); echo "$a ${r:-none}"; sleep 0.5; done\n'); adb('push', '/tmp/way.sh', '/data/local/tmp/way.sh'); sh('(nohup sh /data/local/tmp/way.sh >> /data/local/tmp/way.txt 2>&1 &)'); };
/** The phone's clock minus this machine's, in ms. */
const ahead = () => { const from = Date.now(), there = Number(sh('date +%s%N').slice(0, 13)); return there - (from + Date.now()) / 2; };
/** The way of one question, in ms: from the PC to the app, from there to the look, and until the app answers. */
const wayOf = (since) => {
  const sent = existsSync(ASKS) ? Number(readFileSync(ASKS, 'utf8').trim().split('\n').at(-1)) : NaN, off = ahead();
  const all = adb('logcat', '-d', '-v', 'epoch', '-T', since, '-s', 'AutarkProof:V').split('\n').map((line) => ({ at: Number(/^\s*(\d+\.\d+)/.exec(line)?.[1]) * 1000 - off, line })).filter((one) => one.at >= sent - 500);
  const first = (what, after = 0) => all.find((one) => one.at >= after && one.line.includes(what))?.at ?? NaN;
  const came = first('asked state'), looks = first('looks', came), search = first('search ', came), answered = first('answered ', came);
  return { sent, off, came: came - sent, looks: looks - came, search: search - came, answered: answered - came };
};
const question = async (label, again = false) => {
  pings(); const row = await phoneRow(), since = phoneTime(), run = await doing(label, [tool('phone.connect', { phone: row.n })]), said = await run.said(0, 700), late = /did not answer in time/.test(said);
  const way = wayOf(since); if (Number.isFinite(way.came)) trips.push(way.came);
  if (!late && !(way.came > 1500)) return said;
  if (late) { await sleep(8000); Object.assign(way, wayOf(since)); } // the app's own answer comes later
  say(`${late ? 'LOOK the PC heard nothing in 20 s' : 'the question came late'} (${label}): it was in the app after ${seconds(way.came)}, the app began to look after another ${seconds(way.looks)}, to search after ${seconds(way.search)}, and answered after ${seconds(way.answered)}; the phone's clock is ${seconds(way.off)} ahead`);
  const near = sh('cat /data/local/tmp/way.txt').split('\n').map((line) => line.trim().split(' ')).map(([at, took]) => ({ at: Number(String(at).slice(0, 13)) - way.off - way.sent, took })).filter((one) => one.at > -8000 && one.at < 24_000);
  say('  the phone’s pings from 8 s before until 24 s after, slow or lost:', near.filter((one) => !(Number(/time=([\d.]+)/.exec(one.took)?.[1]) < 300)).map((one) => `${seconds(one.at)} ${one.took}`).join(', ') || 'none', `of ${near.length}`);
  say('  its Wi-Fi searches:', adb('logcat', '-d', '-v', 'epoch', '-T', since).split('\n').filter((line) => /startScan uid|Scan result ready/.test(line)).map((line) => `${seconds(Number(/^\s*(\d+\.\d+)/.exec(line)?.[1]) * 1000 - way.off - way.sent)} ${/startScan uid=\d+|result ready/.exec(line)?.[0]}`).slice(0, 12).join(', ') || 'none');
  // Asked again, once, only when the pings stood still too and the app itself was in time: they do not go through Autark. Everything else stays red.
  const took = (one) => Number(/time=([\d.]+)/.exec(one.took)?.[1] ?? Infinity), stood = near.some((one) => took(one) > 1000), works = near.filter((one) => took(one) < 300).length > near.length / 3;
  if (late && !again && works && stood && (way.came > 2000 || way.came + way.answered < 19_000) && way.answered < 18_000) { say('LOOK the phone’s network stood still and the app was in time: asked again'); return question(label, true); }
  return said;
};
const waysSaid = () => { if (trips.length) { const all = [...trips].sort((a, b) => a - b); say(`the way of ${all.length} questions to the app: half of them within ${seconds(all[all.length >> 1])}, the slowest ${seconds(all.at(-1))}, over 1.5 s: ${all.filter((one) => one > 1500).length}`); trips.length = 0; } };
const WAITS = /Full access is waiting for you/, STARTING = /It is starting again; I ask once more in a minute/, LOST = /Android starts it, but it does not come up/;
const noticed = () => WAITS.test(sh('dumpsys notification --noredact'));
/** When wireless debugging went on and off, in seconds of the phone's own clock. Read before wired(), which ends the watch. */
const spans = () => { const all = sh('cat /data/local/tmp/wire.txt').split('\n').map((line) => line.trim().split(' ')).filter((one) => one.length === 2), on = []; all.forEach(([at, is], i) => { if (is === '1') on.push({ from: +at, to: all[i + 1] ? +all[i + 1][0] : undefined }); }); return on; };
/** The helper there again, by the way this Android has. */
async function back(label) {
  if (helper()) return true;
  await awake(label);
  if (SDK >= 33) for (let i = 0; i < (hand ? 1 : 2); i += 1) { await question(`${label}back`); if (await until(() => helper() !== '', hand ? 30_000 : 95_000, 1000)) { if (i) say('LOOK it took the second question'); return true; } }
  if (SDK >= 33 && !hand) check(false, `${label}the helper comes back without the person`);
  return byPerson(label);
}
const ended = async () => { plain(); if (setting('adb_wifi_enabled') === '1' && !helper()) sh('settings put global adb_wifi_enabled 0'); sh('input keyevent 3'); };

/** The pairings Android itself opened since then, in its own log. */
const opened = (since) => adb('logcat', '-d', '-v', 'threadtime', '-T', since).split('\n').filter((line) => /Pairing server started on port/.test(line)).length;
/** Android's own process: another number is a restart of the whole system. It comes about 70 s after what caused it. */
const system = () => sh('pidof system_server');

await step('14a the helper cannot see the port: the renewal goes over the allowed Wi-Fi', async () => {
  await set('announced-'); await online(90_000); const android = system(); check(await forget(), 'no such search is noted yet'); await sleep(8000);
  const first = pairedAt(), since = phoneTime(); marker('no-ports', true); wire(); inApp('renew-soon', true);
  try {
    const renewed = !!(await until(() => pairedAt() > first, 100_000, 1000)); await sleep(8000); const on = wired('for this renewal'); for (const line of lines(since)) say('  ', short(line));
    if (FIX) check(lines(since, /open ports cannot be read/).length > 0, 'the helper could not read the ports, as on a phone whose maker forbids it');
    if (!FIX) { check(!renewed && on.length === 0 && lines(since, /not renewed/).length > 0, 'the app of beta.8 does not renew the key then'); return; }
    check(renewed, 'the key is renewed all the same'); check(lines(since, /looking for the announced one/).length === 1, 'over the port that Android announces');
    check(on.length === 1 && on[0] !== 'until now' && parseFloat(on[0]) < 25, `wireless debugging was on once and is off again: ${on.join(', ') || 'never on'}`);
    const names = lines(since, /announced _adb-tls-pairing/).map((line) => /announced \S+ (.*)$/.exec(line)?.[1] ?? ''); say('LOOK Android announced the pairing as:', [...new Set(names)].join(', ') || 'nothing');
    check(names.some((name) => name.startsWith('autark-')), 'Android announces it under the name that Autark gave it');
    check(opened(since) === 1, `Android opened one pairing for it: ${opened(since)}`); const second = pairedAt(), later = phoneTime(); wire(); await sleep(100_000); const again = wired('in the 100 s after it');
    check(lines(later, /not renewed/).length > 0, 'the next renewal was due in that time, and the helper still saw no port');
    check(again.length === 0 && pairedAt() === second && lines(later, /looking for the announced one/).length === 0, 'but wireless debugging does not come on a second time within six hours');
    check(opened(later) === 0, `and no pairing is opened that nobody could find: ${opened(later)}`); check(system() === android, 'Android itself did not restart in all this');
    say('CANNOT BE SHOWN here: a further access point of an allowed Wi-Fi. The emulator has one access point, and Android already knows it, so nothing would ask.');
  } finally { await ended(); }
}, 7);

await step('14b the same away from Wi-Fi: nothing is switched on', async () => {
  await set('away-'); await online(90_000); const android = system(); check(await forget(), 'no such search is noted'); await wifi(false); await sleep(5000);
  const first = pairedAt(), since = phoneTime(); marker('no-ports', true); wire(); inApp('renew-soon', true);
  try {
    await sleep(100_000); const on = wired('in 100 s without Wi-Fi');
    check(lines(since, /not renewed/).length > 0 && pairedAt() === first, 'the renewal was due, and without Wi-Fi it finds no way');
    check(on.length === 0 && lines(since, /looking for the announced one/).length === 0, 'and wireless debugging stays off');
    if (FIX) check(opened(since) === 0, `and no pairing is opened: ${opened(since)}`); check(system() === android, 'Android itself did not restart');
    wire(); await wifi(true); const renewed = !!(await until(() => pairedAt() > first, FIX ? 100_000 : 50_000, 1000)); await sleep(8000); const then = wired('back on the Wi-Fi');
    if (!FIX) { check(!renewed, 'the app of beta.8 does not renew it there either'); return; }
    check(renewed && then.length === 1 && then[0] !== 'until now', 'back on the allowed Wi-Fi it is renewed, and wireless debugging is off again'); check(system() === android, 'and Android still runs');
  } finally { await wifi(true); await ended(); }
}, 7);

await step('14c the same while the display is off and the phone dozes', async () => {
  await set('doze-'); await online(90_000); check(await forget(), 'no such search is noted');
  sh('dumpsys battery unplug; input keyevent 3; input keyevent 223'); await until(() => locked() && panel() !== 'ON', 8000); await sleep(1500);
  say('dozing:', sh('dumpsys deviceidle force-idle').replace(/\s+/g, ' ').slice(0, 120)); const first = pairedAt(), since = phoneTime(); marker('no-ports', true); wire(); inApp('renew-soon', true);
  try {
    check(/IDLE/.test(sh('dumpsys deviceidle get deep')) && panel() !== 'ON', 'the phone dozes and its display is off');
    const began = await until(() => lines(since, /looking for the announced one/).length > 0, 150_000, 1500);
    if (!began) { wired('while it dozed'); say('CANNOT BE SHOWN here: the renewal did not begin within 150 s of dozing, so nothing was switched on'); check(setting('adb_wifi_enabled') !== '1', 'wireless debugging is off'); return; }
    await until(() => setting('adb_wifi_enabled') !== '1' && spans().length > 0, 60_000, 700); await sleep(3000); const on = wired('while it dozed');
    say('LOOK still dozing:', sh('dumpsys deviceidle get deep'), '| the key was renewed:', pairedAt() > first ? 'yes' : 'no');
    check(on.length === 1 && on[0] !== 'until now' && parseFloat(on[0]) < 45, `it was on once and is off again while the phone dozes: ${on.join(', ') || 'never on'}`);
  } finally { plain(); sh('dumpsys deviceidle unforce; dumpsys battery reset'); await byHand(); await ended(); }
}, 6);

/** Autark's process ends in the seconds in which the renewal has wireless debugging on, with the helper or without. Phone use is off from that
 *  moment, so that nothing starts Autark again. True when it was cut there. */
async function cutInSearch(label, withHelper) {
  await set(label); await online(90_000); if (!check(await forget(), 'no such search is noted')) return false;
  await sleep(Math.max(5000, crashedAt + 125_000 - Date.now())); // 12 and 13 can only be crashed: a second crash within two minutes brings Android's window (run 51689712144, 31 a: 60.1 s were too few)
  const name = `ps -A -o PID,NAME | awk '$2=="${APP}"{print $1}'`;
  writeFileSync('/tmp/cut.sh', `for i in $(seq 1 6000); do if [ "$(settings get global adb_wifi_enabled)" = 1 ]; then p=$(${name}); h=$(pidof autark_helper); run-as ${APP} kill -9 $p; ${withHelper ? 'kill -9 $h; ' : ''}settings delete secure enabled_accessibility_services; settings put secure accessibility_enabled 0; sleep 0.3; q=$(${name}); if [ "$q" = "$p" ]; then am crash $p; echo crashed; fi; echo "ended $p, wireless debugging then $(settings get global adb_wifi_enabled)"; exit; fi; sleep 0.02; done; echo never\n`);
  adb('push', '/tmp/cut.sh', '/data/local/tmp/cut.sh'); wire(); marker('no-ports', true); sh('rm -f /data/local/tmp/cut.txt; (nohup sh /data/local/tmp/cut.sh > /data/local/tmp/cut.txt 2>&1 &)'); inApp('renew-soon', true);
  const how = await until(() => sh('cat /data/local/tmp/cut.txt').match(/[^]*^(ended|never)[^]*/m)?.[0], 150_000, 500); plain(); say('how it was ended:', how); if (/crashed/.test(how ?? '')) { crashed = true; crashedAt = Date.now(); }
  return check(/wireless debugging then 1/.test(how ?? ''), `Autark${withHelper ? ' and its helper were' : ' was'} ended while the renewal had wireless debugging on`);
}

await step('14d Autark ends in the seconds of that search, and then the person switches wireless debugging on', async () => {
  try {
    if (!(await cutInSearch('cut-', false))) return; const from = Date.now();
    const off = await until(() => setting('adb_wifi_enabled') !== '1', 60_000, 500); const on = wired('then');
    check(off && on.length === 1 && parseFloat(on[0]) < 45, `wireless debugging goes off again: ${on.join(', ')}`); say('LOOK it was switched off by', appPid() ? 'Autark, which had started again, or its helper' : 'the helper alone');
    await sleep(Math.max(0, 50_000 - (Date.now() - from))); await awake('the person’s own:'); sh('am start -a android.settings.APPLICATION_DEVELOPMENT_SETTINGS'); await sleep(2500); await wirelessOn('theirs-');
    if (!check(setting('adb_wifi_enabled') === '1', 'the person switches wireless debugging on for themselves')) return; say('LOOK Autark’s old note then:', /name="wireless_by_us" value="true"/.test(kept()) ? 'still there' : 'gone');
    sh('input keyevent 3'); await openApp(); await serviceOn(); await online(90_000); check(await until(() => helper() !== '', 30_000, 1000), 'Autark is there again with its helper'); await sleep(30_000);
    check(setting('adb_wifi_enabled') === '1', 'and the person’s own wireless debugging stays on'); check(!/name="wireless_by_us" value="true"/.test(kept()), 'the old note is gone');
  } finally { plain(); sh('settings put global adb_wifi_enabled 0'); await openApp(); await serviceOn(); await ended(); }
}, 8);

await step('14e the same with the helper gone too, and across a restart', async () => {
  try {
    if (await cutInSearch('alone-', true)) {
      await sleep(45_000); say('LOOK 45 s later, with nobody of Autark there, wireless debugging is', setting('adb_wifi_enabled') === '1' ? 'on' : 'off', '| Autark', appPid() || 'not running', '| helper', helper() || 'none');
      await openApp(); await serviceOn(); await online(90_000); check(await back('alone-'), 'Autark starts again, and its helper is back'); check(await until(() => setting('adb_wifi_enabled') !== '1', 45_000, 700), 'wireless debugging is off again'); wired('from the search on');
    }
    if (await cutInSearch('restart-', true)) {
      await reboot(); say('LOOK after the restart wireless debugging is', setting('adb_wifi_enabled') === '1' ? 'on' : 'off'); check(await byHand(), 'the person unlocks it'); check(await appAgain(), 'linked again');
      check(await back('restart-'), 'the helper is back'); check(await until(() => setting('adb_wifi_enabled') !== '1', 45_000, 700), 'wireless debugging is off after the restart too'); await sleep(8000); check(!/name="wireless_by_us" value="true"/.test(kept()), 'and nothing of it is noted any more');
    }
  } finally { await openApp(); await serviceOn(); await ended(); }
}, 14);

await step('14f the helper ends a pairing it opened', async () => {
  const open = () => ports().split(' ').filter((one) => one.startsWith('any:'));
  /** One renewal, made slow. */
  const during = async () => {
    await sleep(35_000); const before = open(); inApp('pair-slowly', true); inApp('renew-soon', true);
    const port = await until(() => /name="pairs" value="true"/.test(kept()) && open().find((one) => !before.includes(one)), 90_000, 150); inApp('renew-soon', false); check(port, 'a renewal is under way'); return port;
  };
  try {
    await set('pairing-'); await online(90_000); let port = await during(), since = phoneTime(), from = Date.now();
    if (port) {
      await endApp(); inApp('pair-slowly', false); check(await until(() => !open().includes(port), 60_000, 500), `the helper ends a pairing it opened (${((Date.now() - from) / 1000).toFixed(0)} s)`); for (const line of lines(since, /pairing/)) say('  ', short(line));
      check(await appAgain(), 'linked again'); check(await until(() => !/name="pairs" value="true"/.test(kept()), 60_000, 1000), 'and Autark’s note of it is gone');
    }
    if (!(await back('pairing-'))) return;
    port = await during(); since = phoneTime();
    if (port) {
      sh(`kill -9 ${helper()}`); from = Date.now(); inApp('pair-slowly', false); await sleep(60_000);
      check(await back('pairing-'), 'the helper is back'); check(await until(() => !open().includes(port), 60_000, 500), `a pairing it opened has ended (${((Date.now() - from) / 1000).toFixed(0)} s)`); for (const line of lines(since, /pairing/)) say('  ', short(line));
      check(await until(() => !/name="pairs" value="true"/.test(kept()), 30_000, 1000), 'and Autark’s note of it is gone');
    }
  } finally { await ended(); }
}, 10);

await step('14g a helper that Android starts and that does not come up', async () => {
  if (!bySelf()) { notHere('not here: this Android needs the person before anything is tried'); return; }
  await set('lost-'); await online(90_000); const nobody = async () => { marker('no-helper', true); sh(`kill -9 ${helper()}`); await sleep(6000); };
  try {
    wire(); await sleep(1000); await nobody(); const answers = []; const end = Date.now() + 640_000; let on = [];
    while (Date.now() < end) { const said = await question('lost'); if (said !== answers.at(-1)) { answers.push(said); say(`answer ${answers.length}:`, said.slice(0, 260)); } on = spans(); if (on.length >= 4 && on[3].to) break; await sleep(6000); }
    check(STARTING.test(answers[0]), 'the first answer: it is starting again'); check(LOST.test(answers.find((one) => !STARTING.test(one)) ?? ''), 'the next one says that it does not come up, and what the person can do'); check(noticed(), 'and a notice on the phone asks the person'); shot('lost');
    const gaps = on.slice(1).map((one, i) => one.from - (on[i].to ?? one.from)); say('LOOK wireless debugging was on for', on.map((one) => (one.to ? `${(one.to - one.from).toFixed(0)} s` : 'until now')).join(', '), '| off in between for', gaps.map((gap) => `${gap.toFixed(0)} s`).join(', '));
    check(gaps.length >= 3 && [60, 120, 240].every((wait, i) => gaps[i] >= wait - 3 && gaps[i] <= wait + 60), 'it tries again after 1, 2 and 4 minutes, however often the agent asks'); say('CANNOT BE SHOWN here: the later waits up to 30 minutes, they do not fit into this run');
    const before = spans().length; await awake('the notice:'); sh('cmd statusbar expand-notifications'); await sleep(2000); shot('lost-notice'); check(await tapText(/^Full access is waiting for you$/, 5000), 'the person taps the notice');
    check(await until(() => spans().length > before, 20_000, 500), 'and it tries at once, in the middle of the waiting time'); const page = await until(() => { const seen = below(); return /did not/.test(seen) && seen; }, 60_000, 1000); await sleep(1500); shot('lost-tried');
    check(page, `the page says that it did not work: ${(page ?? words()).slice(0, 300)}`); check(!/still on/.test(page ?? '') && setting('adb_wifi_enabled') !== '1', 'wireless debugging is off, and the page does not say otherwise');
    marker('no-helper', false); await tapText(/^Connect$/); check(await until(() => helper() !== '', 60_000, 1000), 'once Android lets it come up, Connect brings it back'); await sleep(8000); wired('in all'); taken();
    await sleep(1000); wire(); await sleep(1000); await nobody(); const anew = await question('lost-anew'); check(STARTING.test(anew), `after it was there the count begins anew: ${anew.slice(0, 200)}`); check(await until(() => spans().length > 0, 10_000, 500), 'and it tries at once'); await sleep(25_000); wired('for this try');
    marker('no-helper', false); await sleep(45_000); say('asked again:', (await question('lost-later')).slice(0, 200)); check(await until(() => helper() !== '', 30_000, 1000), 'asked again a minute later, it comes back without the person');
  } finally { waysSaid(); marker('no-helper', false); await back('lost-'); await ended(); }
}, 18);

await step('14h the notice on a locked phone', async () => {
  if (hand) { notHere('not here: on this Android a tap on the notice always opens the page only'); return; }
  /** The helper is gone and only the person can bring it back: after a restart so on Android 12, on 13 and later on a Wi-Fi they have not allowed. */
  const asksPerson = async () => {
    await set('locked-'); await online(90_000);
    if (SDK < 33) { sh(`kill -9 ${helper()}`); await sleep(1000); }
    else {
      // Autark goes first and nothing starts it meanwhile: once its helper is gone it is on its way back, and each note it makes writes the whole file anew (run 51675585471, 34 b).
      useOff(); await endApp(); if (!(await until(() => !appPid(), 10_000))) say('LOOK Autark runs again already'); sh(`kill -9 ${helper()}`);
      for (const key of ['networks', 'names', 'points']) sh(`run-as ${APP} sed -i '/<set name="${key}">/,/<\\/set>/d' shared_prefs/full_access.xml`);
      check(await appAgain(), 'linked again'); check(!/<set name="networks">/.test(kept()), 'and it knows no Wi-Fi that was allowed');
    }
    const said = await question('locked-asks'); return check(helper() === '' && noticed(), `a notice asks the person: ${said.slice(0, 200)}`);
  };
  /** The agent wakes the locked phone, finds the notice and touches it. What it sees then. */
  const agentTaps = async () => {
    sh('input keyevent 3; input keyevent 223'); await until(() => locked() && panel() !== 'ON', 8000); await sleep(1500); const sees = await doing('locked-wakes', [act({ action: 'press', key: 'wakeup' }), pause(2), tree]); let seen = await sees.raw(1);
    if (!at(seen, WAITS)) seen = await (await doing('locked-shade', [act({ action: 'press', key: 'notifications' }), pause(2), tree])).raw(1);
    for (let i = 0; i < 2 && at(seen, WAITS); i += 1) { const run = await doing('locked-taps', [act({ action: 'tap', ...at(seen, WAITS) }), pause(2), tree, picture]); say('its tap:', await run.said(0, 160)); if (i === 0) seen = await run.raw(1); else return run.raw(1); if (!at(seen, WAITS)) return seen; }
    say('LOOK the agent found no notice to touch:', seen.replace(/\s+/g, ' ').slice(0, 400)); return undefined;
  };
  const onlyOpens = async (who, sees = async () => '') => { const page = await until(onPage, 10_000, 500); await sleep(10_000); shot('locked-opened'); check(page, `${who}: Autark’s page opens`); check(helper() === '' && wired('since the tap').length === 0, 'and nothing connects by itself'); const here = words().split(' / ').includes('Connect'), seen = here ? '' : await sees(); if (!here) say('LOOK the page was not read from outside, the agent sees:', seen.replace(/\s+/g, ' ').slice(0, 400)); check(here || /"Connect"/.test(seen), 'Connect stands there for the person'); };
  /** The agent touches the lock and stays at work until it is stopped: the phone locks itself as soon as its work ends (run 51675585471, 31 b). */
  const atTheLock = async (label, taps) => { const run = await start(label, [...taps, 'gate:there', tree, 'gate:seen']); await run.at('there'); return { run, open: !!(await until(() => !locked(), 5000)), leaves: async () => { await run.stop(); await run.ended(20_000); }, sees: async () => { run.go('there'); await run.at('seen', 20_000); return run.raw(taps.length); } }; };
  try {
    sh('svc power stayon true'); if (!(await asksPerson())) return; wire(); let seen = await agentTaps(); if (!check(seen !== undefined && locked(), 'the agent touches the notice on the locked phone, and it stays locked')) return;
    await sleep(30_000); sh(`input text ${PIN}`); await sleep(400); sh('input keyevent 66'); if (!(await until(() => !locked(), 5000))) { say('LOOK the lock did not wait for the PIN, so the person unlocks it anew'); await byHand(); }
    await onlyOpens('the person unlocks it 30 s later');
    sh('input keyevent 3'); await sleep(8000); await question('locked-again'); check(noticed(), 'asked again, the notice is there again'); sh('cmd statusbar expand-notifications'); await sleep(2000);
    check(await tapText(/^Full access is waiting for you$/, 5000), 'now the person taps it on the open phone'); await tapText(/^Allow$/, 6000); check(await until(() => helper() !== '', 60_000, 1000), 'and that one tap connects'); await sleep(8000); taken();
    if (!(await asksPerson())) return; wire(); seen = await agentTaps(); const keysThere = seen && [...PIN].map((digit) => at(seen, new RegExp(`"${digit}(\\D[^"]*)?"`)));
    if (!keysThere || keysThere.some((one) => !one)) { wired('then'); say('CANNOT BE SHOWN here: the agent’s own unlock, it could not read the lock’s keys:', (seen ?? 'nothing').replace(/\s+/g, ' ').slice(0, 300)); return; }
    let agents = await atTheLock('locked-unlocks', keysThere.map((one) => act({ action: 'tap', ...one }))); const enter = at(seen, /enter/i);
    if (!agents.open && enter) { await agents.leaves(); agents = await atTheLock('locked-enter', [act({ action: 'tap', ...enter })]); }
    if (agents.open) await onlyOpens('the agent unlocks it with the PIN itself', agents.sees); else { wired('then'); say('CANNOT BE SHOWN here: the agent’s own unlock, its touches did not open the lock'); }
    await agents.leaves(); say('LOOK its work is over, and the phone is', (await until(locked, 10_000)) ? 'locked again' : 'still open');
  } finally { sh('svc power stayon false'); await byHand(); await wifi(true); if (!helper()) check(await byPerson('locked-end-'), 'the person connects it again'); await ended(); }
}, 14);

await step('14i the person’s try fails, and wireless debugging is still on', async () => {
  if (!hand) { notHere('not here: this Android lets Autark switch wireless debugging off itself (step 14g)'); return; }
  await set('still-'); await online(90_000); const since = phoneTime(); marker('no-helper', true); sh(`kill -9 ${helper()}`); await sleep(6000);
  try {
    if (!check(await openFullAccess(), 'the page opens')) return; await sleep(1500); await switchOn('still-'); await sleep(3000); for (let i = 0; i < 5 && !onPage(); i += 1) { sh('input keyevent 4'); await sleep(1500); }
    const page = await until(() => { const seen = below(); return /still on/.test(seen) && seen; }, 90_000, 1000); shot('still-on'); check(page, `the page says that wireless debugging is still on: ${(page ?? below()).slice(0, 300)}`); check(setting('adb_wifi_enabled') === '1', 'and it really is');
    marker('no-helper', false); await tapText(/^Connect$/); check(await until(() => helper() !== '', 60_000, 1000), 'Connect brings it back'); check(await until(() => setting('adb_wifi_enabled') !== '1', 45_000, 700), 'and wireless debugging is off again');
    // Every search of the app and its first answer. A second is what the app gives it where the person waits.
    const all = lines(since, /AutarkProof.*(search|announced) _adb-tls-connect/), ms = (line) => { const [, h, m, s] = /(\d+):(\d+):([\d.]+)/.exec(line); return Math.round((h * 3600 + m * 60 + +s) * 1000); }; const took = [];
    all.forEach((line, i) => { if (/search /.test(line) && /announced /.test(all[i + 1] ?? '')) took.push(ms(all[i + 1]) - ms(line)); }); say('LOOK until a search found wireless debugging:', took.map((one) => `${one} ms`).join(', ') || 'it never did', '| searches:', all.filter((line) => /search /.test(line)).length);
  } finally { marker('no-helper', false); await back('still-'); await ended(); }
}, 8);

await step('14j an older version’s note without its time', async () => {
  await set('note-'); await online(90_000); sh('settings put global adb_wifi_enabled 1'); await sleep(3000);
  try {
    if (!check(setting('adb_wifi_enabled') === '1', 'wireless debugging is on, as after an end in the wrong second')) return;
    sh(`run-as ${APP} sed -i '/name="wireless_by_us/d' shared_prefs/full_access.xml`); await change('s#</map>#<boolean name="wireless_by_us" value="true" /></map>#'); say('LOOK the note was put in as beta.8 writes it; no update from beta.8 was installed here');
    check(await until(() => setting('adb_wifi_enabled') !== '1', 45_000, 700), 'Autark takes it for its own and switches it off'); check(await until(() => helper() !== '', 30_000, 1000), 'the helper is there'); await sleep(5000); check(!/name="wireless_by_us" value="true"/.test(kept()), 'and the note is gone');
  } finally { sh('settings put global adb_wifi_enabled 0'); await ended(); }
}, 5);

// The last step: Autark has switched USB debugging on itself then, so a later "Turn off" would switch it off, and the proof would lose the phone.
await step('13d the person has switched USB debugging off', async () => {
  if (hand) { notHere('not here: after it only the person can switch wireless debugging on (step 9)'); return; }
  await set('usb-'); await online(90_000); const HAND = 'com.autark.probe.hand'; say('the hand:', adb('install', '-r', path.join(root, 'probe/out/hand.apk')).split('\n').at(-1)); sh(`pm grant ${HAND} android.permission.WRITE_SECURE_SETTINGS`);
  const told = () => adb('logcat', '-d', '-v', 'brief', '-s', 'PROBEHAND:I').split('\n').filter((line) => /PROBEHAND/.test(line)).map((line) => line.replace(/^.*?\): /, '').trim());
  try {
    // Written in the same moment as the install, Android 17 took the setting before it knew the service and never bound it: so later, and again.
    let ready = false;
    for (let go = 0; go < 4 && !ready; go++) {
      await sleep(4000); sh(`settings put secure enabled_accessibility_services ${SERVICE}`); await sleep(1000);
      sh(`settings put secure enabled_accessibility_services ${SERVICE}:${HAND}/${HAND}.Hand; settings put secure accessibility_enabled 1`);
      ready = !!(await until(() => told().includes('ready'), 12_000, 1000)); if (!ready) say('the hand is not bound yet, try', go + 1);
    }
    if (!check(ready, 'the hand is ready')) return;
    // From Android 17 on the app cannot read the switch, so only a try finds it off, and within a minute of its last one it makes none (the agent then hears "I ask once more in a minute").
    await sleep(SDK > 36 ? 65_000 : 5000); sh('input keyevent 3'); say(net(), '| helper:', helper() || 'none'); sh('am broadcast -a com.autark.probe.HAND');
    check(await until(() => adb('get-state') !== 'device', 20_000, 500), 'with USB debugging off no computer reaches the phone'); await sleep(8000);
    const row = await phoneRow(), asked = await doing('usb-off', [tool('phone.connect', { phone: row.n })]), said = await asked.said(0, 700);
    check((SDK < 33 ? SAYS.agent12 : /because debugging is off there/).test(said), `the agent hears what the person has to do: ${said}`);
    check(await until(() => adb('get-state') === 'device' && sh('echo up') === 'up' && told().some((line) => / end$/.test(line)), 200_000, 2000), 'the phone is there again');
    const lines = told(), taps = lines.filter((line) => / TAP /.test(line)).map((line) => line.replace(/^.* TAP /, '')); for (const line of lines) say('  ', line.slice(0, 400));
    check(AFTER ? taps.join() === 'Full access is waiting for you' : taps[0] === 'Full access is waiting for you', `the person tapped: ${taps.join(', ') || 'NOTHING'}`);
    check(await until(() => helper() !== '', 20_000, 1000), 'the helper is back'); check(/name="usb_debugging_by_us" value="true"/.test(kept()), 'it was Autark that switched USB debugging on again, and it remembers that for "Turn off"');
    await sleep(5000); say(net()); check(setting('adb_enabled') === '1' && setting('adb_wifi_enabled') !== '1', 'USB debugging is on, wireless debugging is off again'); shot('usb-on-again'); taken();
  } finally { sh(`settings put secure enabled_accessibility_services ${SERVICE}; settings put secure accessibility_enabled 1; am force-stop ${HAND}; input keyevent 3`); }
}, 8);

for (const name of existsSync(path.join(dataDir, 'logs')) ? execFileSync('ls', [path.join(dataDir, 'logs')], { encoding: 'utf8' }).split('\n').filter(Boolean) : []) for (const line of readFileSync(path.join(dataDir, 'logs', name), 'utf8').split('\n')) if (/adb through the app|second screen/i.test(line)) say('PC log:', line.slice(0, 260));
try { writeFileSync(path.join(out, 'logcat.txt'), adb('logcat', '-d', '-v', 'threadtime').split('\n').filter((line) => !line.includes(PIN)).join('\n')); } catch { /* the other files stand */ }
/** Ends of Autark, its helper or Android itself that no step asked for, in all the kept logs. */
const unasked = (dir) => {
  const found = new Map();
  for (const name of readdirSync(dir).filter((one) => /^logcat.*\.txt$/.test(one))) {
    const all = readFileSync(path.join(dir, name), 'utf8').split('\n'), id = (line) => line.trim().split(/\s+/)[2], own = all.filter((line) => / E AndroidRuntime: /.test(line));
    own.forEach((line, i) => {
      if (!/FATAL EXCEPTION/.test(line)) return; const next = own.slice(i + 1, i + 40).filter((one) => id(one) === id(line)).slice(0, 2).map((one) => one.replace(/^.*AndroidRuntime: /, '')), system = /IN SYSTEM PROCESS/.test(line);
      if (system || (next[0]?.startsWith(`Process: ${APP}`) && !/shell-induced crash|CrashedByAdb/.test(next[1] ?? ''))) found.set(`${line.trim().slice(0, 18)} ${id(line)}`, `${system ? 'Android itself: ' : ''}${next.join(' ')}`);
    });
    for (const line of all) if (/WATCHDOG KILLING SYSTEM PROCESS/.test(line) || new RegExp(`>>> (${APP.replaceAll('.', '\\.')}|autark_helper)\\S* <<<`).test(line)) found.set(line.trim().slice(0, 18), line.trim().slice(19));
  }
  return [...found].map((one) => one.join(' ').slice(0, 260));
};
rows.push(now = { name: '15 nothing ended that no step ended', result: 'passed', red: [], notes: [] }); const ends = unasked(out);
check(!ends.length, `neither Autark nor Android ended without a step asking for it${ends.length ? `: ${ends.join(' ; ')}` : ''}`); if (now.red.length) now.result = 'RED';
now = undefined; table();
say(failures ? `RESULT ${failures} failed` : 'RESULT all passed');
writeFileSync(path.join(out, 'proof.txt'), written.join('\n'));
process.exit(failures ? 1 : 0);
