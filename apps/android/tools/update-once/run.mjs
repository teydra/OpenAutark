// Throwaway (branch ci/update-once): how often does an update load, how long is each step, and does Autark come back by itself?
// Run: node run.mjs --old old.apk --new new.apk --next next.apk --code 112 --out <folder>
// The feed and the APK come from this script (127.0.0.1:8099, reversed into the phone), at 4 MB/s like a middling Wi-Fi.
// It answers Range as GitHub does, so a download that goes on shows as one that begins behind the last byte it kept.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { readScreen, words } from '../first-scan/next-tap.mjs';

const args = parseArgs({ options: { old: { type: 'string' }, new: { type: 'string' }, next: { type: 'string' }, code: { type: 'string' }, out: { type: 'string' } } }).values;
const APP = 'com.teydralab.autark.android.phonepc', NEXT = Number(args.code), RATE = 4e6, JOB = 2119;
mkdirSync(args.out, { recursive: true });
const adb = (...line) => new Promise((done) => execFile('adb', line, { timeout: 90_000, maxBuffer: 64e6, encoding: 'buffer' }, (_error, stdout) => done(stdout ?? Buffer.alloc(0))));
const phone = async (line) => (await adb('shell', line)).toString().trim();
const say = (line) => { console.log(line); appendFileSync(path.join(args.out, 'log.txt'), `${new Date().toISOString().slice(11, 23)} ${line}\n`); };
const picture = async (name) => writeFileSync(path.join(args.out, `${name}.png`), await adb('exec-out', 'screencap', '-p'));
const version = async () => Number(/versionCode=(\d+)/.exec(await phone(`dumpsys package ${APP} | grep -m1 versionCode`))?.[1] ?? 0);
const inFront = async () => (await phone('dumpsys activity activities | grep -m1 topResumedActivity')).includes(`${APP}/`);
const mb = (bytes) => +(bytes / 1e6).toFixed(1);

const file = readFileSync(args.next);
const feed = JSON.stringify({ versionCode: NEXT, versionName: '0.3.79', url: 'http://127.0.0.1:8099/next.apk', sha256: createHash('sha256').update(file).digest('hex'), bytes: file.length });
let loads = [], offline = false, lastPress = 0;
http.createServer(async (request, response) => {
  if (offline) { response.statusCode = 503; return response.end(); }
  if (request.url.endsWith('/latest-android.json')) return response.end(feed);
  if (request.url !== '/next.apk') { response.statusCode = 404; return response.end(); }
  const first = Number(/^bytes=(\d+)-$/.exec(request.headers.range ?? '')?.[1] ?? 0);
  const load = { from: Date.now(), to: 0, first, sent: 0 };
  loads.push(load);
  if (first) { response.statusCode = 206; response.setHeader('content-range', `bytes ${first}-${file.length - 1}/${file.length}`); }
  response.setHeader('content-length', file.length - first);
  for (let at = first; at < file.length && !response.destroyed; at += RATE / 20) {
    response.write(file.subarray(at, at + RATE / 20));
    load.sent = Math.min(file.length, at + RATE / 20) - first;
    await sleep(50);
  }
  response.end(() => { load.to = Date.now(); });
}).listen(8099, '127.0.0.1');

async function screen() {
  for (let look = 0; look < 4; look += 1) {
    const dump = (await adb('exec-out', 'uiautomator', 'dump', '/dev/tty')).toString();
    if (dump.includes('<hierarchy')) return readScreen(dump);
    await sleep(500);
  }
  return [];
}
const middle = ({ box }) => `${(box[0] + box[2]) >> 1} ${(box[1] + box[3]) >> 1}`;
const start = () => phone(`monkey -p ${APP} -c android.intent.category.LAUNCHER 1`);

/** Waits for a button of the app with one of these words. */
async function button(what, seconds, name) {
  let parts = [];
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(300)) {
    parts = await screen();
    const wait = parts.find((part) => part.id === 'android:id/aerr_wait');
    if (wait) { await phone(`input tap ${middle(wait)}`); continue; }
    const found = parts.find((part) => part.app === APP && part.enabled && what.test(part.text) && part.box[2] > part.box[0]);
    if (found) return { found, line: words(parts.filter((part) => part.app === APP)).slice(0, 300) };
  }
  await picture(`${name}-no-button`);
  throw new Error(`no button ${what} within ${seconds} s; the screen says: ${words(parts).slice(0, 400)}`);
}
async function until(what, seconds, why) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(100)) if (await what()) return;
  throw new Error(`${why}: not within ${seconds} s`);
}

// ready: the update has loaded by itself, then the press. early: the press comes while it still loads. cut: the app is killed in the
// middle of the load and opened again. closed: killed after the load. job: Android's own job loads it while Autark is closed.
// over: as ready, and the app may show over other apps (so it can open again by itself).
async function round(code, how, n) {
  const name = `${code}-${how}-${n}`;
  await phone(`am force-stop ${APP}`); await adb('uninstall', APP);
  const put = (await adb('install', '-g', args[code])).toString().trim();
  await adb('reverse', 'tcp:8099', 'tcp:8099');
  await phone(`appops set ${APP} REQUEST_INSTALL_PACKAGES allow; appops set ${APP} SYSTEM_ALERT_WINDOW ${how === 'over' ? 'allow' : 'deny'}; logcat -c`);
  if (how === 'early') await sleep(45_000); // its press can't wait later: the update would have loaded by then
  loads = []; offline = how === 'job';
  say(`== ${name}: ${put}, version ${await version()}`);
  await start();
  let found, line, kept = null;
  if (how === 'job') {
    await until(async () => (await phone(`dumpsys jobscheduler | grep -c "${APP}/.*UpdateJob"`)) !== '0', 60, 'the job is planned');
    await sleep(3000); await phone('input keyevent HOME'); await sleep(2000); await phone(`am kill ${APP}`); await sleep(1000);
    say(`closed; its process: ${await phone(`pidof ${APP}`) || 'none'}`);
    offline = false;
    say(await phone(`cmd jobscheduler run -f ${APP} ${JOB}`));
    await until(() => loads.some((load) => load.to), 60, 'the job loads');
    await sleep(3000); await phone(`am kill ${APP}`); await sleep(1000);
    say(`loaded while closed: ${loads.length} download(s); ${await phone(`dumpsys notification --noredact | grep -c "pkg=${APP}"`)} notification lines`);
    await start();
  }
  if (how === 'early' || how === 'cut') {
    ({ found, line } = await button(/^Update$/, 120, name));
    say(`offered: ${line}`);
    if (how === 'cut') {
      await until(() => loads[0]?.sent > file.length * 0.55, 60, 'half of it has loaded');
      await phone(`am force-stop ${APP}`); await sleep(1500);
      kept = { sent: loads[0].sent };
      await start();
      await until(() => loads.length > 1, 60, 'the load goes on');
      kept.goesOnAt = loads[1].first;
      say(`cut off after ${mb(kept.sent)} MB, goes on at ${mb(kept.goesOnAt)} MB`);
      ({ found, line } = await button(/^(Update|Install)$/, 60, name));
      say(`opened again: ${line}`);
    }
  } else {
    ({ found, line } = await button(/^(Install|Confirm…)$/, 120, name));
    say(`loaded by itself, ${loads.length} download(s); the line: ${line}`);
  }
  await picture(`${name}-1-before`);
  if (how === 'closed') { // the app ends after the update has loaded, and is opened again
    await phone(`am force-stop ${APP}`); await sleep(1500); await start();
    ({ found, line } = await button(/^(Install|Confirm…)$/, 60, name));
    await picture(`${name}-2-opened-again`);
    say(`opened again: ${line}`);
  }
  // Android lets an app update itself without a box only once in 30 s (SilentUpdatePolicy), and the rounds follow each other faster
  const rest = lastPress + 45_000 - Date.now();
  if (rest > 0 && how !== 'early') await sleep(rest);
  const before = loads.length, press = lastPress = Date.now(), at = () => ((Date.now() - press) / 1000).toFixed(1);
  await phone(`input tap ${middle(found)}`);
  const shown = new Set(), taps = [];
  let done = 0, over = false, back = 0;
  const films = (async () => { for (let shot = 0; !over && shot < 120; shot += 1) { await picture(`${name}-3-after-${at().padStart(5, '0')}`); await sleep(150); } })();
  const looks = (async () => {
    while (!over) {
      const parts = await screen(), now = words(parts).replace(/\d+ %/g, '# %').slice(0, 500);
      if (now && !shown.has(now)) { shown.add(now); say(`${at()} s [${[...new Set(parts.map((part) => part.app))].join(', ')}] ${now}`); }
      const dialog = parts.filter((part) => /packageinstaller|vending|gms/.test(part.app) && part.enabled && part.box[2] > part.box[0]);
      const tap = dialog.find((part) => /^(Update|Install|Update anyway|Install anyway|Install without scanning|Don.t send|Continue)$/i.test(part.text)) ?? dialog.find((part) => /^More details$/i.test(part.text));
      // after "More details" the way on is the last line of a longer text, no button of its own
      const link = dialog.find((part) => /\nInstall without scanning$/.test(part.text));
      if (link) { taps.push({ at: at(), text: 'Install without scanning', app: link.app }); await phone(`input tap ${(link.box[0] + link.box[2]) >> 1} ${link.box[3] - [28, 45, 62][taps.length % 3]}`); }
      else if (tap) { taps.push({ at: at(), text: tap.text, app: tap.app }); await phone(`input tap ${middle(tap)}`); }
      await sleep(300);
    }
  })();
  for (const end = press + 240_000; Date.now() < end && !done; await sleep(100)) if (await version() === NEXT) done = Date.now();
  // Google's own pages can lie on top, so "back" counts only once the new version stands
  for (const end = Date.now() + 12_000; done && Date.now() < end && !back; await sleep(100)) if (await inFront() && await phone(`pidof ${APP}`)) back = Date.now();
  await sleep(back ? 2500 : 0);
  over = true; await films; await looks;
  await picture(`${name}-4-end`);
  const notice = /android\.title=String \((Autark [^)]*is installed)\)/.exec(await phone(`dumpsys notification --noredact | grep "is installed"`))?.[1] ?? '';
  say(`the end: ${words(await screen()).slice(0, 300)}`);
  writeFileSync(path.join(args.out, `${name}-phone.txt`), (await adb('logcat', '-d')).toString().split('\n').filter((row) => /PackageInstaller|PackageManager|Finsky|VerifyApps|ActivityTaskManager|autark|AndroidRuntime/i.test(row)).join('\n'));
  const last = loads.at(-1), since = (time) => (time ? +((time - press) / 1000).toFixed(1) : null);
  const result = { name, ok: done > 0, downloads: loads.length, afterPress: loads.length - before, loaded: mb(loads.reduce((sum, load) => sum + load.sent, 0)), lastByte: last?.to > press ? since(last.to) : 0, installed: since(done), open: since(back), notice, kept, asked: taps.map((tap) => `${tap.at} s ${tap.app.split('.').at(-1)}: ${tap.text}`) };
  say(JSON.stringify(result));
  return result;
}

const results = [];
await phone('settings put system screen_off_timeout 1800000; svc power stayon true; wm dismiss-keyguard; settings put global verifier_verify_adb_installs 0');
if (process.env.VERIFIER === 'off') await phone('settings put global package_verifier_user_consent -1; settings put global package_verifier_enable 0; pm disable-user --user 0 com.android.vending');
else await sleep(125_000); // the Play Store updates itself after a phone's first start
say(`Android ${await phone('getprop ro.build.version.release')}, Google's check ${process.env.VERIFIER}, the update has ${mb(file.length)} MB`);
for (const [code, how, n] of [['old', 'ready', 1], ['new', 'ready', 1], ['old', 'over', 1], ['new', 'over', 1], ['new', 'early', 1], ['new', 'cut', 1], ['old', 'closed', 1], ['new', 'closed', 1], ['new', 'job', 1], ['new', 'over', 2]]) {
  try { results.push(await round(code, how, n)); }
  catch (error) { say(`${code}-${how}-${n} FAILED: ${error.message}`); results.push({ name: `${code}-${how}-${n}`, ok: false, error: error.message.slice(0, 200), loads: loads.map((load) => ({ first: mb(load.first), sent: mb(load.sent) })) }); }
}
writeFileSync(path.join(args.out, 'results.json'), JSON.stringify(results, null, 1));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `Google's check ${process.env.VERIFIER}\n\n\`\`\`\n${results.map((one) => JSON.stringify(one)).join('\n')}\n\`\`\`\n`);
/** What the new code owes: one download (two with a cut, the second behind the kept bytes), none after the press, and back in front where Android allows it. */
const wrong = results.filter((one) => one.name.startsWith('new') && (!one.ok
  || one.asked.some((tap) => tap.includes('packageinstaller')) || one.afterPress !== 0 || (one.kept ? one.downloads !== 2 || one.kept.goesOnAt < one.kept.sent - 8e6 || one.kept.goesOnAt === 0 : one.downloads !== 1)
  || (one.name.includes('over') ? !one.open : !one.notice)));
say(wrong.length ? `NOT AS EXPECTED: ${wrong.map((one) => one.name).join(', ')}` : 'New code: every byte once, installed each time, back in front or with its notice.');
process.exit(wrong.length ? 1 : 0);
