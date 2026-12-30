// Can the phone's hands live in an app of their own? On a new emulated phone with the Play Store: does Google let the add-on through, is
// its accessibility switch free, does the app's bubble stand on the lock screen, who hears beside another app, what does the door cost.
// Run: node trial.mjs --way session|chrome --apks <folder> --out <folder>   (session: our app installs the add-on; chrome: a person does)
import { spawnSync } from 'node:child_process';
import { appendFileSync, createReadStream, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { answersIn, nextTap, readScreen, words } from '../first-scan/next-tap.mjs';

const { way, apks, out } = parseArgs({ options: { way: { type: 'string' }, apks: { type: 'string' }, out: { type: 'string' } } }).values;
const HAND = 'com.autark.trial.hand', HOST = 'com.autark.trial.host', OTHER = 'com.autark.trial.other', FROM = 'http://localhost:8765/hand.apk';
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
const work = (what) => { const said = phone(`am start-service -n ${HOST}/com.autark.trial.Work --es do ${what} 2>&1`); if (/error|exception/i.test(said)) say(`${what}: ${said}`); };
const isOn = () => phone('settings get secure enabled_accessibility_services').includes(HAND);

const server = createServer((_, answer) => {
  answer.writeHead(200, { 'content-type': 'application/vnd.android.package-archive', 'content-disposition': 'attachment; filename="hand.apk"' });
  createReadStream(path.join(apks, 'hand.apk')).pipe(answer);
}).listen(8765);
phone('settings put system screen_off_timeout 1800000; svc power stayon true; wm dismiss-keyguard; wm size 720x1600; wm density 280; logcat -G 16M');
await sleep(125_000); // the Play Store updates itself first; until then Google is not asked (scan.mjs)
adb('reverse', 'tcp:8765', 'tcp:8765');
say(`way ${way}: ${phone('getprop ro.build.fingerprint')}, Play Store ${phone('dumpsys package com.android.vending | grep -m1 versionName')}`);
say(`trusted installers this phone names: ${phone('grep -rhE "enhanced-confirmation-trusted" /system/etc/sysconfig /system_ext/etc/sysconfig /product/etc/sysconfig /vendor/etc/sysconfig 2>/dev/null') || 'none found'}`);
for (const app of ['host', 'other']) { const { stdout, stderr } = run('install', path.join(apks, `${app}.apk`)); say(`${app}: ${stdout}${stderr}`.trim()); }

// 1. The add-on comes on the phone.
adb('logcat', '-c');
const start = () => phone(way === 'chrome' ? `am start -a android.intent.action.VIEW -d '${FROM}' -p com.android.chrome` : `am start -n ${HOST}/com.autark.trial.Host --es fetch ${FROM}`);
start();
const seen = { asked: false, safe: false, sent: false, blocked: false, allowed: '' }, shown = new Set();
let still = 0, before = '', installed = false;
for (const end = Date.now() + 8 * 60_000; Date.now() < end && !seen.blocked; await sleep(2500)) {
  installed = phone(`pm path ${HAND}`).startsWith('package:');
  const parts = await screen(), now = words(parts).replace(/\d+/g, '#');
  if (now && !shown.has(now)) { shown.add(now); say(`[install] ${words(parts).slice(0, 500)}`); picture('install'); }
  if (installed) break;
  still = now === before ? still + 1 : 0; before = now;
  const next = nextTap(parts, 'hand.apk', seen);
  if (next && still < 8) { if (next.back) phone('input keyevent BACK'); else touch(next.tap); }
  else if (still >= 8 && !parts.some((part) => /packageinstaller|vending|gms/.test(part.app))) { if (way === 'chrome') phone('am start -a android.intent.action.VIEW_DOWNLOADS'); else start(); still = 0; }
}
const google = adb('logcat', '-d').toString();
writeFileSync(path.join(out, 'google.txt'), google.split('\n').filter((line) => /Finsky|VerifyApps|PackageInstaller|TRIAL/.test(line)).join('\n'));
say(`INSTALL installed=${installed} ${JSON.stringify(seen)} Google's answers ${JSON.stringify(answersIn(google, HAND))}`);
say(phone(`dumpsys package ${HAND} | grep -iE "installer|packageSource|initiating|originating"`));
if (!installed) { server.close(); process.exit(1); }

// 2. The switch, as a person finds it.
phone('am start -a android.settings.ACCESSIBILITY_SETTINGS'); await sleep(4000);
const isHand = ({ text }) => /^Trial hand/.test(text);
let parts = await see('switch');
for (let scroll = 0; scroll < 6 && !parts.some(isHand); scroll += 1) { phone('input swipe 360 1300 360 500 400'); await sleep(1500); parts = await screen(); }
parts = await see('switch-row');
const row = parts.find(isHand);
if (row) { touch(row); await sleep(3000); parts = await see('switch-page'); }
const knob = parts.find((part) => part.switchable && part.enabled) ?? parts.find(({ text }) => /^Use Trial hand/.test(text));
if (knob) { touch(knob); await sleep(3000); parts = await see('switch-tapped'); }
const allow = parts.find(({ text }) => /^Allow$/.test(text));
if (allow) { touch(allow); await sleep(3000); await see('switch-allowed'); }
say(`SWITCH turned on by hand: ${isOn()}; restricted: ${phone(`appops get ${HAND} ACCESS_RESTRICTED_SETTINGS`)}`);
phone('am start -a android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS'); await sleep(3000);
const ears = (await see('listener')).find(isHand);
if (ears) { touch(ears); await sleep(3000); await see('listener-page'); }
if (way === 'chrome') { server.close(); process.exit(0); }

// 3. Whatever the switch did, the rest needs it on.
if (!isOn()) phone(`settings put secure enabled_accessibility_services ${HAND}/com.autark.trial.Hand; settings put secure accessibility_enabled 1`);
for (const app of [HAND, HOST, OTHER]) phone(`pm grant ${app} android.permission.RECORD_AUDIO`);
adb('logcat', '-c');
phone(`am start -n ${HOST}/com.autark.trial.Host`); await sleep(3000);
work('state'); await sleep(3000);
work('mike'); await sleep(4000); work('heard'); await sleep(2000);
phone(`am start -n ${OTHER}/com.autark.trial.Other`); await sleep(5000); work('heard'); await sleep(2000); // the second "heard" is beside another app
phone('am start -a android.settings.SETTINGS'); await sleep(4000); work('speed'); await sleep(15_000);
phone('input keyevent HOME'); await sleep(1500); work('bubble'); await sleep(5000); picture('bubble-home'); phone('input tap 320 1020'); await sleep(1500); picture('bubble-home-tapped');
phone('locksettings set-pin 1234; svc power stayon false; input keyevent SLEEP'); await sleep(3000); phone('input keyevent WAKEUP'); await sleep(4000); picture('locked-old-bubble');
work('bubble'); await sleep(5000); picture('bubble-locked'); phone('input tap 320 1020'); await sleep(2000); picture('bubble-locked-tapped');
say(adb('logcat', '-d', '-s', 'TRIAL').toString().split('\n').map((line) => line.replace(/^.*TRIAL\s*:\s*/, '')).join('\n'));
say(`crashes: ${adb('logcat', '-d', '-b', 'crash').toString().slice(0, 3000)}`);
server.close();
