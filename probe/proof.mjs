// A locked, dark phone on an emulator: the real app and the real PC runtime, whose fake engine calls the real tools in real runs.
// Usage: proof.mjs <checkout> <pc-out> <proof-out>, MODE=app|adb|both. Prints CELL lines (the table) and OK/FAIL lines (the ends).
// No code or token is printed; the PIN is invented for this emulator.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync, copyFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [root, pcOut, out] = process.argv.slice(2).map((dir) => path.resolve(dir));
const MODE = process.env.MODE, WITH_APP = MODE !== 'adb', ONLY = process.env.ONLY ?? '', CELLS = process.env.CELLS ?? '';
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
const front = () => /topResumedActivity=.*? ([\w.]+\/[\w.$]+)/.exec(sh('dumpsys activity activities'))?.[1] ?? '';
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
  sh(`am start -W -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'https://openautark.com/pair/#${pc.code}' ${APP}`);
  await sleep(4000);
  const linked = async () => (await owner.call('devices.list')).some((device) => device.kind === 'phone');
  for (let i = 0; i < 20 && !(await linked()); i += 1) if (!(await tapText(/^(Connect|Join|Continue|Next|Allow|OK)$/, 1500))) await sleep(1500);
  check(await linked(), 'the phone is linked'); await sleep(8000); eye('app');
  await serviceOn();
  sh('input keyevent 3'); await sleep(2000);
});
async function serviceOn() {
  sh(`settings put secure enabled_accessibility_services ${SERVICE}; settings put secure accessibility_enabled 1`);
  return until(() => sh('dumpsys accessibility | grep -m3 -i "bound services"').includes('Autark') || sh('dumpsys accessibility').includes(SERVICE), 15_000);
}
await step('0 the agent reaches it', async () => {
  let line = '';
  for (let i = 0; i < 8; i += 1) { const run = await start('reach', [tree]); await run.ended(); line = await run.said(0); if (/elements/.test(line)) break; await sleep(4000); }
  if (!check(/elements/.test(line), `the first look answers: ${line}`)) { say('phone.status:', await (async () => { const run = await start('status', [tool('phone.status')]); await run.ended(); return run.said(0, 700); })()); say((await owner.call('devices.list')).map((device) => `${device.kind} ${device.status}`).join(', ')); }
});

// ===== the table: one action, each time from the state itself, in a run that is still going when the phone is looked at
const cell = async (state, name, steps, wait = 1500) => {
  try {
    if (!(await be(state)) && state !== 'open') say('not locked before', name);
    const from = relockLines().length;
    const run = await start(`${state}-${name}`, [...steps, 'gate:g']);
    if (!(await run.at('g'))) say('the run did not come to its gate:', run.status(), await run.all(200));
    await sleep(wait);
    const there = now(`${state}-${name}`);
    const seenFront = state === 'open' || name.startsWith('open') ? ` · in front ${front()}` : '';
    run.go('g'); await run.ended();
    say(`CELL | ${MODE} | ${state} | ${name} | ${await run.all(230)} | ${there.text}${seenFront}`);
    const after = await until(() => { const at = locked(); return state === 'open' ? !at : at; }, 6000);
    if (!/lock/.test(name) && !after) check(false, `after ${name} in ${state} the phone is ${locked() ? 'locked' : 'OPEN'}; ${since(from)}`);
    if (MODE !== 'app' && name === 'open') await noSecond();
    sh(`am force-stop ${SETTINGS}`);
  } catch (error) { failures += 1; say('FAIL cell', state, name, String(error.message).slice(0, 200)); }
};
/** The app comes back after it was ended: Android binds the service again by itself, but only the opened app joins its PC. */
async function appAgain() {
  // by its name: this debug build has a second launcher entry (DebugRingLink), and monkey picks either
  sh(`am start -W -n ${APP}/com.teydralab.autark.android.MainActivity`);
  const back = await until(async () => (await owner.call('devices.list')).some((device) => device.kind === 'phone' && device.status === 'online'), 60_000, 1000);
  await serviceOn(); await sleep(4000); sh('input keyevent 3'); await sleep(1500);
  return !!back;
}
/** The steps go to the person's screen again, and the second one is closed. */
async function noSecond() {
  const back = await start('back-to-main', [tool('phone.open', { package: SETTINGS, screen: 'main' })]); await back.ended();
  sh('pkill -f autark-display'); sh(`am force-stop ${SETTINGS}`); await sleep(1000);
}
const ACTIONS = [
  ['ui_tree', [tree]], ['screenshot', [picture]], ['tap', [act({ action: 'tap', x: W >> 1, y: Math.round(H * 0.55) })]], ['swipe up', [...twice, pause(1), tree]],
  ['type', [act({ action: 'type', value: 'hello' })]], ['key back', [press('back')]], ['key home', [press('home')]], ['key recents', [press('recents'), pause(1), tree]],
  ['key notifications', [press('notifications'), pause(1), tree]], ['open', [tool('phone.open', { package: SETTINGS }), pause(2), tree], 1000],
  ['key wake', [press('wake'), tree]], ['key wakeup', [press('wakeup')]], ['key lock', [press('lock')]], ['status', [tool('phone.status')]],
  ['notifications', [tool('phone.notifications')]], ['files', [tool('phone.files', { action: 'list', path: '.' })]], ['setting', [tool('phone.setting', { action: 'get', namespace: 'system', key: 'screen_brightness' })]],
];
for (const state of ['off', 'lit', 'open']) await step(`1 table: ${state}`, async () => { for (const [name, steps, wait] of ACTIONS) if (!CELLS || new RegExp(CELLS).test(name)) await cell(state, name, steps, wait); });
await step('1 table: a message arrives', async () => {
  for (const state of ['off', 'lit']) {
    await be(state); adb('emu', 'sms', 'send', '5551234', `Your code is ${state === 'off' ? 482913 : 731864}`); await sleep(5000);
    if (state === 'lit' && !awake()) sh('input keyevent 224');
    const list = await start('sms', [tool('phone.notifications'), tool('phone.code', { from: 'code', wait: 5 })]); await list.ended();
    const said = await list.said(0, 4000); const key = /"?key"?[:=]\s*"?([\w|.:-]+)/.exec(said)?.[1];
    say(`CELL | ${MODE} | ${state} | notifications with a message | ${said.slice(0, 600)} | ${now().text}`);
    say(`CELL | ${MODE} | ${state} | code | ${(await list.said(1)).replace(/\b\d{6}\b/g, '…')} | ${now().text}`);
    const label = /Mark as read/i.exec(said)?.[0];
    if (key && label) { const run = await start('sms-act', [tool('phone.notification_action', { key, action: label })]); await run.ended(); say(`CELL | ${MODE} | ${state} | notification_action | ${await run.said(0)} | ${now().text}`); }
    else say('no action on the message notification: key', !!key, 'label', !!label);
  }
  // one of another app, posted private with a title and a text: what of it reaches the agent in each state
  for (const state of ['off', 'lit', 'open']) {
    await be(state); say('posted:', sh(`cmd notification post -t 'Title ${state}' probe-${state} 'Body ${state}'`).slice(0, 120)); await sleep(3000);
    const list = await start('posted', [tool('phone.notifications')]); await list.ended();
    const lines = (await list.said(0, 9000)).match(/\{"key":.*?\}(?= \{"key"|$)/g) ?? []; say(`CELL | ${MODE} | ${state} | a private notification | ${lines.filter((line) => /shell/i.test(line)).at(-1) ?? '(none of the shell)'} | ${now().text}`);
  }
});
await step('1 table: kept dark (screen_dark)', async () => {
  await be('off');
  const run = await start('kept-dark', [tool('phone.screen_dark', { on: true }), tree, picture, press('wake'), press('wakeup'), press('home'), tree, 'gate:g']);
  await run.at('g'); const there = now('kept-dark'); run.go('g'); await run.ended();
  say(`CELL | ${MODE} | off | screen_dark: on, tree, screenshot, wake, wakeup, home, tree | ${await run.all(200)} | ${there.text}`);
  check(there.eye === 0, `a phone kept dark shows nothing (${there.eye}%)`);
  const off = await start('not-kept', [tool('phone.screen_dark', { on: false })]); await off.ended();
});

// ===== the ends. In each: found locked and dark, the agent wakes it, opens it with the PIN, works; then the end comes
const pin = () => act({ steps: [...[...PIN].map((d) => ({ action: 'tap', ...KEYS[d] })), { action: 'tap', ...KEYS.enter }] });
/** Phone steps in `opened` before its tail. */
const HEAD = 7;
/** Opens the locked, dark phone by the agent; the run stands at gate 'open' then. */
async function opened(label, tail = []) {
  await be('off'); const from = relockLines().length;
  const run = await start(label, [press('wake'), pause(1), tree, ...twice, pause(1.5), tree, pin(), pause(2), tree, 'gate:open', ...tail]);
  if (!(await run.at('open'))) throw new Error(`the run did not come to its gate: ${run.status()} ${await run.all(200)}`);
  const there = now(`${label}-open`);
  const good = check(!there.locked && there.awake, `${label}: the agent opened the locked phone with the PIN: ${there.text}`);
  if (WITH_APP) check(there.eye === 0, `${label}: nobody beside it sees that (${there.eye}%)`);
  if (!good) say('its steps said:', await run.all(200));
  return { run, from, good };
}
/** The phone is locked within `ms`. */
async function lockedWithin(label, ms, from) {
  const at = Date.now(); const ok = await until(locked, ms, 400); const took = ((Date.now() - at) / 1000).toFixed(1);
  await sleep(1500); const there = now(`${label}-after`);
  check(ok, `${label}: locked again ${ok ? `after ${took} s` : `NOT within ${ms / 1000} s`} · ${there.text}${WITH_APP ? ` · log: ${since(from)}` : ''}`);
  return there;
}

await step('2 finished', async () => {
  const { run, from } = await opened('finished', [tool('phone.open', { package: SETTINGS, screen: 'main' }), pause(2), tree, picture, 'gate:app']);
  run.go('open'); await run.at('app'); const there = now('finished-app');
  say('steps said:', await run.all(300));
  check(!there.locked && /settings/.test(front()), `finished: an app is open in front (${front()}) · ${there.text}`);
  if (WITH_APP) check(there.eye === 0, `finished: the app under the cover is not seen (${there.eye}%)`);
  run.go('app'); say('run:', await run.ended());
  const end = await lockedWithin('finished', 8000, from); check(!end.awake, 'finished: the display is off');
  sh('input keyevent 224'); await sleep(1500); const after = now('finished-lit'); check(after.eye > 3 && after.locked, `finished: whoever wakes it sees the usual lock screen (${after.eye}%), nothing is left over it`);
});
await step('2 stopped', async () => {
  const { run, from } = await opened('stopped'); await run.stop(); say('run:', await run.ended(20_000));
  await lockedWithin('stopped', 8000, from);
});
await step('2 the agent locks it itself', async () => {
  const { run, from } = await opened('own-lock', [press('lock'), pause(1), press('lock'), 'gate:end']); run.go('open'); await run.at('end');
  await lockedWithin('own-lock', 4000, from); say('steps said:', await run.all(200)); run.go('end'); await run.ended();
});
await step('2 found open, stays open', async () => {
  await byHand(); const from = relockLines().length; const run = await start('found-open', [tree, press('home'), up, press('notifications'), press('back')]); say('run:', await run.ended());
  await sleep(12_000); const there = now('found-open'); check(!there.locked && there.awake && there.eye > 3, `found open: stays open and lit · ${there.text} · ${since(from)}`);
});
await step('2 found open, stopped, stays open', async () => {
  await byHand(); const run = await start('found-open-stop', [tree, press('home'), 'gate:g']); await run.at('g'); await run.stop(); await run.ended(20_000);
  await sleep(12_000); const there = now('found-open-stop'); check(!there.locked && there.awake, `found open, stopped: stays open · ${there.text}`);
});
await step('2 only woken, then finished', async () => {
  await be('off'); const from = relockLines().length; const run = await start('woken', [press('wake'), tree, 'gate:g']); await run.at('g'); const there = now('woken');
  check(there.awake && there.locked && (!WITH_APP || there.eye === 0), `woken: the display is on for the agent · ${there.text}`);
  run.go('g'); await run.ended(); await sleep(6000); const after = now('woken-after');
  check(after.locked && (!WITH_APP || !after.awake), `woken: afterwards ${after.text} · ${since(from)}`);
});
await step('2 the person unlocks it while the agent works', async () => {
  if (WITH_APP) {
    const { run, from } = await opened('person', [tree, 'gate:end']);
    sh('input keyevent 26'); await sleep(2500); const lit = now('person-power');
    check(lit.locked && lit.awake && lit.eye > 3, `power key on the dark phone: locked and lit for the person · ${lit.text} · ${since(from)}`);
    check(await byHand(), 'the person unlocks it'); const there = now('person-open'); check(!there.locked && there.eye > 3, `the person sees their phone · ${there.text}`);
    run.go('open'); await run.at('end'); say('the agent then:', await run.said(HEAD)); run.go('end'); await run.ended();
    await sleep(12_000); const after = now('person-after'); check(!after.locked && after.awake && after.eye > 3, `it stays open for the person after the run · ${after.text} · ${since(from)}`);
  } else {
    await be('off'); const run = await start('person', [press('wake'), tree, 'gate:g']); await run.at('g'); await sleep(12_000);
    check(await byHand(), 'the person unlocks it'); run.go('g'); await run.ended(); await sleep(10_000); const after = now('person-after'); check(!after.locked, `it stays open for the person after the run · ${after.text}`);
    say('watch files left:', sh('ls /data/local/tmp | grep autark-relock') || 'none');
  }
});
if (WITH_APP) {
  await step('2 a finger on the dark phone', async () => {
    const { run, from } = await opened('finger', [tree, 'gate:end']); sh(`input tap ${W >> 1} ${H >> 1}`);
    await lockedWithin('finger', 4000, from); run.go('open'); await run.at('end'); say('the agent then:', await run.said(HEAD)); run.go('end'); await run.ended();
  });
  await step('2 a call comes in', async () => {
    const { run, from } = await opened('call'); say('call:', adb('emu', 'gsm', 'call', '5559876')); await sleep(6000);
    const there = now('call'); check(there.locked && there.eye > 3, `a call: locked and seen by the person · ${there.text} · ${since(from)}`);
    adb('emu', 'gsm', 'cancel', '5559876'); await run.stop(); await run.ended(20_000);
  });
  await step('2 the net falls silent', async () => {
    const { run, from } = await opened('silent'); const pid = readFileSync(path.join(pcOut, 'pc.pid'), 'utf8').trim(); spawnSync('kill', ['-STOP', pid]);
    await sleep(20_000); const mid = now(); say('after 20 s without the net:', mid.text);
    await lockedWithin('silent', 80_000, from); spawnSync('kill', ['-CONT', pid]); await sleep(5000); await run.stop().catch(() => undefined); await run.ended(20_000);
  });
  await step('2 the service is switched off', async () => {
    const { run, from } = await opened('service-off'); sh('settings delete secure enabled_accessibility_services; settings put secure accessibility_enabled 0');
    await lockedWithin('service-off', 5000, from); await run.stop(); await run.ended(20_000); await serviceOn(); await sleep(4000);
  });
  await step('2 Android ends the app', async () => {
    if (sh('id -u') !== '0') { say('no root here, left out'); return; }
    const { run, from } = await opened('app-killed'); const pid = sh(`pidof ${APP}`); sh(`kill -9 ${pid}`); await sleep(300); const there = now('app-killed-now'); say('right after:', there.text, 'pid', pid, '→', sh(`pidof ${APP}`) || 'gone');
    await lockedWithin('app-killed', 60_000, from); await run.stop(); await run.ended(20_000); await sleep(8000);
    await byHand(); check(await appAgain(), 'app-killed: opened again it is linked again');
  });
}
await step('2 quiet: no step for minutes', async () => {
  const { run, from } = await opened('quiet', [tool('phone.open', { package: SETTINGS, screen: 'main' }), pause(1), tree, pause(100), pause(100), pause(100), pause(100), pause(60), 'gate:end']); run.go('open');
  await sleep(45_000); const there = now('quiet-45'); check(!there.locked && (!WITH_APP || there.eye === 0), `quiet: 45 s without a step it is still the agent's · ${there.text}`);
  await sleep(150_000); const later = now('quiet-195'); check(!later.locked && (!WITH_APP || later.eye === 0), `quiet: and after 195 s · ${later.text}`);
  const ok = await until(locked, 260_000, 1000); check(ok && run.status() === 'running', `quiet: locked after ${((Date.now() - began) / 1000).toFixed(0)} s on the clock while the run goes on (${run.status()}) · ${now('quiet-end').text}${WITH_APP ? ` · log: ${since(from)}` : ''}`);
  await run.stop(); await run.ended(20_000);
});
if (WITH_APP) await step('2 a recorded PIN on the dark phone', async () => {
  // the person's recording, as the phone reports one: the pad's keys with their labels, one short touch each (the workflow hands this file in)
  const keys = [...PIN].map((d) => ({ at: KEYS[d], label: d })).concat({ at: KEYS.enter, label: 'Enter' });
  writeFileSync('/tmp/proof-recording.json', JSON.stringify({ screen: { w: W, h: H, rotation: 0, density: 420 }, app: 'com.android.systemui', locked: true, changed: true, clickables: [],
    elements: keys.map(({ at, label }) => ({ cls: 'android.view.View', id: `com.android.systemui:id/${label === 'Enter' ? 'key_enter' : `key${label}`}`, b: [at.x - 90, at.y - 90, at.x + 90, at.y + 90], label })),
    strokes: keys.map(({ at }, i) => ({ t: i * 500, d: 80, p: [[at.x, at.y, 0, i]] })) }));
  const made = await start('record', [tool('phone.record_input', { name: 'Emulator PIN', description: 'Lock screen of the emulator, its PIN keypad.' })]); await made.ended();
  const said = await made.said(0, 600), handle = /secret:\/\/[\w-]+/.exec(said)?.[0];
  if (!check(!!handle, `a recording is stored: ${said.replace(/secret:\/\/\S+/, 'secret://…').slice(0, 160)}`)) return;
  for (const kept of [false, true]) {
    await be('off'); const from = relockLines().length, name = kept ? 'recording-kept-dark' : 'recording';
    const run = await start(name, [...(kept ? [tool('phone.screen_dark', { on: true })] : []), act({ action: 'type', value: handle }), 'gate:g']); await run.at('g'); const there = now(name);
    check(!there.locked && there.awake && there.eye === 0, `${name}: it opens the dark phone and nobody beside it sees that · ${there.text}`); say('steps said:', await run.all(900));
    run.go('g'); await run.ended(); await lockedWithin(name, 8000, from);
    if (kept) { const off = await start('kept-off', [tool('phone.screen_dark', { on: false })]); await off.ended(); }
  }
});
if (MODE === 'both') await step('3 the second screen of a locked, dark phone', async () => {
  await be('off'); const from = relockLines().length;
  const run = await start('second', [tool('phone.open', { package: SETTINGS }), pause(2), tree, picture, act({ action: 'swipe', x: W >> 1, y: Math.round(H * 0.7), toX: W >> 1, toY: Math.round(H * 0.3) }), 'gate:a', press('lock'), tree, 'gate:b', press('wake'), pause(1), 'gate:c', press('lock'), tree, 'gate:d']);
  for (const [gate, what] of [['a', 'works on the second screen'], ['b', 'lock beside it'], ['c', 'wake beside it'], ['d', 'lock again']]) {
    if (!(await run.at(gate))) { check(false, `second screen: no gate ${gate}: ${run.status()}`); break; }
    const asked = Date.now(); await until(() => awake() === (gate === 'c'), 3000, 150); const took = Date.now() - asked;
    const there = now(`second-${gate}`); say(`second screen, ${what}: the display was ${there.awake ? 'on' : 'off'} after ${took} ms`); check(there.locked && there.eye === 0 && (gate === 'c') === there.awake, `second screen, ${what}: ${there.text}`); run.go(gate);
  }
  await run.ended(); say('steps said:', await run.all(1200)); await sleep(4000); const after = now('second-after'); check(after.locked && !after.awake, `second screen, afterwards: ${after.text} · ${since(from)}`);
});
if (MODE !== 'app') await step('3 wake leads from an empty second screen to the lock screen', async () => {
  await be('off'); const from = relockLines().length;
  const run = await start('from-second', [tool('phone.open', { package: SETTINGS }), pause(2), 'gate:a', tree, press('wake'), pause(1), ...twice, pause(1.5), tree, pin(), pause(2), tree, 'gate:b', tool('phone.open', { package: SETTINGS }), pause(1), tree, 'gate:c']);
  if (!(await run.at('a'))) { check(false, `from second: no gate a: ${run.status()} ${await run.all(200)}`); return; }
  sh(`am force-stop ${SETTINGS}`); await sleep(1000); run.go('a');
  if (await run.at('b')) { const there = now('from-second-open'); check(!there.locked && (!WITH_APP || there.eye === 0), `from the empty second screen the agent opens the locked phone with the PIN: ${there.text}`); run.go('b'); }
  if (await run.at('c')) { say('steps said:', await run.all(1200)); run.go('c'); }
  await run.ended(); await lockedWithin('from-second', WITH_APP ? 8000 : 20_000, from); await noSecond();
});
await step('4 nothing of the PIN stands in a log', async () => {
  const at = [...PIN].map((d) => KEYS[d]).filter(Boolean); const wanted = at.flatMap(({ x, y }) => [`${x},${y}`, `${x} ${y}`, `x":${x}`, `x=${x}`, `(${x}.0`]);
  const logs = path.join(dataDir, 'logs'); let hits = 0, lines = 0;
  for (const name of existsSync(logs) ? readdirSync(logs) : []) for (const line of readFileSync(path.join(logs, name), 'utf8').split('\n')) { lines += 1; if (wanted.some((one) => line.includes(one))) { hits += 1; say('in the PC log:', name, line.slice(0, 60)); } }
  const pids = new Set(sh(`pidof ${APP}`).split(/\s+/)); const phone = adb('logcat', '-d', '-v', 'brief').split('\n').filter((line) => /autark/i.test(line) || [...pids].some((pid) => pid && line.includes(`(${pid.padStart(5)})`)));
  // the PIN as a number of its own in the words of a line: a process id or a longer number that holds its digits is not the PIN
  const words = (line) => line.replace(/^\w\/.*?\(\s*\d+\): /, ''), whole = new RegExp(`(?<![\\d.:])${PIN}(?![\\d.:])`);
  const there = phone.filter((line) => wanted.some((one) => line.includes(one)) || whole.test(words(line))); for (const line of there.slice(0, 5)) say('in the phone log:', line.slice(0, 160));
  check(hits === 0 && there.length === 0, `no key's place in ${lines} lines of the PC's log and ${phone.length} of the phone's`);
});
if (WITH_APP) await step('5 the phone restarts in the middle of the work', async () => {
  const { run: cut } = await opened('restart');
  writeFileSync(path.join(out, 'logcat-before-restart.txt'), adb('logcat', '-d', '-v', 'threadtime').split('\n').filter((line) => !line.includes(PIN)).join('\n'));
  adb('reboot'); await sleep(8000); adb('wait-for-device'); await until(() => sh('getprop sys.boot_completed') === '1', 240_000, 2000); await sleep(15_000);
  if (process.env.ROOT === '1') { adb('root'); await sleep(3000); adb('wait-for-device'); }
  const relay = new URL(pc.relay).port; adb('reverse', 'tcp:18080', `tcp:${relay}`); adb('reverse', `tcp:${relay}`, `tcp:${relay}`);
  const there = now('restarted'); check(there.locked, `restarted: locked · ${there.text}`);
  check(await byHand(), 'the person unlocks it after the start'); await sleep(20_000); const after = now('restarted-open'); check(!after.locked, `restarted: it stays open for the person · ${after.text} · ${since(0)}`);
  check(await appAgain(), 'restarted: the opened app is linked again');
  // the run the restart cut in two ends before a new one begins
  await cut.stop().catch(() => undefined); say('the run from before the restart:', await cut.ended(20_000));
  const run = await start('back', [tree]); await run.ended(); say('the agent after the restart:', await run.said(0));
});
await step('6 the PC is gone', async () => {
  const { from } = await opened('pc-gone'); spawnSync('kill', ['-9', runtimePid()]); if (!WITH_APP) { adb('kill-server'); await sleep(500); adb('start-server'); adb('wait-for-device'); }
  await sleep(15_000); say('15 s later:', now().text);
  await lockedWithin('pc-gone', 90_000, from);
  sh('input keyevent 224'); await sleep(1500); const after = now('pc-gone-lit'); check(after.locked && after.eye > 3, `pc-gone: whoever wakes it sees the lock screen · ${after.text}`);
  if (!WITH_APP) say('watch files left:', sh('ls /data/local/tmp | grep autark-relock') || 'none', '· watch running:', sh('ps -ef | grep autark-relock | grep -v grep') || 'no');
}).catch(() => undefined);
say('AutarkRelock, all:', relockLines().length, 'lines');
try { writeFileSync(path.join(out, 'logcat.txt'), adb('logcat', '-d', '-v', 'threadtime').split('\n').filter((line) => !line.includes(PIN)).join('\n')); } catch { /* the other files stand */ }
writeFileSync(path.join(out, 'relock.log'), relockLines().join('\n')); writeFileSync(path.join(out, 'proof.txt'), written.join('\n'));
say(failures ? `RESULT ${failures} failed` : 'RESULT all passed');
writeFileSync(path.join(out, 'proof.txt'), written.join('\n'));
process.exit(failures ? 1 : 0);
