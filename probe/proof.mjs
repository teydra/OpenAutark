// The phone sign-in on an emulator: the real app and page, the real PC runtime, a stand-in for the CLI and for the provider's page.
// Usage: proof.mjs <checkout> <pc-out> <proof-out>. Prints PROOF lines; no code, token or state is printed.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [root, pcOut, out] = process.argv.slice(2).map((dir) => path.resolve(dir));
mkdirSync(out, { recursive: true });
const { WebSocket } = createRequire(path.join(root, 'services/remote-relay/package.json'))('ws');
const { connect } = await import(pathToFileURL(path.join(root, 'apps/desktop/test/e2e/lib/runtime-client.mjs')).href);
const APP = 'com.teydralab.autark.android.preview';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const adb = (...args) => { const run = spawnSync('adb', args, { encoding: 'utf8', timeout: 60_000 }); return `${run.stdout ?? ''}${run.stderr ?? ''}`.trim(); };
const sh = (command) => adb('shell', command);
const started = Date.now();
const say = (...words) => console.log('PROOF', `+${((Date.now() - started) / 1000).toFixed(1)}s`, ...words);
let failures = 0;
const check = (ok, what) => { if (!ok) failures += 1; say(ok ? 'OK  ' : 'FAIL', what); return ok; };
let shots = 0;
const shot = (name) => { try { writeFileSync(path.join(out, `${String(++shots).padStart(2, '0')}-${name}.png`), execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 30_000_000, timeout: 30_000 })); } catch (error) { say('no screenshot', name, String(error.message).slice(0, 80)); } };
const until = async (read, ms, step = 300) => { const end = Date.now() + ms; for (;;) { const value = await Promise.resolve().then(read).catch(() => undefined); if (value) return value; if (Date.now() > end) return undefined; await sleep(step); } };
const front = () => /topResumedActivity=.*? ([\w.]+\/[\w.$]+)/.exec(sh('dumpsys activity activities'))?.[1] ?? /mCurrentFocus=.*? ([\w.]+\/[\w.$]+)/.exec(sh('dumpsys window'))?.[1] ?? '';
const appInFront = () => front().startsWith(`${APP}/`);

// ---- pages over the debugging sockets (the app's page, Chrome's tabs)
let forwards = 9300;
async function targets(socket) {
  const port = ++forwards;
  adb('forward', `tcp:${port}`, `localabstract:${socket}`);
  try { const list = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(4000) })).json(); return list.map((one) => ({ ...one, port })); }
  catch { adb('forward', '--remove', `tcp:${port}`); return []; }
}
async function attach(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl.replace(/^ws:\/\/[^/]*/, `ws://127.0.0.1:${target.port}`));
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); setTimeout(reject, 6000, new Error('no debugger')); });
  let next = 0; const waiting = new Map();
  ws.on('message', (raw) => { const message = JSON.parse(String(raw)); waiting.get(message.id)?.(message); waiting.delete(message.id); });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++next; waiting.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); setTimeout(reject, 8000, new Error(`${method} timed out`)); });
  const run = async (expression) => { const answer = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true }); return answer.result?.result?.value; };
  return {
    run, send, close: () => ws.close(), url: () => run('location.href'),
    /** A real finger's tap in the page's own coordinates. */
    async tap(selector) {
      const at = await run(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      if (!at) return false;
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      return true;
    },
  };
}
const appPage = () => until(async () => {
  const pid = sh(`pidof ${APP}`).split(/\s+/)[0];
  if (!pid) return undefined;
  for (const target of await targets(`webview_devtools_remote_${pid}`)) if (target.type === 'page' && /^https?:/.test(target.url)) return attach(target);
  return undefined;
}, 60_000, 1000);
const tab = (match, ms = 30_000) => until(async () => {
  for (const target of await targets('chrome_devtools_remote')) if (target.type === 'page' && match.test(target.url)) return attach(target);
  return undefined;
}, ms, 500);

// ---- Android's own screens (pairing, permissions)
const bounds = (text) => {
  sh('uiautomator dump /sdcard/ui.xml');
  const xml = sh('cat /sdcard/ui.xml');
  for (const node of xml.match(/<node [^>]*>/g) ?? []) {
    if (!text.test(/ text="([^"]*)"/.exec(node)?.[1] ?? '') && !text.test(/content-desc="([^"]*)"/.exec(node)?.[1] ?? '')) continue;
    const box = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node); if (box) return [(+box[1] + +box[3]) / 2, (+box[2] + +box[4]) / 2];
  }
  return undefined;
};
const texts = () => { sh('uiautomator dump /sdcard/ui.xml'); return [...sh('cat /sdcard/ui.xml').matchAll(/ text="([^"]+)"/g)].map((m) => m[1].replace(/\d{3} ?\d{3} ?\d{3}/g, '…')).slice(0, 25).join(' | '); };
const tapText = async (text, ms = 15_000) => { const at = await until(() => bounds(text), ms, 700); if (!at) return false; sh(`input tap ${at[0]} ${at[1]}`); return true; };

const pc = JSON.parse(readFileSync(path.join(pcOut, 'pc.json'), 'utf8'));
const owner = await connect(pc.runtimePort, pc.runtimeToken);
const claudes = async () => (await owner.call('accounts.list')).filter((account) => account.provider === 'claude');
const say_accounts = async (when) => say(when, 'accounts:', JSON.stringify((await claudes()).map(({ id, state }) => ({ id: id.slice(0, 6), state }))));

async function pair() {
  sh(`pm grant ${APP} android.permission.POST_NOTIFICATIONS`);
  sh(`dumpsys deviceidle whitelist +${APP}`);
  sh(`am start -W -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'https://openautark.com/pair/#${pc.code}' ${APP}`);
  await sleep(4000);
  for (let i = 0; i < 12; i += 1) {
    const page = await until(async () => { const pid = sh(`pidof ${APP}`).split(/\s+/)[0]; const list = pid ? await targets(`webview_devtools_remote_${pid}`) : []; return list.some((one) => one.type === 'page' && /^http/.test(one.url)); }, 4000, 1000);
    if (page) break;
    say('native screen:', texts());
    if (!(await tapText(/^(Connect|Join|Continue|Next|Allow|OK)$/, 1500))) await sleep(1500);
  }
}

const goModels = async (page) => {
  await page.run(`location.hash = '#/settings/models'`);
  return until(() => page.run(`!!document.querySelector('.model-setup-tile.tile-claude')`), 45_000, 700);
};
const sheetText = (page) => page.run(`document.querySelector('.sign-in-sheet')?.innerText ?? ''`);
const noSheet = async (page) => !(await sheetText(page));

/** Tap Sign in where the phone shows it (tile or sheet), and the provider's page comes up. */
async function openProvider(page, selector) {
  if (!check(await page.tap(selector), `tapped ${selector}`)) return undefined;
  const chrome = await tab(/claude\.ai\/oauth\/authorize/, 45_000);
  check(!!chrome, `the provider's page is open in the browser (in front: ${front()})`);
  return chrome;
}

// ===== 1. A tap, the confirmation, signed in
await pair();
let page = await appPage();
if (!check(!!page, 'the app is paired and its page is up')) { say(texts()); shot('no-page'); process.exit(1); }
await until(() => page.run('document.body.innerText.length > 40'), 60_000, 700);
if (!check(await goModels(page), "Settings › Models shows Claude's tile")) { say('page:', String(await page.run('location.hash + " " + document.body.innerText.slice(0, 400)')).replace(/\s+/g, ' ')); shot('no-models'); }
shot('models');
let chrome = await openProvider(page, '.model-setup-tile.tile-claude');
if (!chrome) { say('sheet:', JSON.stringify(await sheetText(page))); shot('no-provider'); await say_accounts('no provider page'); }
await sleep(1500); shot('provider');
let at = Date.now();
await chrome?.tap('#allow');
check(await until(appInFront, 12_000), `Autark is in front by itself after the confirmation (${((Date.now() - at) / 1000).toFixed(1)} s; in front: ${front()})`);
shot('back');
check(await until(async () => (await claudes()).some((account) => account.state === 'ok'), 30_000), `the PC has the sign-in (${((Date.now() - at) / 1000).toFixed(1)} s after the tap)`);
if (!appInFront()) { const answer = await tab(/localhost/, 5000); say('answer page:', JSON.stringify(await answer?.run('document.body.innerText'))); shot('answer-page'); await answer?.tap('a'); check(await until(appInFront, 8000), "the answer page's link brings Autark back"); }
check(await until(() => noSheet(page), 15_000), 'the sheet closed itself');
await sleep(800); shot('signed-in');
await say_accounts('after 1');

const fresh = async () => { for (const account of await claudes()) await owner.call('accounts.remove', { id: account.id }).catch((error) => say('remove', error.message)); await sleep(1500); };

// ===== 2. The page reloads while the browser is in front (Android took its memory): nothing is lost
await fresh(); await goModels(page);
chrome = await openProvider(page, '.model-setup-tile.tile-claude');
await page.send('Page.reload').catch(() => undefined);
await sleep(6000);
await chrome?.tap('#allow');
at = Date.now();
check(await until(async () => (await claudes()).some((account) => account.state === 'ok'), 45_000), `signed in although the page was loaded anew meanwhile (${((Date.now() - at) / 1000).toFixed(1)} s)`);
check(await until(appInFront, 5000), `and Autark is in front (${front()})`);
page = await appPage(); check(await until(() => noSheet(page), 15_000), 'no sheet is left'); shot('after-reload');

// ===== 3. Android ends the whole app while the browser is in front
await fresh(); await goModels(page);
chrome = await openProvider(page, '.model-setup-tile.tile-claude');
const before = sh(`pidof ${APP}`); adb('root'); await sleep(2500); adb('wait-for-device');
const relayPort = new URL(pc.relay).port;
for (const [phone, here] of [['18080', relayPort], [relayPort, relayPort], ['8443', '8443']]) adb('reverse', `tcp:${phone}`, `tcp:${here}`);
sh(`kill -9 ${before}`); await sleep(6000);
say('app process', before, '→', sh(`pidof ${APP}`) || 'gone', 'in front', front());
sh(`am start -n ${APP}/com.teydralab.autark.android.MainActivity`);
page = await appPage();
const restored = await until(() => sheetText(page), 60_000, 700); shot('restored');
check(!!restored, `the sheet stands again after the app was ended: ${JSON.stringify(restored ?? '')}`);
chrome = await openProvider(page, '.sign-in-open');
await sleep(1200); await chrome?.tap('#allow');
check(await until(async () => (await claudes()).some((account) => account.state === 'ok'), 45_000), 'signed in after the app had been ended');
check(await until(appInFront, 5000), `and Autark is in front (${front()})`);
check(await until(() => noSheet(page), 15_000), 'the sheet closed itself');

// ===== 4. Declined, then the way with a code: a clearly visible field
await fresh(); await goModels(page);
chrome = await openProvider(page, '.model-setup-tile.tile-claude');
await sleep(1200); await chrome?.tap('#deny');
await until(appInFront, 8000); await sleep(4000);
say('after Decline:', JSON.stringify(await sheetText(page))); shot('declined');
const tapped = await page.run(`(() => { const b = [...document.querySelectorAll('.sign-in-sheet button')].find((one) => one.textContent.includes('Use a code')); b?.click(); return !!b; })()`);
check(tapped, '"Use a code instead" is there');
const field = await until(() => page.run(`(() => { const e = document.querySelector('.sign-in-sheet input'); if (!e) return null; const r = e.getBoundingClientRect(); return { width: Math.round(r.width), height: Math.round(r.height), inView: r.top >= 0 && r.bottom <= innerHeight, label: e.placeholder }; })()`), 20_000);
check(!!field?.inView, `the field for the code: ${JSON.stringify(field ?? null)}`); shot('code-field');
await page.run(`(() => { const e = document.querySelector('.sign-in-sheet input'); e.value = 'proof-code#x'; e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
await sleep(400); await page.run(`[...document.querySelectorAll('.sign-in-sheet button')].find((one) => one.textContent.trim() === 'Done')?.click()`);
check(await until(async () => (await claudes()).some((account) => account.state === 'ok'), 45_000), 'signed in with the code');
check(await until(() => noSheet(page), 15_000), 'the sheet closed itself'); shot('code-done');
await say_accounts('at the end');
say(failures ? `RESULT ${failures} failed` : 'RESULT all passed');
process.exit(failures ? 1 : 0);
