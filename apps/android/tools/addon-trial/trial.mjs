// Can the phone's hands live in an app of their own? On a new emulated phone with the Play Store: does Google let the add-on through, is
// its accessibility switch free and if not, which taps free it, does the app's bubble stand on the lock screen, who hears beside another
// app, what does the door cost.
// Run: node trial.mjs --way session|journey --apks <folder> --out <folder>
//   session: the app is there already (adb), it installs the add-on; then lock screen, microphone and speed
//   journey: a person's whole way: the app from Chrome, "Display over other apps", then the add-on from the app
import { spawnSync } from 'node:child_process';
import { appendFileSync, createReadStream, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { answersIn, nextTap, readScreen, words } from '../first-scan/next-tap.mjs';

const { way, apks, out } = parseArgs({ options: { way: { type: 'string' }, apks: { type: 'string' }, out: { type: 'string' } } }).values;
const HAND = 'com.autark.trial.hand', HOST = 'com.autark.trial.host', OTHER = 'com.autark.trial.other', FROM = 'http://localhost:8765/';
mkdirSync(out, { recursive: true });
const run = (...args) => spawnSync('adb', args, { timeout: 90_000, maxBuffer: 64e6 });
const adb = (...args) => run(...args).stdout ?? Buffer.alloc(0);
const phone = (line) => adb('shell', line).toString().trim();
const say = (line) => { console.log(line); appendFileSync(path.join(out, 'log.txt'), `${new Date().toISOString().slice(11, 19)} ${line}\n`); };
let pictures = 0;
const picture = (name) => writeFileSync(path.join(out, `${String(pictures += 1).padStart(2, '0')}-${name}.png`), adb('exec-out', 'screencap', '-p'));
async function screen() {
  for (let look = 0; look < 5; look += 1) {
    const dump = adb('exec-out', 'uiautomator', 'dump', '/dev/tty').toString();
    if (dump.includes('<hierarchy')) return readScreen(dump);
    await sleep(1500);
  }
  return [];
}
const touch = ({ box }) => phone(`input tap ${(box[0] + box[2]) >> 1} ${(box[1] + box[3]) >> 1}`);
const see = async (name) => { const parts = await screen(); say(`[${name}] ${words(parts).slice(0, 700)}`); picture(name); return parts; };
const press = async (part, name) => { touch(part); await sleep(3000); return see(name); };

/** The app comes to the front anew (what stood above it goes) and does one thing. */
const open = (extra = '') => phone(`am start -f 0x10008000 -n ${HOST}/com.autark.trial.Host ${extra}`);
/** The same without the app on the screen; its running microphone service allows that. */
const work = (what) => { const said = phone(`am start-service -n ${HOST}/com.autark.trial.Work --es do ${what} 2>&1`); if (/error|exception/i.test(said)) say(`${what}: ${said}`); };

const server = createServer((ask, answer) => {
  const file = path.basename(ask.url);
  if (!/^(host|hand)\.apk$/.test(file)) { answer.writeHead(404).end(); return; }
  answer.writeHead(200, { 'content-type': 'application/vnd.android.package-archive', 'content-disposition': `attachment; filename="${file}"` });
  createReadStream(path.join(apks, file)).pipe(answer);
}).listen(8765);

/** One APK comes on the phone; answers Google's and Android's questions as a person would. */
async function bring(app, file, start, again) {
  adb('logcat', '-c'); start();
  const seen = { asked: false, safe: false, sent: false, blocked: false, allowed: '' }, shown = new Set();
  let still = 0, before = '', installed = false;
  for (const end = Date.now() + 8 * 60_000; Date.now() < end && !seen.blocked; await sleep(2500)) {
    installed = phone(`pm path ${app}`).startsWith('package:');
    const parts = await screen(), now = words(parts).replace(/\d+/g, '#');
    if (now && !shown.has(now)) { shown.add(now); say(`[install] ${words(parts).slice(0, 500)}`); picture('install'); }
    if (installed) break;
    still = now === before ? still + 1 : 0; before = now;
    const next = nextTap(parts, file, seen);
    if (next && still < 8) { if (next.back) phone('input keyevent BACK'); else touch(next.tap); }
    else if (still >= 8 && !parts.some((part) => /packageinstaller|vending|gms/.test(part.app))) { again(); still = 0; }
  }
  const google = adb('logcat', '-d').toString();
  writeFileSync(path.join(out, `google-${file}.txt`), google.split('\n').filter((line) => /VerifyApps|PackageInstaller|TRIAL/.test(line) && !/WindowManager/.test(line)).join('\n'));
  say(`INSTALL ${file} installed=${installed} ${JSON.stringify(seen)} Google's answers ${JSON.stringify(answersIn(google, app))}`);
  say(phone(`dumpsys package ${app} | grep -iE "installerPackageName|packageSource|initiating|originating"`));
  return installed;
}

/** One of Android's switches as a person finds it. `name` is the app's row where the page is a list. */
async function flip(what, page, name, isOn) {
  phone(page); await sleep(4000);
  let parts = await see(`${what}-page`);
  const row = parts.find(({ text }) => text.startsWith(name)), knob = () => parts.find((part) => part.switchable && part.enabled);
  if (row && !knob()) parts = await press(row, `${what}-row`);
  if (/denied access|Restricted setting/i.test(words(parts)) && !knob()) return false;
  const turn = knob() ?? parts.find(({ text }) => /^(Use Trial|Allow )/.test(text));
  if (turn) parts = await press(turn, `${what}-tapped`);
  const allow = parts.find(({ text }) => /^Allow$/.test(text));
  if (allow) await press(allow, `${what}-allowed`);
  return isOn();
}

/** App info, the three dots, "Allow restricted settings". Android shows the entry only after it has refused the app once. */
async function unlock(app) {
  phone(`am start -f 0x10008000 -a android.settings.APPLICATION_DETAILS_SETTINGS -d package:${app}`); await sleep(4000);
  let parts = await see('info');
  const dots = parts.find(({ text }) => /^More options$/.test(text));
  if (!dots) { say('unlock: no three dots'); return; }
  parts = await press(dots, 'info-dots');
  const entry = parts.find(({ text }) => /^Allow restricted settings$/i.test(text));
  if (!entry) { say('unlock: no "Allow restricted settings"'); return; }
  parts = await press(entry, 'info-unlocked');
  const yes = parts.find(({ text }) => /^(Allow|OK|Continue)$/.test(text));
  if (yes) await press(yes, 'info-unlocked-yes');
}

/** The switch, and if Android refuses it: unlock, and the switch once more. */
async function turnOn(what, app, page, name, isOn) {
  const state = () => phone(`appops get ${app} ACCESS_RESTRICTED_SETTINGS`);
  let on = await flip(what, page, name, isOn);
  say(`SWITCH ${what}: on at the first try ${on}; ${state()}`);
  if (!on) { await unlock(app); on = await flip(`${what}-again`, page, name, isOn); say(`SWITCH ${what}: on after the unlock ${on}; ${state()}`); }
  return on;
}
const secure = (key) => phone(`settings get secure ${key}`).includes(HAND);

phone('settings put system screen_off_timeout 1800000; svc power stayon true; wm dismiss-keyguard; wm size 720x1600; wm density 280; logcat -G 16M');
await sleep(125_000); // the Play Store updates itself first; until then Google is not asked (scan.mjs)
adb('reverse', 'tcp:8765', 'tcp:8765');
say(`way ${way}: ${phone('getprop ro.build.fingerprint')}, Play Store ${phone('dumpsys package com.android.vending | grep -m1 versionName')}`);
// Which phones lock the switch: the files that name trusted installers, whole.
for (const file of phone('grep -rlE "enhanced-confirmation-trusted" /system/etc/sysconfig /system_ext/etc/sysconfig /product/etc/sysconfig /vendor/etc/sysconfig 2>/dev/null').split(/\s+/).filter(Boolean)) {
  writeFileSync(path.join(out, `list${file.replaceAll('/', '_')}`), adb('exec-out', 'cat', file));
}
if (way === 'session') say(`host: ${run('install', path.join(apks, 'host.apk')).stdout}`.trim());
else {
  const chrome = () => phone(`am start -a android.intent.action.VIEW -d '${FROM}host.apk' -p com.android.chrome`);
  if (!await bring(HOST, 'host.apk', chrome, () => phone('am start -a android.intent.action.VIEW_DOWNLOADS'))) { server.close(); process.exit(1); }
  await turnOn('over-apps', HOST, `am start -f 0x10008000 -a android.settings.action.MANAGE_OVERLAY_PERMISSION -d package:${HOST}`, 'Trial host', () => /allow/.test(phone(`appops get ${HOST} SYSTEM_ALERT_WINDOW`)));
}

// 1. The add-on from the app, and its two switches.
const fetch = () => open(`--es fetch ${FROM}hand.apk`);
if (!await bring(HAND, 'hand.apk', fetch, fetch)) { server.close(); process.exit(1); }
await turnOn('hands', HAND, 'am start -f 0x10008000 -a android.settings.ACCESSIBILITY_SETTINGS', 'Trial hand', () => secure('enabled_accessibility_services'));
await turnOn('ears', HAND, 'am start -f 0x10008000 -a android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS', 'Trial hand', () => secure('enabled_notification_listeners'));
if (way === 'journey') { server.close(); process.exit(0); }

// 2. Whatever the switch did, the rest needs it on.
say(`other: ${run('install', path.join(apks, 'other.apk')).stdout}`.trim());
if (!secure('enabled_accessibility_services')) phone(`appops set ${HAND} ACCESS_RESTRICTED_SETTINGS allow; settings put secure enabled_accessibility_services ${HAND}/com.autark.trial.Hand; settings put secure accessibility_enabled 1`);
for (const app of [HAND, HOST, OTHER]) phone(`pm grant ${app} android.permission.RECORD_AUDIO`);
adb('logcat', '-c');
open('--es do state'); await sleep(5000);
open('--es do mike'); await sleep(5000); work('heard'); await sleep(2000);
phone(`am start -n ${OTHER}/com.autark.trial.Other`); await sleep(5000); work('heard'); await sleep(2000); // the second "heard" is beside another app
phone('am start -a android.settings.SETTINGS'); await sleep(4000); work('speed'); await sleep(15_000);
phone('input keyevent HOME'); await sleep(1500); work('bubble'); await sleep(5000); picture('bubble-home'); phone('input tap 320 1020'); await sleep(1500); picture('bubble-home-tapped');
// A lock screen goes dark after some ten seconds, and a tap on a dark screen proves nothing: so the tap comes right after waking.
const lit = () => phone('dumpsys power | grep -m1 mWakefulness=; dumpsys window | grep -m1 -iE "isKeyguardShowing|mShowingLockscreen|showing="').replace(/\s+/g, ' ');
const lock = async () => { phone('input keyevent SLEEP'); await sleep(3000); phone('input keyevent WAKEUP'); await sleep(1200); };
phone('locksettings set-pin 1234');
await lock(); picture('locked-old-bubble'); phone('input tap 320 1020'); say(`tap on the bubble from before: ${lit()}`); await sleep(1000); picture('locked-old-bubble-tapped');
await lock(); work('bubble'); await sleep(2000); picture('bubble-locked'); phone('input tap 320 1020'); say(`tap on the new bubble: ${lit()}`); await sleep(1000); picture('bubble-locked-tapped');
say(adb('logcat', '-d', '-s', 'TRIAL').toString().split('\n').map((line) => line.replace(/^.*TRIAL\s*:\s*/, '')).join('\n'));
say(`crashes: ${adb('logcat', '-d', '-b', 'crash').toString().slice(0, 3000)}`);
server.close();
