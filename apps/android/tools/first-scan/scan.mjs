// One public release file on a new emulated phone, installed the way a person does it: Chrome, "Install", and "Scan app" when Google
// Play Protect asks. Google asks about a file nobody has scanned yet; after one scan the next phones get that file without the question
// (runs 51656157232 and 51667452369, 24.12.2026).
// Owns: finding the file in the release, driving the phone, the next new phone when one gives no clear result, a picture of every screen, the exit code.
// Never: signs in to Google, holds a key, changes a release.
// Run: node scan.mjs --file autark-android.apk --out <folder> [--tag vX.Y.Z | autark-control-N]   (no tag: the newest release that has the file)

import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { answersIn, nextTap, outcome, readScreen, wantsCopy, words } from './next-tap.mjs';

const { file, out, tag } = parseArgs({ options: { file: { type: 'string' }, out: { type: 'string' }, tag: { type: 'string', default: '' } } }).values;
const APP = file === 'autark-control.apk' ? 'com.teydralab.autark.hand' : 'com.teydralab.autark.android', REPO = 'teydra/OpenAutark';
if (tag && !/^(v\d+\.\d+\.\d+(-beta\.\d+)?|autark-control-\d+)$/.test(tag)) throw new Error('Release tag must look like v0.4.0, v0.4.0-beta.1 or autark-control-1');
if (spawnSync('adb', ['version']).error) throw new Error('adb is not on the PATH. start-phone.sh puts it there for the job\'s later steps, not for its own.'); // else every try waits 9 minutes for nothing
mkdirSync(out, { recursive: true });

const adb = (...args) => spawnSync('adb', args, { timeout: 90_000, maxBuffer: 64e6 }).stdout ?? Buffer.alloc(0);
const phone = (line) => adb('shell', line).toString().trim();
const say = (line) => { console.log(line); appendFileSync(path.join(out, 'log.txt'), `${new Date().toISOString().slice(11, 19)} ${line}\n`); };
const picture = (name) => writeFileSync(path.join(out, `${name}.png`), adb('exec-out', 'screencap', '-p'));

/** The file as the release publishes it: its address and its fingerprint. */
async function published() {
  const response = await fetch(`https://api.github.com/repos/${REPO}/releases${tag ? `/tags/${tag}` : '?per_page=20'}`, { headers: process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {} });
  if (!response.ok) throw new Error(`GitHub answers HTTP ${response.status} for ${tag || 'the releases'}`);
  for (const release of [await response.json()].flat()) {
    const asset = release.draft ? undefined : release.assets.find(({ name }) => name === file);
    if (asset?.digest) return { from: release.tag_name, url: asset.browser_download_url, print: asset.digest.replace('sha256:', '') };
  }
  throw new Error(`${tag || 'No release'} has no ${file} with a fingerprint`);
}

async function screen() {
  for (let look = 0; look < 5; look += 1) {
    const dump = adb('exec-out', 'uiautomator', 'dump', '/dev/tty').toString();
    if (dump.includes('<hierarchy')) return readScreen(dump);
    await sleep(1500); // it finds no quiet moment while something moves
  }
  return [];
}

async function install({ url, print }, round) {
  const seen = { asked: false, safe: false, sent: false, blocked: false, allowed: '' }, shown = new Set();
  const look = async () => {
    const parts = await screen(), now = words(parts).replace(/\d+/g, '#');
    if (now && !shown.has(now)) { shown.add(now); say(`${round}.${shown.size}: ${words(parts).slice(0, 500)}`); picture(`${round}-${String(shown.size).padStart(2, '0')}`); }
    return { parts, now };
  };
  const touch = ({ back, tap }) => phone(back ? 'input keyevent BACK' : `input tap ${(tap.box[0] + tap.box[2]) >> 1} ${(tap.box[1] + tap.box[3]) >> 1}`);
  const there = () => phone(`pm path ${APP}`).startsWith('package:');
  adb('logcat', '-c');
  const download = () => phone(`am start -a android.intent.action.VIEW -d '${url}' -p com.android.chrome`);
  download();
  let still = 0, before = '', installed = false;
  for (const end = Date.now() + 9 * 60_000; Date.now() < end && !seen.blocked; await sleep(2500)) {
    installed = there();
    const { parts, now } = await look();
    if (installed) break;
    still = now === before ? still + 1 : 0; before = now;
    const next = nextTap(parts, file, seen);
    if (next && still < 8) touch(next);
    else if (still >= 5 && !parts.some((part) => /packageinstaller|vending|gms/.test(part.app))) { // Not over the store: it is still at work.
      // Chrome's line "Open" went away: the list of downloads has the file. Chrome itself closed while it was set up: the list is empty.
      if (parts.some((part) => /documentsui/.test(part.app))) download(); else phone('am start -a android.intent.action.VIEW_DOWNLOADS');
      still = 0;
    }
  }
  const read = () => adb('logcat', '-d').toString().split('\n'), first = read(), copy = wantsCopy(first.join('\n'), APP);
  // Google's question for a copy can come over the finished install; once it is answered, the copy leaves the phone before the phone goes.
  for (let until = Date.now() + (seen.sent ? 120_000 : copy ? 90_000 : 0); installed && Date.now() < until; await sleep(2500)) {
    const before = seen.sent, next = nextTap((await look()).parts, file, seen);
    if (next?.tap && /^Send this time$/i.test(next.tap.text)) touch(next);
    if (!before && seen.sent) until = Date.now() + 120_000;
  }
  const log = [...new Set([...first, ...read()])].join('\n'), answers = answersIn(log, APP); // the phone's log is short: the wait could push Google's answer out
  writeFileSync(path.join(out, `${round}-google.txt`), log.split('\n').filter((line) => /Finsky|VerifyApps/.test(line)).join('\n')); // shows why an answer is missing
  const same = installed && phone(`sha256sum $(pm path ${APP} | head -n 1 | cut -d: -f2)`).startsWith(print);
  return { installed, same, ...seen, copy, answers };
}

const release = await published();
say(`${file} of ${release.from}, sha256 ${release.print}`);
let result, end;
for (let round = 1; round <= 3; round += 1) {
  // A new phone each time, the first is up already. About one phone in four never writes Google's answer down, and asked again it stays silent (24.12.2026).
  if (round > 1 && spawnSync('bash', [path.join(import.meta.dirname, 'start-phone.sh')], { stdio: 'inherit', env: { ...process.env, GITHUB_TOKEN: '' } }).status !== 0) { say('No further phone started.'); break; }
  phone('settings put system screen_off_timeout 1800000; svc power stayon true; wm dismiss-keyguard; wm size 720x1600; wm density 280'); // every word of a dialog on one screen
  await sleep(125_000); // after a phone's first start the Play Store updates itself; until then it stops responding, or lets a file through without asking Google
  say(`Phone ${round}: Android ${phone('getprop ro.build.version.release')}, Play Store ${phone('dumpsys package com.android.vending | grep -m1 versionName')}`);
  result = await install(release, round); end = outcome(result);
  say(`${JSON.stringify(result)}\n${end.says}`);
  if (end.ok || result.blocked) break;
}
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${end.ok ? '✅' : '❌'} **${file}** of ${release.from}: ${end.says}\n`);
process.exitCode = end.ok ? 0 : 1;
