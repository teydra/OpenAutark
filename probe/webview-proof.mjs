// What a person sees on a phone with an old, a missing and a new WebView (3.1.59). Throwaway: lives on ci/old-webview-* only.
// Usage: webview-proof.mjs <checkout> <pc-out> <proof-out>, with EXPECT=sentence|page, PLAY=1 where the image has Google Play and
// UPDATE=<folder> with the APKs of a newer WebView. It taps and reads like the person; the page's own words come over DevTools.
// Prints OK/FAIL lines and ends with 1 when one failed. The pairing code is never printed or photographed.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const [root, pcOut, out] = process.argv.slice(2).map((dir) => path.resolve(dir));
const { EXPECT = '', UPDATE = '' } = process.env, PLAY = process.env.PLAY === '1';
if (!['sentence', 'page'].includes(EXPECT)) { console.error('EXPECT is sentence or page'); process.exit(2); }
mkdirSync(out, { recursive: true });
const WebSocket = createRequire(path.join(root, 'apps/desktop/package.json'))('ws');
const APP = 'com.teydralab.autark.android.preview', MAIN = `${APP}/com.teydralab.autark.android.MainActivity`, LOWEST = 85;
const pc = JSON.parse(readFileSync(path.join(pcOut, 'pc.json'), 'utf8'));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const adb = (...args) => { const run = spawnSync('adb', args, { encoding: 'utf8', timeout: 180_000, maxBuffer: 60e6 }); return `${run.stdout ?? ''}${run.stderr ?? ''}`.trim(); };
const sh = (command) => adb('shell', command);
const until = async (read, ms, step = 1000) => { const end = Date.now() + ms; for (;;) { const value = await Promise.resolve().then(read).catch(() => undefined); if (value) return value; if (Date.now() > end) return undefined; await sleep(step); } };
const lines = []; let failures = 0, shots = 0;
const say = (...words) => { const line = [new Date().toISOString().slice(11, 23), ...words].join(' ').replaceAll(pc.code, '<code>'); lines.push(line); console.log('PROOF', line); };
const check = (ok, what) => { say(ok ? 'OK  ' : 'FAIL', what); if (!ok) failures += 1; return Boolean(ok); };
const shot = (name) => { try { writeFileSync(path.join(out, `${String(++shots).padStart(2, '0')}-${name}.png`), execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 30e6, timeout: 30_000 })); } catch (error) { say('no picture', name, String(error.message).slice(0, 80)); } };

const provider = () => { const hit = /Current WebView package \(name, version\): \(([\w.]+), (\d+)[\d.]*\)/.exec(sh('dumpsys webviewupdate')); return hit ? { name: hit[1], version: Number(hit[2]) } : undefined; };
const front = () => { const said = sh('dumpsys activity activities'); return (/topResumedActivity=.*? ([\w.]+\/[\w.$]+)/.exec(said) ?? /^\s*(?:mResumedActivity|ResumedActivity): .*? ([\w.]+\/[\w.$]+)/m.exec(said))?.[1] ?? ''; };
const inFront = () => front().startsWith(`${APP}/`);
const pid = () => sh(`pidof ${APP}`).split(/\s+/)[0] ?? '';
const nodes = () => { sh('rm -f /sdcard/look.xml; uiautomator dump /sdcard/look.xml'); return sh('cat /sdcard/look.xml').match(/<node [^>]*>/g) ?? []; };
const of = (node, key) => (new RegExp(` ${key}="([^"]*)"`).exec(node)?.[1] ?? '').replaceAll('&#10;', '\n').replaceAll('&apos;', "'").replaceAll('&quot;', '"').replaceAll('&amp;', '&');
const words = (all = nodes()) => all.map((node) => of(node, 'text')).filter(Boolean).join(' / ');
const tap = (node) => { const box = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node); sh(`input tap ${(+box[1] + +box[3]) >> 1} ${(+box[2] + +box[4]) >> 1}`); };
const tapText = async (text) => { const hit = await until(() => nodes().find((node) => of(node, 'text') === text), 15_000); if (!hit) return false; tap(hit); return true; };
const home = async () => { sh('input keyevent 3'); await sleep(2000); };
const openApp = () => sh(`am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${MAIN}`);

/** Runs a line in Autark's page and gives its value; undefined while there is no page. */
async function inPage(expression) {
  const id = pid(); if (!id) return undefined;
  adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${id}`);
  const list = await (await fetch('http://127.0.0.1:9333/json', { signal: AbortSignal.timeout(5000) })).json();
  const page = list.find((one) => one.type === 'page' && /^http:\/\/127\.0\.0\.1:479/.test(one.url)); if (!page) return undefined;
  const socket = new WebSocket(page.webSocketDebuggerUrl.replace(/^ws:\/\/[^/]*/, 'ws://127.0.0.1:9333'));
  try {
    return await new Promise((resolve, reject) => {
      setTimeout(() => reject(new Error('the page said nothing')), 8000).unref();
      socket.on('error', reject); socket.on('open', () => socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } })));
      socket.on('message', (data) => { const said = JSON.parse(String(data)); if (said.id === 1) resolve(said.result?.result?.value); });
    });
  } finally { socket.terminate(); }
}
const pageText = () => inPage('document.body.innerText');
/** What the page and the app noted about their link (for-the-proof lines, no contents). */
const notes = async (name, last = 60) => { const said = await inPage('JSON.stringify([Math.round(performance.now()), location.hash.slice(0, 7), window.__proof || []])').catch(() => undefined); say(name, 'the page noted:', said ? JSON.parse(said).flat().slice(-last).join(' | ') : 'nothing'); };
/** A ring as the PC sends it, over the debug build's hook: shows nothing where no call can start, the notice (and the card in the app) where one can. */
async function rings(name, shown) {
  const id = `ring-${name}`, title = 'Proof caller';
  const has = () => sh('dumpsys notification --noredact').split('\n').some((line) => /NotificationRecord\(/.test(line) && line.includes(`pkg=${APP}`) && /channel=[\w-]*call/i.test(line));
  sh(`am broadcast -a com.teydralab.autark.android.DEBUG_RING -n ${APP}/com.teydralab.autark.android.DebugRing --es alert display --el ms 40000 --es id ${id} --es title "'${title}'"`);
  const card = await until(() => words().includes(title), shown ? 15_000 : 8_000), notice = has();
  shot(`${name}-ring`); say(`${name}: ring`, 'card:', card ? 'yes' : 'no', '| notice:', notice ? 'yes' : 'no');
  if (shown) check(card || notice, `${name}: a ring shows itself`); else check(!card && !notice, `${name}: a ring shows no card and no notice`);
  sh(`am broadcast -a com.teydralab.autark.android.DEBUG_RING -n ${APP}/com.teydralab.autark.android.DebugRing --el ms 0 --es id ${id}`); await sleep(1500);
}

/** Autark's page stands there and works: its places, a chat with an answer, and none of the sentences of a broken one. */
async function works(name) {
  const up = await until(async () => { const text = await pageText(); return /Tasks/.test(text ?? '') && /Chats/.test(text) ? text : undefined; }, 90_000);
  if (!check(up, `${name}: Autark's page opens`)) { say('the page says:', String(await pageText().catch(() => 'nothing')).replace(/\s+/g, ' ').slice(0, 400)); say('the screen says:', words().slice(0, 400)); shot(`${name}-not-open`); return; }
  say(`${name}: the engine is`, String(await inPage("(/Chrome\\/[\\d.]+/.exec(navigator.userAgent) || [''])[0]")));
  await sleep(2500); shot(`${name}-page`);
  await inPage(`location.hash = '#/chat/${pc.chatId}'`);
  writeFileSync(path.join(pcOut, 'send.txt'), `Hello, ${name}. This one is **bold**.`);
  const text = await until(async () => { const now = await pageText(); return now && now.split(`Hello, ${name}.`).length > 2 && now.includes('Echo:') ? now : undefined; }, 60_000);
  check(text, `${name}: a chat shows the message and its answer`); await notes(name); await sleep(1500); shot(`${name}-chat`);
  const now = String(await pageText());
  check(!/Something went wrong|Couldn.t display/.test(now), `${name}: nothing on the page says that it broke`);
  const screen = await until(() => words(), 20_000); if (!screen) say('LOOK the screen could not be read here, see the picture');
  check(!/is too old|is missing/.test(screen ?? ''), `${name}: the sentence is not there`);
  await inPage("location.hash = '#/tasks'");
}

const TITLE = 'Android System WebView is too old';
/** The sentence as the person reads it. */
async function reads(name) {
  const text = await until(() => { const now = words(); return now.includes(TITLE) ? now : undefined; }, 60_000);
  if (!check(text, `${name}: "${TITLE}" stands there`)) { say('the screen says:', words().slice(0, 500)); shot(`${name}-no-sentence`); return false; }
  shot(name); say('it says:', text.replace(/\s+/g, ' '));
  check(text.includes(`This phone has version ${provider()?.version}, and Autark needs ${LOWEST} or newer.`), `${name}: both versions are right`);
  check(text.includes(PLAY ? 'Update it in Google Play.' : 'Install the newest system update.'), `${name}: the step is one this phone can take`);
  check(!/Something went wrong|Reload view/.test(text), `${name}: the old message is gone`);
  return true;
}

/** The button leaves Autark for the right place, and Back leads to the sentence again. */
async function leads(button) {
  adb('logcat', '-c');
  if (!check(await tapText(button), `the button "${button}" is there to tap`)) return;
  const at = await until(() => { const now = front(); return now && !now.startsWith(`${APP}/`) ? now : undefined; }, 20_000);
  await sleep(4000); shot('after-the-tap'); say('the tap opened:', at || 'nothing', '| in front now:', front());
  // Without an account Google Play hands on to Google's sign-in, so what counts there is which page the app asked it for.
  // Some versions of Android shorten the address in their log to details/...; which id it holds is then WebViewAgeTest's to say.
  const asked = adb('logcat', '-d').split('\n').find((line) => /START u0 .*market:\/\/details/.test(line)); if (asked) say('asked for:', asked.replace(/^.*START/, 'START').slice(0, 260));
  check(at && (PLAY ? asked?.includes('com.android.vending') && (asked.includes(`id=${provider().name}`) || asked.includes('details/...')) : /^(com\.google\.android\.gms|com\.android\.settings|com\.google\.android\.settings[\w.]*)\//.test(at)), PLAY ? 'the tap opens Google Play at the WebView of this phone' : "the tap opens Android's settings or its system update");
}

/** No WebView at all: the app says so instead of ending. Then there is one again, and the app goes on: when the person comes back to it, or,
 *  with stays, by itself while they look at it (Google Play replaces a WebView in front of them). With link the app is opened by the pair link,
 *  and nobody taps that a second time: what follows can only come from the first tap. */
async function missing(name, after, { link = false, stays = false } = {}) {
  const off = [], stands = () => { const now = words(); return /Android System WebView is missing/.test(now) ? now : undefined; };
  for (let i = 0; i < 4; i += 1) { const now = provider(); if (!now || off.includes(now.name)) break; say('turned off:', now.name, sh(`pm disable-user --user 0 ${now.name}`)); off.push(now.name); await sleep(4000); }
  if (provider()) say('Android still has', provider().name, 'so this cannot be shown here');
  sh(`am force-stop ${APP}`); adb('logcat', '-c'); if (link) openLink(); else openApp();
  const text = await until(stands, 40_000);
  shot(name); if (check(text, `${name}: "Android System WebView is missing" stands there`)) say('it says:', text.replace(/\s+/g, ' ')); else say('the screen says:', words().slice(0, 400));
  if (text) check(PLAY ? text.includes('Google Play') : /turn it on under Settings/.test(text), `${name}: it names the step for one that is turned off`);
  check(!/FATAL EXCEPTION/.test(adb('logcat', '-d', '-b', 'crash')), `${name}: the app does not crash`);
  if (text) { sh('input keyevent 4'); await sleep(2000); check(!inFront(), `${name}: Back puts the app in the background`); }
  await home();
  if (stays) { openApp(); check(await until(stands, 20_000), `${name}: it still stands there before the WebView comes back`); }
  const before = pid();
  for (const one of off) sh(`pm enable ${one}`);
  await until(() => provider() && !/disabled/.test(sh(`pm list packages -d ${provider().name}`)), 20_000);
  if (stays) check(await until(async () => inFront() && String(await pageText() ?? '').trim(), 60_000), `${name}: the app goes on by itself, nobody touched the phone`); else await sleep(3000);
  say('turned on again:', provider()?.name, provider()?.version, '| the app ran on:', before && pid() === before ? 'yes' : 'no');
  if (!stays) openApp();
  await after();
}

const openLink = () => sh(`am start -W -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'https://openautark.com/pair/#${pc.code}' ${APP}`);
/** Goes through the pairing that stands there until the page does. again: a link that led nowhere is opened again. */
async function linked({ again = false } = {}) {
  for (let i = 0; i < 45; i += 1) {
    if (/Tasks/.test(await pageText().catch(() => '') ?? '')) return true;
    if (again && (i === 14 || i === 29)) { say('not linked yet'); sh(`am force-stop ${APP}`); openLink(); await sleep(4000); continue; }
    const hit = nodes().find((node) => /^(Connect|Join|Continue|Next|Allow|OK)$/.test(of(node, 'text'))); if (hit) { say('taps', of(hit, 'text')); tap(hit); }
    await sleep(1500);
  }
  shot('not-linked'); say('the screen says:', words().slice(0, 400));
  return false;
}
/** The link the person tapped before the WebView was there, or new enough, is followed now. */
const goesOn = (name) => async () => { if (check(await linked(), `${name}: pairing goes on from the link tapped before`)) await works(name); };

/** Puts the newer WebView on the phone while the app waits in the background. */
async function update(files) {
  openApp(); await sleep(2000); const before = pid(); await home();
  for (const file of files) say('installed', file, adb('install', '-r', path.join(UPDATE, file)).split('\n').at(-1));
  const now = await until(() => { const one = provider(); return one && one.version >= LOWEST ? one : undefined; }, 60_000);
  if (check(now, `the WebView was updated (${files.length} files)`)) say('now', now.name, now.version, '| Android ended the app:', before && pid() !== before ? 'yes' : 'no');
  return now;
}

try {
  const has = provider(); say('Android', sh('getprop ro.build.version.release'), '| WebView', has?.name, has?.version, '| Google Play', sh('pm list packages com.android.vending') ? 'installed' : 'not there', '| expected:', EXPECT);
  // An image that does not hold what this run is for proves nothing, so that is red too.
  check(has && (EXPECT === 'sentence' ? has.version < LOWEST : has.version >= LOWEST), `the image's WebView is ${EXPECT === 'sentence' ? 'below' : 'at least'} ${LOWEST}`);
  sh('cmd uimode night no');
  sh(`pm grant ${APP} android.permission.POST_NOTIFICATIONS; appops set ${APP} USE_FULL_SCREEN_INTENT allow; dumpsys deviceidle whitelist +${APP}`);
  if (EXPECT === 'page') {
    if (process.env.MISSING === '1') await missing('link-without-webview', goesOn('link-goes-on'), { link: true });
    else { openLink(); await sleep(4000); if (check(await linked({ again: true }), 'the phone is linked with the PC')) { await works('page'); await rings('new', true); } }
    if (process.env.MISSING === '1') { await home(); await missing('missing', () => works('back-by-itself'), { stays: true }); }
  } else {
    openLink(); // a person's first tap: the sentence comes before any pairing
    if (await reads('sentence')) {
      sh('cmd uimode night yes'); await sleep(3000); await reads('sentence-dark'); sh('cmd uimode night no'); await sleep(3000); await reads('sentence-light-again');
      await leads(PLAY ? 'Update' : 'Open system update');
      await home(); openApp(); await reads('sentence-back');
      sh('input keyevent 4'); await sleep(2000); check(!inFront(), 'Back on the sentence puts the app in the background');
      openApp(); await reads('sentence-before-ring'); await rings('old', false); await home();
      sh(`am force-stop ${APP}`); openApp(); await reads('sentence-new-start');
      if (process.env.MISSING === '1') { await home(); await missing('missing', () => reads('sentence-after-missing')); }
      const files = UPDATE && existsSync(UPDATE) ? readdirSync(UPDATE).filter((name) => name.endsWith('.apk')).sort() : []; // the library first: 1-…, then 2-webview
      if (UPDATE) {
        openLink(); await reads('sentence-link');
        const now = await update(files);
        if (now) {
          openApp(); await goesOn('after-the-update')();
          // A phone linked long ago whose WebView is too old: the update is taken off again, then put back.
          await home(); say('the update taken off:', sh(`pm uninstall ${now.name}`));
          if (check(await until(() => (provider()?.version ?? LOWEST) < LOWEST, 60_000), 'the WebView is the old one again')) {
            sh(`am force-stop ${APP}`); openApp(); await reads('sentence-linked');
            if (await update(files)) { openApp(); await works('still-linked'); await rings('updated', true); }
          }
        }
      }
    }
  }
} catch (error) { check(false, `the proof stopped: ${String(error?.stack ?? error).slice(0, 600)}`); shot('stopped'); }
const crash = adb('logcat', '-d', '-b', 'crash').split('\n').filter((line) => /FATAL|Exception|Process:/.test(line)).slice(-12).join('\n'); if (crash) say('crash buffer:\n' + crash);
say(failures ? `${failures} FAILED` : 'ALL OK');
writeFileSync(path.join(out, 'proof.txt'), lines.join('\n') + '\n');
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, '```\n' + lines.join('\n') + '\n```\n');
process.exit(failures ? 1 : 0);
