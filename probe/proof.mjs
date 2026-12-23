// The black cover and the key show (3.1.58) on an emulator: the real app and the real PC runtime, whose fake engine calls the real tools in real runs.
// Usage: proof.mjs <checkout> <pc-out> <proof-out>. Prints OK/FAIL lines, and MEASURED where it only looks.
// No code or token is printed; the PIN is invented for this emulator.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync, copyFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [root, pcOut, out] = process.argv.slice(2).map((dir) => path.resolve(dir));
const WITH_APP = true, ONLY = process.env.ONLY ?? '', BEFORE = process.env.BEFORE === '1';
mkdirSync(out, { recursive: true });
const GATES = '/tmp/lockgates'; mkdirSync(GATES, { recursive: true });
const { connect } = await import(pathToFileURL(path.join(root, 'apps/desktop/test/e2e/lib/runtime-client.mjs')).href);
const APP = 'com.teydralab.autark.android.preview', SERVICE = `${APP}/com.teydralab.autark.android.phoneuse.UseService`, SETTINGS = 'com.android.settings';
const PIN = '2580';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const adb = (...args) => { const run = spawnSync('adb', args, { encoding: 'utf8', timeout: 60_000, maxBuffer: 60e6 }); return `${run.stdout ?? ''}${run.stderr ?? ''}`.trim(); };
const sh = (command) => adb('shell', command);
const began = Date.now();
const written = [];
const say = (...words) => { const line = [`+${((Date.now() - began) / 1000).toFixed(1)}s`, ...words].join(' '); written.push(line); console.log('PROOF', line); };
let failures = 0;
const check = (ok, what) => { if (!ok) failures += 1; say(ok ? 'OK  ' : 'FAIL', what); return !!ok; };
const until = async (read, ms, step = 300) => { const end = Date.now() + ms; for (;;) { const value = await Promise.resolve().then(read).catch(() => undefined); if (value) return value; if (Date.now() > end) return undefined; await sleep(step); } };

// ---- how the phone is, read past Autark
const locked = () => /deviceLocked=1/.test(sh('dumpsys trust'));
const panel = () => /mScreenState=(\w+)|mGlobalDisplayState=(\w+)/.exec(sh('dumpsys display'))?.slice(1).find(Boolean) ?? '?';
/** The person's own display. Android calls the phone awake as long as a second screen is open. */
const awake = () => panel() === 'ON';
const front = () => /topResumedActivity=.*? ([\w.]+\/[\w.$]+)/.exec(sh('dumpsys activity activities'))?.[1] ?? (+sh('getprop ro.build.version.sdk') < 33 ? /mFocusedApp=.*? ([\w.]+\/[\w.$]+)/.exec(sh('dumpsys window'))?.[1] : undefined) ?? '';
let shots = 0;
/** What an eye sees: the share of pixels that are not black in Android's own picture of the display, and that picture. */
function eye(name) {
  let raw; try { raw = execFileSync('adb', ['exec-out', 'screencap'], { maxBuffer: 80e6, timeout: 30_000 }); } catch { return -1; }
  if (raw.length < 100) return 0;
  const w = raw.readUInt32LE(0), h = raw.readUInt32LE(4), body = raw.subarray(raw.length - w * h * 4);
  let some = 0, all = 0;
  for (let y = 0; y < h; y += 12) for (let x = 0; x < w; x += 12) { const p = (y * w + x) * 4; all += 1; if (body[p] + body[p + 1] + body[p + 2] > 60) some += 1; }
  if (name) try { writeFileSync(path.join(out, `${String(++shots).padStart(3, '0')}-${name}.png`), execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 30e6, timeout: 30_000 })); } catch { /* the number stands */ }
  return Math.round(1000 * some / all) / 10;
}
function now(name) {
  const light = panel(); const it = { locked: locked(), awake: light === 'ON', panel: light };
  it.eye = it.awake ? eye(name) : 0;
  it.text = `${it.locked ? 'locked' : 'OPEN'}, display ${it.awake ? 'on' : 'off'} (${it.panel}), an eye sees ${it.eye}%`;
  return it;
}
/** The lines the app's own watch wrote since `from` (AutarkRelock). */
const relockLines = () => adb('logcat', '-d', '-v', 'time', '-s', 'AutarkRelock:I').split('\n').filter((line) => line.includes('AutarkRelock'));
const since = (from) => relockLines().slice(from).map((line) => line.replace(/^(\S+ \S+) .*?\): /, '$1 ')).join(' ;; ') || '(nothing)';

// ---- the person's own hands
const size = /(\d+)x(\d+)\s*$/.exec(sh('wm size')); const W = +size[1], H = +size[2];
const swipeUp = () => sh(`input swipe ${W >> 1} ${Math.round(H * 0.8)} ${W >> 1} ${Math.round(H * 0.25)} 300`);
async function byHand() {
  if (!locked() && awake()) return true;
  for (let i = 0; i < 4; i += 1) {
    if (!awake()) { sh('input keyevent 224'); await sleep(1200); }
    if (i % 2) swipeUp(); else sh('wm dismiss-keyguard');
    await sleep(1500); sh(`input text ${PIN}`); await sleep(400); sh('input keyevent 66');
    if (await until(() => !locked(), 4000)) { await sleep(800); return true; }
  }
  say('unlock by hand did not work:', now('by-hand').text); return false;
}
async function be(state) {
  if (state === 'open') return byHand();
  if (awake() || !locked()) { sh('input keyevent 223'); await until(() => locked() && !awake(), 8000); await sleep(1200); }
  if (state === 'lit') { sh('input keyevent 224'); await sleep(1500); }
  return locked();
}

// ---- Android's own screens before the service runs (uiautomator would switch it off later)
const nodes = () => { sh('rm -f /sdcard/ui.xml; uiautomator dump /sdcard/ui.xml'); return sh('cat /sdcard/ui.xml').match(/<node [^>]*>/g) ?? []; };
const middle = (node) => { const box = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node); return box ? { x: Math.round((+box[1] + +box[3]) / 2), y: Math.round((+box[2] + +box[4]) / 2) } : undefined; };
const named = (text) => { for (const node of nodes()) if (text.test(/ text="([^"]*)"/.exec(node)?.[1] ?? '') || text.test(/content-desc="([^"]*)"/.exec(node)?.[1] ?? '')) return middle(node); return undefined; };
const tapText = async (text, ms) => { const at = await until(() => named(text), ms, 700); if (!at) return false; sh(`input tap ${at.x} ${at.y}`); return true; };

// ---- runs: one message is one run; its [[tool:…]] directives are real tool calls
const pc = JSON.parse(readFileSync(path.join(pcOut, 'pc.json'), 'utf8'));
let owner = await connect(pc.runtimePort, pc.runtimeToken);
const agent = (await owner.call('agents.list'))[0];
await owner.call('events.subscribe', { topics: ['chats', 'system', `chat:${pc.chatId}`, `runs:${agent.id}`] });
const runtimePid = () => spawnSync('pgrep', ['-f', 'runtime-cli.mjs'], { encoding: 'utf8' }).stdout.trim().split('\n')[0];
const dataDir = (() => { const args = readFileSync(`/proc/${runtimePid()}/cmdline`, 'utf8').split('\0'); return args[args.indexOf('--data') + 1]; })();
const tool = (name, args = {}) => `[[tool:${name} ${JSON.stringify(args)}]]`;
const act = (args) => tool('phone.act', args);
const press = (key) => act({ action: 'press', key });
const pause = (s) => `pause:${s}`;
const tree = tool('phone.ui_tree'), picture = tool('phone.screenshot');
const up = act({ action: 'swipe', x: W >> 1, y: Math.round(H * 0.8), toX: W >> 1, toY: Math.round(H * 0.25), durationMs: 300 });
const twice = [up, pause(1.2), up];
const seenRuns = new Set(), going = new Set();
let count = 0;
/** Starts a run. A step 'gate:<name>' waits there until go(<name>). */
async function start(label, steps) {
  const id = `${++count}`, file = (gate) => path.join(GATES, `${id}-${gate}`);
  const wait = (command) => tool('shell.exec', { command, timeoutSeconds: 115 }), over = file('stop');
  const body = steps.map((step) => (step.startsWith('gate:') ? wait(`touch ${file(step.slice(5))}.at; until test -e ${file(step.slice(5))} || test -e ${over}; do sleep 0.3; done`)
    : step.startsWith('pause:') ? wait(`for i in $(seq ${Math.round(step.slice(6) * 4)}); do test -e ${over} && break; sleep 0.25; done`) : step))
    // each line once in the whole proof: after a stopped run the fake engine drops the lines it already received
    .map((line, i) => `${line} (${id}.${i})`).join('\n');
  await owner.call('messages.send', { conversationId: pc.chatId, body });
  const upserts = () => owner.events.filter((frame) => frame.event === 'run.upserted').map((frame) => frame.data);
  const run = await until(() => upserts().find((one) => !seenRuns.has(one.id) && one.agentId === agent.id && (one.conversationId === undefined || one.conversationId === pc.chatId)), 30_000, 100);
  if (!run) throw new Error(`no run started for ${label}`);
  seenRuns.add(run.id);
  const last = () => upserts().filter((one) => one.id === run.id).at(-1)?.status;
  const items = async () => (await owner.call('runs.items', { runId: run.id })).filter((item) => item.kind === 'tool_result' && item.name?.startsWith('phone.'));
  const it = {
    id: run.id, status: last,
    at: (gate, ms = 100_000) => until(() => existsSync(`${file(gate)}.at`), ms, 150),
    go: (gate) => writeFileSync(file(gate), ''),
    ended: async (ms = 100_000) => { const end = await until(() => ['done', 'failed', 'interrupted'].includes(last()) && last(), ms, 100); if (end) going.delete(it); return end; },
    /** As a real engine ends at once, whatever its command still does. */
    stop: async () => { try { await owner.call('messages.stop', { conversationId: pc.chatId }); } finally { writeFileSync(over, ''); } },
    /** What the nth phone tool of the run answered, on one line. */
    async said(n, length = 260) {
      const item = await until(async () => (await items())[n], 5000); if (!item) return '(no answer)';
      const text = (item.data.output?.content ?? []).map((part) => part.text ?? '').join(' ') || String(item.data.preview ?? '');
      for (const blob of item.data.blobIds ?? []) { const from = spawnSync('find', [path.join(dataDir, 'blobs'), '-name', `*${blob}*`], { encoding: 'utf8' }).stdout.trim().split('\n')[0]; if (from) try { copyFileSync(from, path.join(out, `ai-${label.replace(/[^\w]+/g, '-')}-${n}.png`)); } catch { /* the words stand */ } }
      return `${item.data.ok === false ? 'REFUSED ' : ''}${text.replace(/\s+/g, ' ').slice(0, length)}`;
    },
    async all(length = 160) { const list = await items(); const words = []; for (let i = 0; i < list.length; i += 1) words.push(`${list[i].name}: ${await this.said(i, length)}`); return words.join(' || '); },
  };
  going.add(it); return it;
}
const step = async (name, work) => {
  if (ONLY && !new RegExp(ONLY).test(name)) return;
  say(`--- ${name}`);
  try { await work(); } catch (error) { failures += 1; say('FAIL', name, 'broke:', String(error?.stack ?? error).replace(/\s+/g, ' ').slice(0, 400)); }
  // whatever broke: no run goes into the next step
  for (const run of [...going]) { await run.stop().catch(() => undefined); if (!(await run.ended(30_000))) { say('a run is still going:', run.id, run.status()); going.delete(run); } }
  await sleep(1500);
};

// ===== the phone: a PIN, the keys' places
let KEYS;
await step('0 the phone', async () => {
  sh('settings put system screen_off_timeout 1800000; settings put global window_animation_scale 0; settings put global transition_animation_scale 0; settings put global stay_on_while_plugged_in 0');
  sh('settings put secure lock_screen_lock_after_timeout 0');
  say('Android', sh('getprop ro.build.version.release'), sh('getprop ro.build.version.sdk'), sh('getprop ro.build.fingerprint'), 'lock:', sh(`locksettings set-pin ${PIN}`), 'root:', sh('id -u') === '0');
  sh('input keyevent 223'); await sleep(3000); sh('input keyevent 224'); await sleep(1500);
  let all = []; const byKey = (key, text) => { const node = all.find((one) => new RegExp(`resource-id="[^"]*[:/]${key}"`).test(one)) ?? (text && all.find((one) => one.includes(` text="${text}"`))); return node && middle(node); };
  for (let i = 0; i < 8 && !(KEYS?.enter && [...PIN].every((d) => KEYS[d])); i += 1) {
    if (!awake()) { sh('input keyevent 224'); await sleep(1500); }
    if (i % 2) sh('wm dismiss-keyguard'); else swipeUp();
    await sleep(2000); all = nodes();
    KEYS = Object.fromEntries([...'0123456789'].map((d) => [d, byKey(`key${d}`, d)])); KEYS.enter = byKey('key_enter');
    say('the pad, try', i + 1, i % 2 ? '(asked for)' : '(swiped)', all.length, 'elements', !!KEYS.enter);
  }
  check([...PIN].every((d) => KEYS[d]) && KEYS.enter, `the PIN pad's keys are found (${all.length} elements)`);
  eye('pin-pad');
  check(await byHand(), 'the person can unlock it by hand');
});

if (WITH_APP) await step('0 the phone is linked and phone use is on', async () => {
  writeFileSync('/tmp/agreed.xml', "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map><int name=\"disclosureAgreed\" value=\"2\" /></map>\n");
  adb('push', '/tmp/agreed.xml', '/data/local/tmp/agreed.xml'); sh('chmod 644 /data/local/tmp/agreed.xml');
  sh(`run-as ${APP} mkdir -p shared_prefs`); say('agreement:', sh(`run-as ${APP} cp /data/local/tmp/agreed.xml shared_prefs/phone-use-disclosure.xml; run-as ${APP} ls shared_prefs`));
  sh(`pm grant ${APP} android.permission.POST_NOTIFICATIONS; dumpsys deviceidle whitelist +${APP}`);
  const pair = async () => { sh(`am start -W -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'https://openautark.com/pair/#${pc.code}' ${APP}`); await sleep(4000); };
  await pair();
  const linked = async () => (await owner.call('devices.list')).some((device) => device.kind === 'phone');
  for (let i = 0; i < 40 && !(await linked()); i += 1) {
    if (i === 14 || i === 27) { eye(`not-linked-${i}`); say('not linked yet:', nodes().map((node) => / text="([^"]+)"/.exec(node)?.[1]).filter(Boolean).join(' / ').slice(0, 300), adb('reverse', '--list')); sh(`am force-stop ${APP}`); await pair(); }
    if (!(await tapText(/^(Connect|Join|Continue|Next|Allow|OK)$/, 1500))) await sleep(1500);
  }
  check(await linked(), 'the phone is linked'); await sleep(8000); eye('app');
  await serviceOn();
  sh('input keyevent 3'); await sleep(2000);
});
async function serviceOn() {
  sh(`settings put secure enabled_accessibility_services ${SERVICE}; settings put secure accessibility_enabled 1`);
  return until(() => sh('dumpsys accessibility | grep -m3 -i "bound services"').includes('Autark') || sh('dumpsys accessibility').includes(SERVICE), 15_000);
}
let firstLook = '';
await step('0 the agent reaches it', async () => {
  let line = '';
  for (let i = 0; i < 8; i += 1) { const run = await start('reach', [tree]); await run.ended(); line = await run.said(0); if (/elements/.test(line)) break; await sleep(4000); }
  firstLook = line;
  if (!check(/elements/.test(line), `the first look answers: ${line}`)) { say('phone.status:', await (async () => { const run = await start('status', [tool('phone.status')]); await run.ended(); return run.said(0, 700); })()); say((await owner.call('devices.list')).map((device) => `${device.kind} ${device.status}`).join(', ')); }
});

// ===== the black cover (3.1.58). Every picture is Android's own of the display, every touch comes past our service.
const pin = () => act({ steps: [...[...PIN].map((d) => ({ action: 'tap', ...KEYS[d] })), { action: 'tap', ...KEYS.enter }] });
/** Of this phone; without `device` phone.status gives only the list of phones, which does not know the cover. */
const status = tool('phone.status', { device: /dev_\w+/.exec(firstLook)?.[0] ?? '' }), settings = tool('phone.open', { package: SETTINGS, screen: 'main' });
/** Phone steps in `opened` before its tail. */
const HEAD = 7;
const covered = (said) => /"?covered"?\s*[:=]\s*true/.test(said);
/** Android 16 on 23.12., one wake in each of two runs ('restart', 'finger-input'): Android's lock screen stood there after the wake, and its window took no touch at all until the
 *  display went off and on. The agent's touches passed the cover and met no window, so nothing opened and nothing leaked. Only when
 *  every touch of the opening ended so, it is opened once more, and the proof says so; anything else stays a failure. */
let deaf = 0;
const noWindow = (at) => adb('logcat', '-d', '-T', at, '-s', 'InputDispatcher:I').split('\n').filter((line) => line.includes('No new touched window')).length;
/** Opens the locked, dark phone by the agent; the run stands at gate 'open' then. */
async function opened(label, tail = []) {
  usualLock();
  // A phone still open under a long lock delay of the step before is no locked phone: on 23.12. the main step ran on one, unseen.
  if (!locked()) { sh('input keyevent 224'); await sleep(800); }
  await be('off'); if (!(await until(locked, 10_000))) throw new Error('the phone is not locked before the agent comes');
  const from = relockLines().length, since0 = sh("date '+%m-%d %H:%M:%S.000'");
  const run = await start(label, [press('wake'), pause(1), tree, ...twice, pause(1.5), tree, pin(), pause(2), tree, 'gate:open', ...tail]);
  if (!(await run.at('open'))) throw new Error(`the run did not come to its gate: ${run.status()} ${await run.all(200)}`);
  if (!deaf && locked() && awake() && !/the AI opened/.test(since(from)) && noWindow(since0) === 2 + PIN.length + 1) {
    deaf += 1; say('KNOWN', `${label}: Android's lock screen took none of the ${2 + PIN.length + 1} touches after this wake (No new touched window), so it is opened once more:`, await run.all(120));
    await run.stop(); await run.ended(20_000); return opened(label, tail);
  }
  const there = now(`${label}-open`);
  const good = check(!there.locked && there.awake && there.eye === 0 && /the AI opened the phone/.test(since(from)), `${label}: the agent opened the locked phone with the PIN, and nobody beside it sees that: ${there.text}`);
  if (!good) say('its steps said:', await run.all(200));
  return { run, from };
}
/** The phone is locked within `ms`. */
async function lockedWithin(label, ms, from) {
  const at = Date.now(); const ok = await until(locked, ms, 400); const took = ((Date.now() - at) / 1000).toFixed(1);
  await sleep(1500); const there = now(`${label}-after`);
  check(ok, `${label}: locked again ${ok ? `after ${took} s` : `NOT within ${ms / 1000} s`} · ${there.text} · log: ${since(from)}`);
  return there;
}
/** Android's own picture as points, without the bar on top, whose clock and signs change. */
function points() {
  const raw = execFileSync('adb', ['exec-out', 'screencap'], { maxBuffer: 80e6, timeout: 30_000 });
  const w = raw.readUInt32LE(0), h = raw.readUInt32LE(4), body = raw.subarray(raw.length - w * h * 4), list = [];
  for (let y = Math.round(h * 0.08); y < h * 0.95; y += 12) for (let x = 0; x < w; x += 12) { const p = (y * w + x) * 4; list.push([body[p], body[p + 1], body[p + 2]]); }
  return list;
}
const alike = (a, b) => Math.round(1000 * a.filter((one, i) => b[i] && one.every((value, k) => Math.abs(value - b[i][k]) < 16)).length / a.length) / 10;
/** Settings on its first page, opened by the person. */
async function settingsByHand() {
  await byHand(); sh(`am force-stop ${SETTINGS}`); sh('am force-stop com.google.android.settings.intelligence'); sh('am start -W -a android.settings.SETTINGS'); await sleep(3000); return front();
}
// The phone's own delays: the display goes off after 30 s, and Android itself would lock only ten minutes later. So a lock at once is ours.
const slowLock = () => sh('settings put system screen_off_timeout 30000; settings put secure lock_screen_lock_after_timeout 600000');
/** Android 17's image locks as soon as its own display time is over, whatever the delay says: there a lock at once is no proof of ours. */
let androidLocks = false;
const control = (open, what) => { if (!open && +sh('getprop ro.build.version.sdk') >= 37) { androidLocks = true; say('UNPROVEN', what); return false; } return check(open, what); };
const proves = (ok, what) => { if (androidLocks) { say('UNPROVEN', 'Android locks here by itself:', what); return false; } return check(ok, what); };
const usualLock = () => sh('settings put system screen_off_timeout 1800000; settings put secure lock_screen_lock_after_timeout 0');

await step('1 the cover stays while the agent works', async () => {
  const { run, from } = await opened('stays', [status, 'gate:a', settings, pause(2), tree, 'gate:b', press('home'), tree, 'gate:c', press('wakeup'), status, 'gate:d', settings, picture, 'gate:e']);
  run.go('open');
  for (const [gate, what] of [['a', 'after the unlock'], ['b', 'an app opened'], ['c', 'home'], ['d', 'wakeup'], ['e', 'the app again']]) {
    if (!(await run.at(gate))) { check(false, `stays: no gate ${gate}: ${run.status()}`); break; }
    if (gate === 'c') await sleep(20_000); // a pause in its work is still its work
    const there = now(`stays-${gate}`); check(!there.locked && there.awake && there.eye === 0, `stays, ${what}: still under the cover · ${there.text}`); run.go(gate);
  }
  say('run:', await run.ended());
  check(covered(await run.said(HEAD, 1500)), `phone.status says so: ${await run.said(HEAD, 900)}`);
  check(/show gives it/.test(await run.said(HEAD + 5, 600)), `wakeup says that the phone looks black, and what ends it: ${await run.said(HEAD + 5, 600)}`);
  check(covered(await run.said(HEAD + 6, 1500)), 'and after wakeup phone.status still says covered');
  const end = await lockedWithin('stays', 8000, from); check(!end.awake, 'stays: afterwards the display is off');
});

const finger = {
  input: ({ x, y }) => sh(`input tap ${x} ${y}`),
  console: ({ x, y }) => { adb('emu', 'event', 'mouse', String(x), String(y), '0', '1'); adb('emu', 'event', 'mouse', String(x), String(y), '0', '0'); },
};
let spot, mouse;
await step('2 a touch that works on the open phone (the control)', async () => {
  const first = await settingsByHand(); say('Settings by hand:', first);
  for (const part of [0.55, 0.45, 0.65, 0.35, 0.75]) {
    const at = { x: W >> 1, y: Math.round(H * part) }; sh(`input tap ${at.x} ${at.y}`); await sleep(2500);
    if (front() !== first) { spot = at; say('a tap at', part, 'opens', front()); break; }
  }
  check(!!spot, 'on the open phone a tap on that place opens a page of the app');
  if (!spot) return;
  await settingsByHand(); finger.console(spot); await sleep(2500); mouse = front() !== first;
  say(`the emulator's own touch screen ${mouse ? 'does the same' : 'does not reach the app here, so only input tap is tested'}: ${front()}`); check(mouse, 'a real finger can be tested here');
  sh(`am force-stop ${SETTINGS}`); sh('input keyevent 3');
});
for (const way of ['input', 'console']) await step(`2 a finger on the cover (${way})`, async () => {
  if (!spot || (way === 'console' && !mouse)) { say('left out: no control for it'); return; }
  const { run, from } = await opened(`finger-${way}`, [settings, pause(2), tree, 'gate:app', 'gate:end']);
  run.go('open'); await run.at('app'); await sleep(1000); const before = front();
  check(/settings/i.test(before) && now(`finger-${way}-before`).eye === 0, `finger, ${way}: the app is open under the cover: ${before}`);
  finger[way](spot);
  await lockedWithin(`finger-${way}`, 4000, from);
  finger[way](spot); await sleep(800); // once more, on what is there now
  run.go('app'); await run.at('end'); run.go('end'); await run.ended();
  check(await byHand(), 'the person unlocks it'); await sleep(1500);
  check(front() === before, `finger, ${way}: the app below got no click: ${before} before, ${front()} after`); now(`finger-${way}-app`);
});
const SDK = +sh('getprop ro.build.version.sdk');
/** The glass is the person's: on the open phone a finger opens a page as ever. */
async function glass(label) {
  const first = await settingsByHand(); finger.console(spot);
  const page = await until(() => { const at = front(); return at && at !== first && at; }, 6000);
  check(!!page, `${label}: afterwards a finger works on the open phone: ${first} → ${page ?? front()}`);
  sh(`am force-stop ${SETTINGS}`); sh('input keyevent 3');
}
/** A real finger came down during the agent's step (the run's phone step HEAD + 2): what the phone, the step and the app below say. */
async function met(label, run, from, before) {
  const at = Date.now(), shut = await until(locked, 4000, 150), took = Date.now() - at;
  await sleep(1500); const there = now(`${label}-touched`), page = front();
  await run.at('end'); const said = await run.said(HEAD + 2, 400); run.go('end'); await run.ended();
  if (BEFORE) { check(!shut && page !== before && !/Somebody touched/.test(said), `${label}, the app before this change: the finger reached the page below (${before} → ${page}), ${there.text}, the step said: ${said}`); await lockedWithin(label, 8000, from); sh(`am force-stop ${SETTINGS}`); return; }
  check(shut && /locks: finger/.test(since(from)), `${label}: the finger locked the phone ${shut ? `within ${took} ms` : 'NOT'} · ${there.text} · ${since(from)}`);
  check(/^REFUSED .*Somebody touched the phone/.test(said), `${label}: the step says so: ${said}`);
  check(await byHand(), 'the person unlocks it'); await sleep(1500); const after = front();
  if (SDK >= 33) check(after === before, `${label}: the app below got no touch: ${before} before, ${after} after`);
  else say('MEASURED', `${label}: below Android 13 the app below ${after === before ? 'got no touch' : 'got that first touch'}: ${before} → ${after}`);
  await glass(label);
}
async function leave(run) { run.go('end'); if (!(await run.ended(20_000))) { await run.stop().catch(() => undefined); await run.ended(20_000); } }
const long = act({ action: 'swipe', x: 20, y: Math.round(H * 0.5), toX: 24, toY: Math.round(H * 0.52), durationMs: 6000 });
/** The agent opened the phone and Settings on it; its 6 s swipe runs since 2.5 s. */
async function swiping(label) {
  const { run, from } = await opened(label, [settings, pause(2), tree, 'gate:app', long, 'gate:end']);
  run.go('open'); await run.at('app'); const before = front(); run.go('app'); await sleep(2500);
  return { run, from, before };
}
await step('2 a finger while the agent swipes', async () => {
  if (!mouse) { check(false, 'no control for it'); return; }
  const { run, from, before } = await swiping('finger-during'); finger.console(spot); await met('finger-during', run, from, before);
});
await step('2 a finger as a tap waits for Android', async () => {
  if (!mouse) { check(false, 'no control for it'); return; }
  const begins = () => adb('logcat', '-d', '-s', 'AutarkRig:I').split('\n').filter((line) => line.includes('waits')).length;
  // the agent taps the bar on top, where nothing opens
  const { run, from } = await opened('finger-wait', [settings, pause(2), tree, 'gate:app', act({ action: 'tap', x: W >> 1, y: Math.round(H * 0.012) }), 'gate:end']);
  run.go('open'); await run.at('app'); const before = front(), count = begins();
  sh('settings put global autark_rig_wait 3500'); run.go('app');
  const waits = await until(() => begins() > count, 15_000, 80); await sleep(400); finger.console(spot);
  check(!!waits, 'finger-wait: the finger came while the tap waited'); await sleep(200); sh('settings delete global autark_rig_wait');
  await met('finger-wait', run, from, before);
});
await step("2 the agent's own touches work through the cover", async () => {
  if (!spot) return;
  const gestural = sh('settings get secure navigation_mode') === '2';
  const { run, from } = await opened('own', [settings, pause(2), tree, 'gate:app', act({ action: 'tap', x: spot.x, y: spot.y }), pause(2), 'gate:tapped', gestural ? act({ action: 'swipe', x: 2, y: H >> 1, toX: Math.round(W * 0.6), toY: H >> 1, durationMs: 250 }) : press('back'), pause(2), 'gate:back',
    act({ action: 'swipe', x: W >> 1, y: Math.round(H * 0.8), toX: W >> 1, toY: Math.round(H * 0.3), durationMs: 400 }), pause(1.5), tree, 'gate:end']);
  run.go('open'); await run.at('app'); const first = front(); run.go('app'); await run.at('tapped'); const page = front();
  check(page && page !== first, `own: its tap opened a page: ${first} → ${page} · ${await run.said(HEAD + 2)}`);
  run.go('tapped'); await run.at('back'); check(front() === first, `own: ${gestural ? 'its swipe from the edge' : 'the back key'} went back: ${front()} · ${await run.said(HEAD + 3)}`);
  run.go('back'); await run.at('end'); const list = async (n) => (await run.said(n, 6000)).match(/"[^"]{3,}"/g)?.join() ?? '';
  const [was, is] = [await list(HEAD + 1), await list(HEAD + 5)];
  check(was && is && was !== is && !/REFUSED/.test(await run.said(HEAD + 4)), `own: its swipe moved the list · ${await run.said(HEAD + 4)}`);
  const there = now('own'); check(!there.locked && there.eye === 0 && !/locks/.test(since(from)), `own: still open and covered · ${there.text}`);
  run.go('end'); await run.ended(); await lockedWithin('own', 8000, from); await glass('own');
});
await step('2 the power key while the agent swipes', async () => {
  const { run, from } = await swiping('power-during'); sh('input keyevent 26'); await lockedWithin('power-during', 5000, from);
  await leave(run); await glass('power-during');
});
await step('2 the person stops the run while the agent swipes', async () => {
  const { run, from } = await swiping('stop-during'); await run.stop(); await run.ended(20_000); await lockedWithin('stop-during', 10_000, from); await glass('stop-during');
});
await step('2 a finger after show is the person\'s', async () => {
  const { run, from } = await opened('show-finger', [settings, pause(2), tree, press('show'), 'gate:end']); run.go('open'); await run.at('end'); await sleep(700);
  const before = front(); finger.console(spot); const page = await until(() => { const at = front(); return at && at !== before && at; }, 6000);
  check(!!page && !locked(), `show-finger: the finger opens a page and the phone stays open: ${before} → ${page ?? front()} · ${since(from)}`);
  run.go('end'); await run.ended(); sh('input keyevent 223'); await until(locked, 5000); await glass('show-finger');
});
const through = tool('phone.logcat', { tag: 'RigThrough' });
await step('2 the whole cover is open for touches that come over ADB', async () => {
  for (const late of [false, true]) {
    const label = late ? 'through-closed' : 'through';
    const { run, from } = await opened(label, [settings, pause(2), tree, 'gate:app', through, 'gate:end']);
    run.go('open'); await run.at('app'); const before = front(); run.go('app'); await run.at('end'); say(`${label}: the phone said:`, await run.said(HEAD + 2, 120));
    await sleep(late ? 7500 : 500); finger.console(spot); await lockedWithin(label, 4000, from);
    check(/locks: finger/.test(since(from)), `${label}: the finger locked it`); run.go('end'); await run.ended();
    check(await byHand(), 'the person unlocks it'); await sleep(1500); const after = front();
    if (late) check(after === before, `${label}: 6 s later the cover is closed again, the app below got no touch: ${before} → ${after}`);
    else say('MEASURED', `${label}: the app below ${after === before ? 'got no touch' : 'got that first touch'}: ${before} → ${after}`);
    await glass(label);
  }
});
await step('2 the power key on the cover', async () => {
  const { run, from } = await opened('power', ['gate:end']); sh('input keyevent 26');
  const there = await lockedWithin('power', 4000, from); check(there.awake && there.eye > 3, `power key: the person sees the lock screen · ${there.text}`);
  run.go('open'); await run.at('end'); run.go('end'); await run.ended();
});

await step('3 show gives the phone to the person', async () => {
  const first = await settingsByHand(); const own = points(); eye('settings-by-hand'); say('Settings by hand:', first, '· the same picture twice:', alike(own, points()));
  sh(`am force-stop ${SETTINGS}`); sh('input keyevent 3');
  // the control: Android alone leaves this phone open after its display went off
  await byHand(); slowLock(); await until(() => !awake(), 70_000, 500); await sleep(8000); const alone = !locked();
  control(alone, `the control: without Autark the phone is ${alone ? 'still open' : 'locked'} 8 s after its display went off by itself`);
  usualLock();
  const { run, from } = await opened('show', [settings, pause(2), tree, 'gate:app', press('show'), status, 'gate:shown', press('show'), tree, status, 'gate:on']);
  run.go('open'); await run.at('app'); const under = alike(own, points()); check(under < 50 && now('show-before').eye === 0, `before show the display does not show the app (${under}% alike)`);
  slowLock(); run.go('app'); await run.at('shown'); await sleep(700);
  const there = now('shown'), same = alike(own, points());
  check(!there.locked && there.awake && there.eye > 3 && same > 85, `after show the display shows the app as the person's own hand opened it: ${same}% alike · ${there.text} · ${front()}`);
  run.go('shown'); await run.at('on'); const on = now('show-on'); check(!on.locked && on.eye > 3, `show twice, and the agent goes on looking: no cover comes back · ${on.text}`);
  sh('input keyevent 224'); // someone is there: the display's time counts from now
  run.go('on'); say('run:', await run.ended()); say('steps said:', await run.all(500));
  check(covered(await run.said(HEAD + 3, 1500)) === false, 'phone.status no longer says covered');
  await sleep(7000); const after = now('show-after-run'); check(!after.locked && after.awake && after.eye > 3, `the run is over, and it is still open for the person · ${after.text} · ${since(from)}`);
  const dark = await until(() => !awake(), 70_000, 200); check(!!dark, 'its own display time turns the display off: Autark does not hold it on');
  const at = Date.now(), shut = await until(locked, 5000, 200); proves(!!shut, `its display went off, and it is ${shut ? `locked after ${Date.now() - at} ms` : 'NOT locked'} · ${since(from)}`);
  usualLock();
});
await step('3 after show the next work is covered again', async () => {
  const { run, from } = await opened('again'); run.go('open'); say('run:', await run.ended()); await lockedWithin('again', 8000, from);
});
await step('3 the person takes the phone after show', async () => {
  const { run, from } = await opened('taken', [press('show'), 'gate:end']); run.go('open'); await run.at('end'); sh('input keyevent 223'); await until(locked, 5000);
  check(await byHand(), 'the person unlocks it'); run.go('end'); await run.ended(); await sleep(8000); const there = now('taken');
  check(!there.locked && there.awake && there.eye > 3, `their own unlock is theirs: it stays open · ${there.text} · ${since(from)}`);
});
await step('3 show on a locked, dark phone', async () => {
  await be('off'); const run = await start('show-locked', [press('show'), 'gate:g']); await run.at('g'); await sleep(1200); const there = now('show-locked');
  check(there.locked && there.awake && there.eye > 3, `it lights the lock screen and unlocks nothing · ${there.text} · ${await run.said(0, 400)}`); run.go('g'); await run.ended();
});
await step('4 as it happened on 23.12.: lock, wake, the recording', async () => {
  // the person's recording, as the phone reports one: the pad's keys with their labels, one short touch each (the workflow hands this file in)
  const keys = [...PIN].map((d) => ({ at: KEYS[d], label: d })).concat({ at: KEYS.enter, label: 'Enter' });
  writeFileSync('/tmp/proof-recording.json', JSON.stringify({ screen: { w: W, h: H, rotation: 0, density: 420 }, app: 'com.android.systemui', locked: true, changed: true, clickables: [],
    elements: keys.map(({ at, label }) => ({ cls: 'android.view.View', id: `com.android.systemui:id/${label === 'Enter' ? 'key_enter' : `key${label}`}`, b: [at.x - 90, at.y - 90, at.x + 90, at.y + 90], label })),
    strokes: keys.map(({ at }, i) => ({ t: i * 500, d: 80, p: [[at.x, at.y, 0, i]] })) }));
  const made = await start('record', [tool('phone.record_input', { name: 'Emulator PIN', description: 'Lock screen of the emulator, its PIN keypad.' })]); await made.ended();
  const said = await made.said(0, 600), handle = /secret:\/\/[\w-]+/.exec(said)?.[0];
  if (!check(!!handle, `a recording is stored: ${said.replace(/secret:\/\/\S+/, 'secret://…').slice(0, 160)}`)) return;
  // the second try pressed wakeup: with nobody's face there, that unlock is the agent's too, so the cover has to be up
  usualLock();
  for (const key of ['wake', 'wakeup']) {
    await byHand(); const from = relockLines().length, name = `sequence-${key}`;
    const run = await start(name, [press('lock'), pause(1), press(key), pause(1), act({ action: 'type', value: handle }), pause(1), status, 'gate:a', press('show'), 'gate:b']);
    if (!(await run.at('a'))) { check(false, `${name}: no gate a: ${run.status()} ${await run.all(300)}`); await run.stop(); await run.ended(20_000); continue; }
    const there = now(name); check(!there.locked && there.awake && there.eye === 0, `${name}: the recording opened it, under the cover · ${there.text} · ${since(from)}`);
    check(/show gives it/.test(await run.said(2, 900)), `${name}: the step that unlocked it says so: ${(await run.said(2, 900)).replace(/secret:\/\/\S+/g, 'secret://…')}`);
    check(covered(await run.said(3, 1500)), `${name}: phone.status says covered`);
    run.go('a'); await run.at('b'); await sleep(700); const shown = now(`${name}-shown`); check(!shown.locked && shown.eye > 3, `${name}: show gives it to the person · ${shown.text}`);
    run.go('b'); await run.ended(); sh('input keyevent 223'); check(await until(locked, 5000, 200), `${name}: locked once its display is off`);
  }
});

// Android ends the app's process (update, crash, low memory) and starts its service again by itself.
const pidOf = () => sh(`pidof ${APP}`).split(/\s+/)[0];
const bound = () => /Bound services:\{Service\[/.test(sh('dumpsys accessibility').replace(/\s*\n\s*/g, ' '));
/** Kills the app as root and waits until its service is back. */
async function killed(label) {
  const old = pidOf(), at = Date.now(); sh(`kill -9 ${old}`);
  const back = await until(() => { const pid = pidOf(); return pid && pid !== old && bound(); }, 90_000, 500);
  check(!!old && !!back, `${label}: the app was killed (${old}) and Android brought its service back ${back ? `after ${((Date.now() - at) / 1000).toFixed(1)} s (${pidOf()})` : 'NOT within 90 s'}`);
  await sleep(2000); return !!back;
}
/** The display goes off by its own time; whether the phone is locked `ms` later. */
async function offByItself(label, ms) {
  slowLock(); sh('input keyevent 224');
  check(!!(await until(() => !awake(), 70_000, 200)), `${label}: the display went off by its own time`);
  const at = Date.now(), shut = await until(locked, ms, 200); return shut ? Date.now() - at : 0;
}
/** After a restart the app has to reach the PC again before the agent can work. */
async function reachable(label) {
  const at = Date.now(); let line = '';
  for (let i = 0; i < 10; i += 1) {
    if (i === 5) { say(`${label}: not reached yet, so the app is opened by hand:`, line); await byHand(); sh(`monkey -p ${APP} -c android.intent.category.LAUNCHER 1`); await sleep(5000); sh('input keyevent 3'); }
    const run = await start(`reach-${label}`, [tree]); await run.ended(); line = await run.said(0); if (/elements/.test(line)) break; await sleep(4000);
  }
  return check(/elements/.test(line), `${label}: the agent reaches the phone (${((Date.now() - at) / 1000).toFixed(1)} s): ${line.slice(0, 120)}`);
}
/** The agent opened the phone and gave it to the person; the run waits at its last gate. */
async function givenPhone(label) {
  usualLock(); await reachable(label);
  const { run, from } = await opened(label, [press('show'), 'gate:end']); run.go('open'); await run.at('end'); await sleep(700);
  const there = now(`${label}-given`); check(!there.locked && there.awake && there.eye > 3, `${label}: given to the person · ${there.text}`);
  return { run, from };
}
const letGo = async (run) => { run.go('end'); if (!(await run.ended(20_000))) { await run.stop().catch(() => undefined); await run.ended(20_000); } };
await step('5 the app is restarted while the person has the phone they opened themselves (the control)', async () => {
  usualLock(); await be('off'); check(await byHand(), 'the person unlocks it'); await killed('control');
  const took = await offByItself('control', 8000); control(!took, `control: Android and a restarted app alone leave it ${took ? `NOT open: locked after ${took} ms` : 'open 8 s after its display went off'}`);
});
await step('5 the app is restarted after show, display on', async () => {
  const { run, from } = await givenPhone('restart'); await killed('restart'); await sleep(5000);
  const there = now('restart-back'); check(!there.locked && there.awake && there.eye > 3, `restart: still open in the person's hand · ${there.text} · ${since(from)}`);
  const took = await offByItself('restart', 5000); proves(!!took, `restart: its display went off, and it is ${took ? `locked after ${took} ms` : 'NOT locked within 5 s'} · ${since(from)}`);
  await letGo(run);
});
await step('5 the display goes off while the app is dead', async () => {
  const { run, from } = await givenPhone('dead'); await sleep(3000); // Awake's light (2 s) has to end first: a stopped app lets go of no wake lock
  sh(`kill -STOP ${pidOf()}`); // it hears nothing from here
  const took = await offByItself('dead', 2000); control(!took, `dead: without a living app it stays open (${took ? `locked after ${took} ms` : 'open 2 s later'})`);
  await killed('dead'); proves(!!(await until(locked, 5000, 200)), `dead: locked once the service is back · ${since(from)}`); await letGo(run);
});
await step('5 phone use off and on again', async () => {
  const { run, from } = await givenPhone('switch'); sh('settings put secure enabled_accessibility_services null; settings put secure accessibility_enabled 0');
  check(!!(await until(() => !bound(), 15_000)), 'switch: phone use is off'); await letGo(run);
  await be('off'); check(await byHand(), 'switch: the person unlocks it themselves'); await serviceOn(); check(!!(await until(bound, 15_000)), 'switch: phone use is on again'); await sleep(5000);
  const there = now('switch-on'); check(!there.locked && there.awake, `switch: it stays open in their hand · ${there.text} · ${since(from)}`);
  const took = await offByItself('switch', 8000); proves(!took, `switch: and their own lock delay holds again (${took ? `locked after ${took} ms` : 'open 8 s after the display went off'}) · ${since(from)}`);
  usualLock();
});
await step('6 the app is killed while the agent swipes', async () => {
  usualLock(); await reachable('kill-during');
  const { run, from } = await swiping('kill-during'); await killed('kill-during'); await lockedWithin('kill-during', 10_000, from); await letGo(run); await glass('kill-during');
});
await step('6 phone use goes off while the agent swipes', async () => {
  await reachable('off-during');
  const { run, from } = await swiping('off-during'); sh('settings put secure enabled_accessibility_services null; settings put secure accessibility_enabled 0');
  await lockedWithin('off-during', 10_000, from); await letGo(run); await glass('off-during'); await serviceOn();
});
say('MEASURED', 'steps of a stopped run that came again and were dropped, by run:', existsSync(path.join(GATES, 'dropped')) ? readFileSync(path.join(GATES, 'dropped'), 'utf8').trim().split('\n').join(' ') : 'none');
say('AutarkRelock, all:', relockLines().length, 'lines');
try { writeFileSync(path.join(out, 'logcat.txt'), adb('logcat', '-d', '-v', 'threadtime').split('\n').filter((line) => !line.includes(PIN)).join('\n')); } catch { /* the other files stand */ }
writeFileSync(path.join(out, 'relock.log'), relockLines().join('\n')); writeFileSync(path.join(out, 'proof.txt'), written.join('\n'));
say(failures ? `RESULT ${failures} failed` : 'RESULT all passed', `· KNOWN lines: ${deaf}`);
writeFileSync(path.join(out, 'proof.txt'), written.join('\n'));
process.exit(failures ? 1 : 0);
