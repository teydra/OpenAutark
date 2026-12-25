// A plan sign-in that was closed can be opened again: the real app on an emulator, the real PC runtime, a throwaway company.
// Usage: sign-in-again.mjs <checkout> <pc-out> <proof-out>. Prints PROOF lines; pictures go to <proof-out>. Nobody signs in: the page is
// opened and closed the way a person does it. No code, token or address of a page is printed.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [root, pcOut, out] = process.argv.slice(2).map((dir) => path.resolve(dir));
mkdirSync(out, { recursive: true });
const load = (file) => import(pathToFileURL(path.join(root, file)).href);
const { connect } = await load('apps/desktop/test/e2e/lib/runtime-client.mjs');
const { adb, Page, run, shell } = await load('apps/android/tools/phonepc/proof-page.mjs');
const APP = 'com.teydralab.autark.android.preview', MAIN = `${APP}/com.teydralab.autark.android.MainActivity`, CHROME = 'com.android.chrome';
const SHEET = '.sign-in-sheet', TILE = 'button.model-setup-tile.tile-claude';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sh = (line, ms) => shell(line, ms).catch((error) => String(error.message));
const clean = (text) => String(text ?? '').replace(/\w+:\/\/\S+/g, '(address)').replace(/\d{3} ?\d{3} ?\d{3}/g, '…').replace(/\s+/g, ' ');
const started = Date.now();
const say = (...words) => console.log(['PROOF', `+${((Date.now() - started) / 1000).toFixed(1)}s`, ...words.map(clean)].join(' '));
const results = [];
let now = '', shots = 0, linked = false, page;
const check = (ok, what) => { results.push({ step: now, ok: !!ok, what }); say(ok ? 'OK  ' : 'FAIL', what); return !!ok; };
const shot = async (name) => { const file = `${String(++shots).padStart(2, '0')}-${name}.png`; try { writeFileSync(path.join(out, file), await run(['exec-out', 'screencap', '-p'], 30_000)); say('picture', file); } catch { say('no picture', name); } };
const wait = async (read, good, what, ms = 30_000, step = 300) => {
  for (let last, end = Date.now() + ms; ;) {
    try { last = await read(); if (good(last)) return last; } catch (error) { last = error.message; }
    if (Date.now() > end) throw new Error(`did not come within ${ms / 1000} s: ${what} (last: ${String(JSON.stringify(last)).slice(0, 160)})`);
    await sleep(step);
  }
};
const until = (read, ms) => wait(read, Boolean, '', ms, 500).catch(() => undefined);

// ---- Android's own screens
const nodes = async () => (await sh('rm -f /sdcard/ui.xml; uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; cat /sdcard/ui.xml')).match(/<node [^>]*>/g) ?? [];
const told = (node) => [/ text="([^"]*)"/.exec(node)?.[1] ?? '', / content-desc="([^"]*)"/.exec(node)?.[1] ?? '', / resource-id="([^"]*)"/.exec(node)?.[1] ?? ''];
const place = (node) => { const box = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node); return box && [Math.round((+box[1] + +box[3]) / 2), Math.round((+box[2] + +box[4]) / 2)]; };
const tapNative = async (pattern, ms) => { const at = await until(async () => { const node = (await nodes()).find((one) => told(one).some((word) => pattern.test(word))); return node && place(node); }, ms); if (at) await sh(`input tap ${at[0]} ${at[1]}`); return !!at; };
/** The program and window in front, without what it was opened with. */
const front = async () => /ResumedActivity[^\n]*? ([\w.]+\/[\w.$]+)/.exec(await sh('dumpsys activity activities | grep -E "(top|m)ResumedActivity"'))?.[1] ?? 'none';

// ---- what the app, the phone and the PC hold
const pc = JSON.parse(readFileSync(path.join(pcOut, 'pc.json'), 'utf8'));
const owner = await connect(pc.runtimePort, pc.runtimeToken);
const relay = Number(new URL(pc.relay).port);
for (const port of [18080, relay]) await adb('reverse', `tcp:${port}`, `tcp:${relay}`);
let uid;
const state = () => page.eval(`(() => {
  const drawn = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const sheet = document.querySelector('${SHEET}'), tile = document.querySelector('${TILE}'), line = document.querySelector('.model-setup-status'), link = document.querySelector('.model-setup-flow .first-run-link');
  return { sheet: drawn(sheet) ? sheet.innerText.replace(/\\s+/g, ' ').trim() : null, busy: tile?.getAttribute('aria-busy') ?? null, off: tile?.disabled ?? null,
    line: line?.textContent.trim() ?? null, link: !!link && link.tagName === 'BUTTON', rows: [...document.querySelectorAll('.model-setup-plans')].map((el) => el.innerText.replace(/\\s+/g, ' ').trim()).join(' | ') };
})()`);
const tellState = async (when) => { const at = await state(); say(`${when}: sheet ${at.sheet ? `"${at.sheet}"` : 'not there'}; button busy=${at.busy} off=${at.off}; line "${at.line ?? ''}"; link under it ${at.link ? 'there' : 'not there'}; plans "${at.rows}"`); return at; };
/** How many places the app listens at on the phone itself, for the browser's answer. */
const listens = async () => (await sh('cat /proc/net/tcp /proc/net/tcp6')).split('\n').map((line) => line.trim().split(/\s+/)).filter((part) => part[3] === '0A' && part[7] === uid).length;
const programs = () => { try { return Number(execFileSync('pgrep', ['-c', '-x', 'claude'], { encoding: 'utf8' })); } catch { return 0; } };
const plans = async () => (await owner.call('accounts.list')).filter((one) => one.provider === 'claude');

const toPage = async () => {
  page?.close(); page = undefined;
  await sh(`am start -W -n ${MAIN}`);
  page = await Page.open(wait);
  await wait(() => page.text(), (text) => typeof text === 'string' && text.trim().length > 10, 'something on the page', 90_000);
};
const touch = async (find, what, ms = 30_000) => {
  for (let go = 1; ; go += 1) {
    await wait(find, (at) => at?.hit, `${what} to tap`, ms); await sleep(400);
    if (!(await page.tapAimed(await find()))) return;
    if (go === 3) throw new Error(`three taps did not come to ${what}`);
  }
};
const step = async (name, act) => {
  now = name; say(`--- ${name}`);
  try { await act(); return true; } catch (error) {
    check(false, `${name} broke: ${String(error?.message ?? error).slice(0, 300)}`);
    if (!linked) return false; // while it is being linked the screen may show the code: no picture, no words
    await shot('broke'); say('in front:', await front());
    try { say('page:', (await page?.text())?.slice(0, 500), 'errors:', JSON.stringify(page?.errors ?? []).slice(0, 400)); } catch { say('no page'); }
    return false;
  }
};

// ---- the scene's own moves
const openSignIn = async (picture) => {
  const began = Date.now();
  await touch(() => page.spot(TILE), 'the Claude Code button');
  const there = await wait(front, (name) => name.startsWith(CHROME), 'the sign-in page in the browser tab', 120_000);
  check(/customtab/i.test(there), `the sign-in page opened over the app after ${((Date.now() - began) / 1000).toFixed(1)} s (${there})`);
  await sleep(15_000); // the page itself loads
  const seen = await nodes(), host = seen.flatMap(told).find((word) => /(^|\.)(claude\.ai|claude\.com|anthropic\.com)(\/|$)/.test(word));
  check(host, `the tab stands on ${host ? /[\w.]*(claude\.ai|claude\.com|anthropic\.com)/.exec(host)[0] : 'no page of the plan’s maker'}`);
  await shot(picture);
  say(`the app listens at ${await listens()} place(s) for the answer; Claude Code runs ${programs()} time(s) on the PC`);
};
const backInApp = async (how, picture) => {
  await wait(front, (name) => name === MAIN || name === `${APP}/.MainActivity`, `Autark in front after ${how}`, 20_000);
  await sleep(2500);
  check(true, `the page is closed by ${how}, Autark is in front again`);
  const at = await tellState('back in the app'); await shot(picture); return at;
};
const closeTab = async () => { if (!(await tapNative(/^(Close tab|Close)$|:id\/close_button$/i, 15_000))) throw new Error('the tab has no close button'); };
const usable = async (when, picture) => {
  await wait(state, (at) => !at.sheet, 'the sheet to go', 10_000); await sleep(1500);
  const at = await tellState(when);
  check(!at.sheet, 'the sign-in sheet is gone');
  check(at.busy !== 'true' && at.off === false, 'the Claude Code button is free, nothing on it turns or is greyed out');
  const rows = await plans(); check(rows.length === 1, `the company holds one Claude Code plan, not one per try (${rows.length}, ${rows.map((one) => one.state).join()})`);
  await shot(picture);
};

// ===== the phone is linked
await sh('settings put global hide_error_dialogs 1; settings put global window_animation_scale 0; settings put global transition_animation_scale 0; settings put global animator_duration_scale 0');
// The browser as on a phone in use: its welcome screens are long past.
await sh(`echo "chrome --disable-fre --no-default-browser-check --no-first-run" > /data/local/tmp/chrome-command-line; chmod 644 /data/local/tmp/chrome-command-line; am set-debug-app --persistent ${CHROME}; pm grant ${CHROME} android.permission.POST_NOTIFICATIONS`);
await step('0 the phone is linked', async () => {
  uid = /uid:(\d+)/.exec(await sh(`pm list packages -U ${APP}`))?.[1];
  say('browser:', /versionName=\S+/.exec(await sh(`dumpsys package ${CHROME} | grep -m1 versionName`))?.[0] ?? 'none');
  for (const range of ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10']) await sh(`iptables -I OUTPUT -m owner --uid-owner ${uid} -d ${range} -j REJECT`);
  writeFileSync('/tmp/agreed.xml', "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map><int name=\"disclosureAgreed\" value=\"2\" /></map>\n");
  await adb('push', '/tmp/agreed.xml', '/data/local/tmp/agreed.xml'); await sh('chmod 644 /data/local/tmp/agreed.xml');
  await sh(`run-as ${APP} mkdir -p shared_prefs; run-as ${APP} cp /data/local/tmp/agreed.xml shared_prefs/phone-use-disclosure.xml`);
  await sh(`appops set ${APP} MANAGE_EXTERNAL_STORAGE allow; dumpsys deviceidle whitelist +${APP}`);
  await sh(`am start -W -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'https://openautark.com/pair/#${pc.code}' ${APP}`);
  await sleep(4000);
  const listed = async () => (await owner.call('devices.list')).some((device) => device.kind === 'phone');
  for (let i = 0; i < 20 && !(await listed()); i += 1) if (!(await tapNative(/^(Connect|Join|Continue|Next|Allow|OK)$/, 1500))) await sleep(1500);
  if (!check(await listed(), 'the phone is linked')) return;
  await sleep(8000); await toPage(); await page.go('#/tasks'); await wait(() => page.spot('button.profile-button'), Boolean, 'the picture at the top', 60_000); linked = true; await sleep(3000);
});
if (!linked) { say('RESULT the phone could not be linked'); process.exit(1); }

// ===== the scene
const ways = [
  () => step('1 picture at the top right, Settings, Models', async () => {
    await touch(() => page.spot('button.profile-button'), 'the picture at the top right'); await sleep(1500);
    await touch(() => page.eval(`(() => { const el = [...document.querySelectorAll('button, [role^="menuitem"]')].find((one) => /^Settings\\b/.test((one.getAttribute('aria-label') || one.innerText || '').trim()) && one.getClientRects().length); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const box = el.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2; window.aimedAt = el; return { x, y, hit: el.contains(document.elementFromPoint(x, y)) }; })()`), 'Settings in the menu');
    await touch(() => page.spot('.settings-nav-item', 'Models'), 'Models in the list');
    await wait(() => page.spot(TILE), Boolean, 'the Claude Code button'); await sleep(2000);
    const at = await tellState('before'); check(at.off === false && !at.sheet, 'Settings > Models is open, the Claude Code button is free'); await shot('models-before');
  }),
  () => step('2 Claude Code is tapped: the sign-in page opens', () => openSignIn('sign-in-page-first')),
  () => step('3 that page is closed with its X, nothing confirmed', async () => { await closeTab(); const at = await backInApp('the X of the tab', 'back-in-the-app-first'); check(at.sheet, 'the app shows its sign-in sheet, with a way to open the page or to close'); }),
  () => step('4 the sheet is closed with its X', async () => { await touch(() => page.spot(`${SHEET} button[aria-label="Close"]`), 'the X of the sheet'); await usable('after closing', 'sheet-closed-first'); }),
  () => step('5 the same button once more: the sign-in opens again', () => openSignIn('sign-in-page-again')),
  () => step('6 closed again, with the phone’s Back', async () => { await sh('input keyevent 4'); const at = await backInApp('the phone’s Back', 'back-in-the-app-again'); check(at.sheet, 'the app shows its sign-in sheet again'); }),
  () => step('7 cancelled again, with the phone’s Back', async () => { await sh('input keyevent 4'); await usable('after closing again', 'sheet-closed-again'); check((await front()).startsWith(APP), 'Autark is still in front'); }),
  () => step('8 a third time, to see that the button still works', async () => { await openSignIn('sign-in-page-third'); await closeTab(); await backInApp('the X of the tab', 'back-in-the-app-third'); await touch(() => page.spot(`${SHEET} button[aria-label="Close"]`), 'the X of the sheet'); await usable('at the end', 'at-the-end'); }),
];
let whole = true;
for (const way of ways) if (!(await way())) { whole = false; break; } // a later step would only stand on a broken one

// ===== seen beside it, no condition: the app is ended and started within the PC's 15 minutes
if (whole) await step('9 beside it: the app is ended and started again', async () => {
  page.close(); page = undefined; await sh(`am force-stop ${APP}`); await sleep(1500);
  await toPage(); await sleep(12_000);
  const at = await tellState('after a new start'); say(`NOTE after a new start the sign-in sheet ${at.sheet ? 'comes back by itself' : 'stays away'}`); await shot('after-a-new-start');
});

const bad = results.filter((one) => !one.ok);
say(`RESULT ${results.length - bad.length} of ${results.length} checks passed${whole && !bad.length ? ', ALL PASSED' : ', FAILED'}`);
for (const one of bad) say('FAILED', `${one.step}: ${one.what}`);
process.exit(bad.length || !whole ? 1 : 0);
